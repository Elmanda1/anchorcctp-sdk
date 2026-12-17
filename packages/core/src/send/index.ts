import { createHash } from 'node:crypto';
import { AttestationClient } from '../attestation/index.js';
import {
  AnchorCCTPError,
  BurnFailedError,
  DestinationMintError,
  IdempotencyConflictError,
  InvalidConfigError,
} from '../errors/index.js';
import type { AnchorCCTPEventEmitter } from '../events/index.js';
import type { SignerCallback, SorobanTransport } from '../forwarder/index.js';
import type { Logger } from '../logger/index.js';
import { planSend } from './plan.js';
import type { OutboundRecord, OutboundStore } from './store.js';
import { buildDepositForBurnXdr } from './xdr.js';

const STELLAR_DOMAIN_ID = 27;

export interface DestinationMinter {
  mint(message: string, attestation: string): Promise<{ txHash: string }>;
}

export interface SendParams {
  amountStroops: bigint;
  destinationDomain: number;
  mintRecipient: string;
  destinationCaller?: string;
  mode?: 'standard' | 'fast';
  maxFee: bigint;
  hookData?: Buffer;
  idempotencyKey: string;
  sourceAccount: string;
  signer: SignerCallback;
  destinationMinter?: DestinationMinter;
}

export interface SendResult {
  idempotencyKey: string;
  status: 'burned' | 'attested' | 'minted';
  burnTxHash: string;
  cctpAmount: bigint;
  dustStroops: bigint;
  maxFee: bigint;
  message?: string;
  attestation?: string;
  mintTxHash?: string;
  destinationDomain: number;
}

export interface SendContext {
  network: 'testnet' | 'mainnet';
  networkPassphrase: string;
  rpc: SorobanTransport;
  attestationClient: AttestationClient;
  outboundStore: OutboundStore;
  emitter: AnchorCCTPEventEmitter;
  logger: Logger;
  confirmMaxAttempts?: number;
  confirmPollMs?: number;
}

function fingerprintParams(params: SendParams, network: string): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        network,
        amountStroops: params.amountStroops.toString(),
        destinationDomain: params.destinationDomain,
        mintRecipient: params.mintRecipient,
        destinationCaller: params.destinationCaller ?? '',
        mode: params.mode ?? 'standard',
        maxFee: params.maxFee.toString(),
        hookData: params.hookData ? params.hookData.toString('hex') : '',
        sourceAccount: params.sourceAccount,
      })
    )
    .digest('hex');
}

function toResult(record: OutboundRecord): SendResult {
  return {
    idempotencyKey: record.idempotencyKey,
    status: record.status === 'pending' ? 'burned' : record.status,
    burnTxHash: record.burnTxHash ?? '',
    cctpAmount: record.cctpAmount,
    dustStroops: record.dustStroops,
    maxFee: record.maxFee,
    ...(record.message === undefined ? {} : { message: record.message }),
    ...(record.attestation === undefined ? {} : { attestation: record.attestation }),
    ...(record.mintTxHash === undefined ? {} : { mintTxHash: record.mintTxHash }),
    destinationDomain: record.destinationDomain,
  };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Burns USDC on Stellar via TokenMessengerMinterV2.deposit_for_burn, polls Iris v2
 * for the outbound attestation, and optionally mints on the destination chain.
 * Idempotent per `idempotencyKey`: resumes from the persisted state without re-burning.
 */
export async function send(params: SendParams, ctx: SendContext): Promise<SendResult> {
  if (!params.idempotencyKey) {
    throw new InvalidConfigError('idempotencyKey is required for outbound send()');
  }

  const plan = planSend({
    amountStroops: params.amountStroops,
    destinationDomain: params.destinationDomain,
    mintRecipient: params.mintRecipient,
    destinationCaller: params.destinationCaller,
    mode: params.mode,
    maxFee: params.maxFee,
    hookData: params.hookData,
    sourceAccount: params.sourceAccount,
    network: ctx.network,
  });

  const fp = fingerprintParams(params, ctx.network);
  let record = await ctx.outboundStore.get(params.idempotencyKey);

  if (record && record.paramsFingerprint !== fp) {
    throw new IdempotencyConflictError(params.idempotencyKey);
  }

  if (!record) {
    record = {
      idempotencyKey: params.idempotencyKey,
      paramsFingerprint: fp,
      status: 'pending',
      cctpAmount: plan.cctpAmount,
      dustStroops: plan.dustStroops,
      maxFee: plan.maxFee,
      destinationDomain: plan.destinationDomain,
      updatedAt: new Date().toISOString(),
    };
    await ctx.outboundStore.put(record);
  }

  if (record.status === 'minted') {
    return toResult(record);
  }

  if (record.status === 'pending') {
    const seq = ctx.rpc.getAccountSequence
      ? await ctx.rpc.getAccountSequence(params.sourceAccount)
      : undefined;
    if (!seq) {
      throw new InvalidConfigError('SorobanTransport.getAccountSequence is required for send()');
    }

    const xdr = buildDepositForBurnXdr({
      plan,
      sourceAccount: params.sourceAccount,
      sourceSequence: seq,
      networkPassphrase: ctx.networkPassphrase,
    });

    let effectiveXdr = xdr;
    let sim = await ctx.rpc.simulateTransaction(effectiveXdr);
    const simErr = (sim as { error?: string } | undefined)?.error;
    if (simErr) {
      throw new BurnFailedError(params.idempotencyKey, `simulate: ${simErr}`);
    }

    const preamble = (sim as { restorePreamble?: unknown } | undefined)?.restorePreamble;
    if (preamble && ctx.rpc.restoreFootprint) {
      effectiveXdr = await ctx.rpc.restoreFootprint(effectiveXdr);
      sim = await ctx.rpc.simulateTransaction(effectiveXdr);
      const retryErr = (sim as { error?: string } | undefined)?.error;
      if (retryErr) {
        throw new BurnFailedError(params.idempotencyKey, `simulate: ${retryErr}`);
      }
    }

    const assembled = ctx.rpc.assembleTransaction(effectiveXdr, sim);
    const signed = await params.signer(assembled);

    let sent = await ctx.rpc.sendTransaction(signed);
    if (sent.status === 'TRY_AGAIN_LATER') {
      await sleep(1000);
      sent = await ctx.rpc.sendTransaction(signed);
    }
    if ((sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') || !sent.hash) {
      throw new BurnFailedError(params.idempotencyKey, `send status=${sent.status}`);
    }

    const maxAttempts = ctx.confirmMaxAttempts ?? 20;
    const pollMs = ctx.confirmPollMs ?? 0;
    let confirmed = false;
    for (let i = 0; i < maxAttempts; i++) {
      const txStatus = (await ctx.rpc.getTransaction(sent.hash)).status;
      if (txStatus === 'SUCCESS') {
        confirmed = true;
        break;
      }
      if (txStatus === 'FAILED') {
        throw new BurnFailedError(params.idempotencyKey, 'burn transaction FAILED on Stellar');
      }
      if (i < maxAttempts - 1 && pollMs > 0) await sleep(pollMs);
    }
    if (!confirmed) {
      throw new BurnFailedError(params.idempotencyKey, `burn transaction ${sent.hash} unconfirmed`);
    }

    record = {
      ...record,
      status: 'burned',
      burnTxHash: sent.hash,
      updatedAt: new Date().toISOString(),
    };
    await ctx.outboundStore.put(record);
    ctx.emitter.emit('onSendBurned', {
      idempotencyKey: record.idempotencyKey,
      burnTxHash: sent.hash,
      destinationDomain: record.destinationDomain,
      cctpAmount: record.cctpAmount,
      dustStroops: record.dustStroops,
    });
  }

  if (record.status === 'burned') {
    const att = await ctx.attestationClient.pollAttestationByTx(
      STELLAR_DOMAIN_ID,
      record.burnTxHash ?? '',
      undefined,
      { expectedDestinationDomain: record.destinationDomain }
    );
    record = {
      ...record,
      status: 'attested',
      message: att.message,
      attestation: att.attestation ?? att.signature,
      updatedAt: new Date().toISOString(),
    };
    await ctx.outboundStore.put(record);
    ctx.emitter.emit('onSendAttested', {
      idempotencyKey: record.idempotencyKey,
      burnTxHash: record.burnTxHash ?? '',
      destinationDomain: record.destinationDomain,
      message: att.message,
    });
  }

  if (record.status === 'attested' && params.destinationMinter) {
    try {
      const minted = await params.destinationMinter.mint(
        record.message ?? '',
        record.attestation ?? ''
      );
      record = {
        ...record,
        status: 'minted',
        mintTxHash: minted.txHash,
        updatedAt: new Date().toISOString(),
      };
      await ctx.outboundStore.put(record);
    } catch (err: unknown) {
      if (err instanceof AnchorCCTPError) throw err;
      throw new DestinationMintError(
        record.destinationDomain,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  ctx.logger.info('Outbound CCTP send completed', {
    idempotencyKey: record.idempotencyKey,
    status: record.status,
    burnTxHash: record.burnTxHash,
  });

  return toResult(record);
}
