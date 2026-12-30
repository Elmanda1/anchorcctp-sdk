import { StrKey, Contract, TransactionBuilder, Account, nativeToScVal } from '@stellar/stellar-sdk';
import { AnchorCCTPError, MintFailedError, MintUnconfirmedError, ForwarderContractError, InvalidConfigError, InvalidAddressError } from '../errors/index.js';
import { confirmDelays } from '../internal/confirm-schedule.js';

export interface MintParams {
  message: string;
  signature: string;
  forwarderContractId?: string;
  horizonUrl?: string;
  networkPassphrase?: string;
  sourceSequence?: string;
  /**
   * O15/B2: Sponsor account used as transaction source. Required — the Stellar
   * recipient travels inside `hookData` (Task 1), so the two-arg
   * `mint_and_forward(message, attestation)` has no destination to fall back to.
   */
  sourceAccount: string;
}

export type SignerCallback = (xdr: string) => Promise<string>;

/**
 * Minimal Soroban RPC surface `submitMint` needs (B3/B4). Core stays
 * transport-injected so unit tests never touch a network; the real
 * `rpc.Server` is adapted at the call sites (scripts, server handlers).
 *
 * `assembleTransaction` must return the assembled **envelope XDR string** —
 * `rpc.Server` users get this from `assembleTransaction(tx, sim).build().toXDR()`.
 */
export interface SorobanTransport {
  simulateTransaction(xdr: string): Promise<unknown>;
  assembleTransaction(xdr: string, sim: unknown): string;
  sendTransaction(signedXdr: string): Promise<{ status: string; hash?: string }>;
  getTransaction(hash: string): Promise<{ status: string }>;
  /** Current account sequence for `address`. Lets `submitMint` avoid a bogus `0`. */
  getAccountSequence?(address: string): Promise<string>;
  /**
   * Submit a restore-footprint round trip for an archived entry and return the
   * **restored envelope XDR** to re-simulate.
   */
  restoreFootprint?(xdr: string): Promise<string>;
  /** Latest ledger sequence; send() uses it to bound USDC approve expiry. */
  getLatestLedger?(): Promise<number>;
}

/** Confirmation polling knobs — injectable so tests never sleep for real. */
export interface MintConfirmOptions {
  /** Maximum `getTransaction` polls before `MintUnconfirmedError`. Default 20. */
  maxAttempts?: number;
  /** Delay between polls in ms. Default 3000. Set 0 in tests. */
  pollIntervalMs?: number;
}

const DEFAULT_CONFIRM_ATTEMPTS = 20;
const DEFAULT_CONFIRM_POLL_MS = 3000;
/** Least total wait when the caller sets neither confirmation option. */
const DEFAULT_CONFIRM_WINDOW_MS = 60_000;

/**
 * How long the assembled mint transaction stays valid.
 *
 * This **must** outlive the default confirmation window below
 * (about 60s). At 30s a transaction
 * that was merely slow to be included expired (`txTOO_LATE`) and was dropped with its
 * sequence unconsumed, while `submitMint` kept polling for another 30s and finally
 * reported `MINT_UNCONFIRMED` for a transaction that could never confirm.
 *
 * Observed on mainnet: the broadcast hash was absent from both Horizon and Soroban
 * RPC, and the sponsor's sequence had not advanced — the signature of an expiry, not
 * of a pending transaction.
 */
const TX_VALIDITY_SECONDS = 180;

/**
 * Inclusion fee bid per operation, in stroops.
 *
 * The Stellar base fee is 100 stroops, but under surge pricing
 * (`ledger_capacity_usage` above the 0.5 threshold) the fee a transaction must bid to
 * be *includable at all* is `100 × (capacity / 0.5)`. Bidding the bare 100 while the
 * requirement sits at 104 does not get the transaction rejected — `sendTransaction`
 * still returns PENDING — the transaction simply can never be included, sits in the
 * queue, and is evicted. It then reports `NOT_FOUND` from every provider with its
 * sequence unconsumed, which is indistinguishable from "still pending" to the caller.
 *
 * Observed on mainnet at 0.52 capacity: required 104, bid 100, two mints vanished.
 * `fee_stats.max_fee.p50` was 22,592 stroops, i.e. real bidders pay far more than the
 * base fee. 100,000 (0.01 XLM) clears typical surge with room to spare and is
 * negligible against a CCTP transfer; only the inclusion portion is spent, the
 * resource fee is set from simulation.
 */
const INCLUSION_FEE_BID = '100000';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const TESTNET_FORWARDER = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
export const MAINNET_FORWARDER = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';
/** @deprecated Pass `forwarderContractId` explicitly; no implicit network default is used. */
export const DEFAULT_FORWARDER = TESTNET_FORWARDER;

const CONTRACT_ERROR_NAMES: Record<number, string> = {
  6905: 'InvalidDestinationDomain', 6906: 'InvalidDestinationCaller', 6908: 'NonceAlreadyUsed',
  7116: 'UnsupportedFinalityThreshold', 7117: 'MessageExpired', 7119: 'InvalidLocalDecimals', 7120: 'DecimalConversion',
  7300: 'HookDataTooShort', 7301: 'InvalidMintRecipient', 7302: 'InvalidRecipient',
  7303: 'InvalidMessageVersion', 7305: 'InvalidBurnMessageFormat', 7313: 'InvalidHookVersion',
  7314: 'NoTokensMinted',
};

function contractCodeFrom(simError: string): number | undefined {
  const m = /Error\(Contract, #(\d+)\)/.exec(simError);
  return m ? Number(m[1]) : undefined;
}

export function resolveForwarder(network?: 'testnet' | 'mainnet'): string {
  if (network === 'mainnet') return MAINNET_FORWARDER;
  if (network === 'testnet') return TESTNET_FORWARDER;
  throw new InvalidConfigError('network required: "testnet" | "mainnet" (no silent testnet default).');
}

/** Boundary helper: JS callers can omit required strings, so accept `undefined` honestly. */
function valueOrEmpty(v: string | undefined): string {
  return v ?? '';
}

function hexToBytes(hex: string): Buffer {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0 || clean.length === 0) {
    throw new ForwarderContractError('input', 'Invalid hex: charset+even-length required.');
  }
  return Buffer.from(clean, 'hex');
}

/**
 * Builds a real Stellar Soroban XDR transaction that calls mint_and_forward on the forwarder contract.
 */
export function buildMintAndForwardXdr(params: MintParams): string {
  // O15/B2: sourceAccount is required — no destination fallback exists any more.
  if (!params.sourceAccount || !StrKey.isValidEd25519PublicKey(params.sourceAccount)) {
    throw new InvalidAddressError(valueOrEmpty(params.sourceAccount), 'sourceAccount is required and must be a valid G... StrKey');
  }
  if (!params.forwarderContractId) {
    throw new InvalidConfigError('forwarderContractId is required — there is no implicit network default.');
  }
  if (!params.networkPassphrase) {
    throw new InvalidConfigError('networkPassphrase is required — pass Networks.TESTNET or Networks.PUBLIC.');
  }
  if (!params.sourceSequence || !/^\d+$/.test(params.sourceSequence)) {
    throw new InvalidConfigError('sourceSequence is required when the transport cannot supply one.');
  }
  const contractId = params.forwarderContractId;
  const passphrase = params.networkPassphrase;

  try {
    const source = new Account(params.sourceAccount, params.sourceSequence);
    const contract = new Contract(contractId);
    // B2: Circle's mint_and_forward(message: Bytes, attestation: Bytes) — recipient
    // lives in the hookData carried by `message`, not in a third argument. hookData is
    // variable length: 32 + strkey length — 88 bytes for `G...`/`C...`, 101 for `M...`.
    const op = contract.call(
      'mint_and_forward',
      nativeToScVal(hexToBytes(params.message)),
      nativeToScVal(hexToBytes(params.signature)),
    );
    const tx = new TransactionBuilder(source, {
      fee: INCLUSION_FEE_BID,
      networkPassphrase: passphrase,
    })
      .addOperation(op)
      .setTimeout(TX_VALIDITY_SECONDS)
      .build();
    return tx.toXDR();
  } catch (err) {
    if (err instanceof InvalidAddressError) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new ForwarderContractError(contractId, reason);
  }
}

/**
 * Translates an EVM 20-byte or 32-byte hexadecimal address into a Stellar G... public key (strkey).
 * If the address is already a valid Stellar G... address, it returns it unchanged.
 */
export function translateToStellar(evmAddress: string): string {
  if (typeof evmAddress !== 'string') {
    throw new InvalidAddressError(String(evmAddress), 'Address must be a string');
  }

  const trimmed = evmAddress.trim();

  // If already a valid Stellar G..., M... (muxed), or C... (contract) address, return as is
  if (
    StrKey.isValidEd25519PublicKey(trimmed) ||
    StrKey.isValidMed25519PublicKey(trimmed) ||
    StrKey.isValidContract(trimmed)
  ) {
    return trimmed;
  }

  let cleanHex = trimmed.startsWith('0x') || trimmed.startsWith('0X')
    ? trimmed.slice(2)
    : trimmed;

  // If 20-byte EVM address (40 hex chars), left-pad to 32 bytes (64 hex chars)
  if (cleanHex.length === 40) {
    cleanHex = cleanHex.padStart(64, '0');
  }

  if (cleanHex.length !== 64 || !/^[0-9a-fA-F]+$/.test(cleanHex)) {
    throw new InvalidAddressError(evmAddress, 'cannot translate to Stellar public key');
  }

  const buffer = Buffer.from(cleanHex, 'hex');
  // Reject zero addresses (20 or 32 byte)
  if (buffer.every(b => b === 0)) {
    throw new InvalidAddressError(evmAddress, 'zero address not allowed');
  }

  return StrKey.encodeEd25519PublicKey(buffer);
}

/**
 * Builds, simulates, assembles, signs, broadcasts and confirms the CCTP mint (B3/B4).
 * Delegates signing to the caller; returns the **network tx hash** only once the
 * network reports SUCCESS, so callers can never persist a receipt for a mint
 * that did not land.
 *
 * Throws:
 * - `ForwarderContractError` / `InvalidAddressError` for local build problems.
 * - `MintFailedError` when simulate, assemble, sign or send fails, or on FAILED.
 * - `MintUnconfirmedError` when no SUCCESS is observed within the polling window.
 */
export async function submitMint(
  params: MintParams,
  signer: SignerCallback,
  rpc: SorobanTransport,
  confirm: MintConfirmOptions = {}
): Promise<{ txHash: string }> {
  const delays =
    confirm.maxAttempts === undefined && confirm.pollIntervalMs === undefined
      ? [...confirmDelays(DEFAULT_CONFIRM_POLL_MS, DEFAULT_CONFIRM_WINDOW_MS)]
      : undefined;
  const maxAttempts = confirm.maxAttempts ?? (delays ? delays.length + 1 : DEFAULT_CONFIRM_ATTEMPTS);
  const pollIntervalMs = confirm.pollIntervalMs ?? DEFAULT_CONFIRM_POLL_MS;
  const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));

  try {
    // D3: refuse a sequence the network is guaranteed to reject with txBAD_SEQ.
    const sourceSequence = params.sourceSequence
      ?? (rpc.getAccountSequence ? await rpc.getAccountSequence(params.sourceAccount) : undefined);
    if (!sourceSequence) {
      throw new InvalidConfigError(
        'sourceSequence is required: pass it explicitly or provide SorobanTransport.getAccountSequence(address). ' +
          'Using "0" builds a transaction the network rejects with txBAD_SEQ.'
      );
    }
    const xdr = buildMintAndForwardXdr({ ...params, sourceSequence });

    const simulate = async (envelope: string): Promise<unknown> => {
      let result: unknown;
      try {
        result = await rpc.simulateTransaction(envelope);
      } catch (e) {
        throw new MintFailedError(params.message, `simulate: ${reason(e)}`);
      }
      // D1: a contract rejection is a simulation *result*, not an exception; never
      // hand it to assembleTransaction.
      const simError = (result as { error?: string } | undefined)?.error;
      if (simError) {
        const code = contractCodeFrom(simError);
        const name = code === undefined ? undefined : CONTRACT_ERROR_NAMES[code];
        throw new MintFailedError(params.message, `simulate: ${simError}${name ? ` (${name})` : ''}`, code);
      }
      return result;
    };

    // B4: never send an un-simulated Soroban tx — footprint + fee come from simulation.
    let effectiveXdr = xdr;
    let sim = await simulate(effectiveXdr);

    // D2: an archived entry requires a restore-footprint round trip before simulation succeeds.
    const preamble = (sim as { restorePreamble?: unknown } | undefined)?.restorePreamble;
    if (preamble) {
      if (!rpc.restoreFootprint) {
        throw new MintFailedError(
          params.message,
          'simulation requires a footprint restore, but the transport does not implement restoreFootprint(xdr)'
        );
      }
      effectiveXdr = await rpc.restoreFootprint(effectiveXdr);
      sim = await simulate(effectiveXdr);
    }
    const assembled = rpc.assembleTransaction(effectiveXdr, sim);

    const signed = await signer(assembled);

    let sent = await rpc.sendTransaction(signed);
    if (sent.status === 'TRY_AGAIN_LATER') {
      await sleep(1000);
      sent = await rpc.sendTransaction(signed);
    }
    if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
      throw new MintFailedError(params.message, `send status=${sent.status}`);
    }
    if (!sent.hash) {
      throw new MintFailedError(params.message, `send status=${sent.status} without a hash`);
    }
    const hash = sent.hash;

    // B3: do not report success until the network confirms SUCCESS.
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let status: string;
      try {
        status = (await rpc.getTransaction(hash)).status;
      } catch {
        // A transient RPC/network error while polling is "confirmation not observed",
        // not a failed mint — keep polling and let SUCCESS/FAILED/the window decide,
        // so the broadcast hash survives as MINT_UNCONFIRMED rather than MINT_FAILED.
        status = 'NOT_FOUND';
      }
      if (status === 'SUCCESS') return { txHash: hash };
      if (status === 'FAILED') {
        throw new MintFailedError(params.message, 'transaction FAILED on network');
      }
      const isLastAttempt = attempt === maxAttempts - 1;
      const delayMs = delays?.[attempt] ?? pollIntervalMs;
      if (!isLastAttempt && delayMs > 0) await sleep(delayMs);
    }
    throw new MintUnconfirmedError(params.message, hash);
  } catch (error) {
    if (error instanceof AnchorCCTPError) throw error;
    throw new MintFailedError(params.message, reason(error));
  }
}
