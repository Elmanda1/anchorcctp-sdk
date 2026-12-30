import { MAX_CCTP_AMOUNT } from '@anchor-cctp/core-sdk/decimals';

/**
 * Pure state machine for the outbound (Stellar → Base) panel. Mirrors Circle Bridge Kit:
 * approve (only when the allowance is short) → burn → attestation → mint. No React, no
 * network, no wallet: the panel drives it with events so every transition is unit-testable.
 */

/** The demo only sends to Base (CCTP domain 6 on both Base mainnet and Base Sepolia). */
export const OUTBOUND_DESTINATION_DOMAIN = 6;
/** Server bound on `memo` (`MAX_MEMO_CHARS` in server/handlers.ts). */
export const MEMO_MAX_CHARS = 64;
/** USDC on Stellar has 7 decimals. */
export const STELLAR_DECIMALS = 7;
const STROOPS_PER_CCTP_UNIT = 10n;
const MAX_STROOPS = MAX_CCTP_AMOUNT * STROOPS_PER_CCTP_UNIT;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export type OutboundStep =
  | 'idle'
  | 'initiating'
  | 'awaiting-approve-signature'
  | 'submitting-approve'
  | 'awaiting-burn-signature'
  | 'submitting-burn'
  | 'attesting'
  | 'attested'
  | 'awaiting-mint-signature'
  | 'minting'
  | 'minted'
  | 'error';

/** `preview` of `POST /api/send/initiate` (all amounts are decimal strings). */
export interface SendPreview {
  /** Amount that will be burned, in 6-dp CCTP units. */
  cctpAmount: string;
  /** Sub-6dp remainder that stays on Stellar, in stroops. */
  dustStroops: string;
  /** Fee cap sized from the Iris quote, in 6-dp CCTP units. */
  maxFee: string;
  minimumFeeBps: number;
  finalityThreshold: number;
}

export interface OutboundError {
  code: string;
  message: string;
  remediation: string;
}

export interface OutboundState {
  step: OutboundStep;
  /** Validated draft, kept for the initiate request. */
  amountStroops?: bigint;
  recipient?: string;
  memo?: string;
  intentId?: string;
  /** Unsigned XDR the wallet must sign for the current signature step. */
  xdr?: string;
  preview?: SendPreview;
  /** Whether the allowance was short, so an approve step precedes the burn. */
  approveNeeded?: boolean;
  approveTxHash?: string;
  burnTxHash?: string;
  /** CCTP message and attestation (0x hex) once Iris has signed. */
  message?: string;
  attestation?: string;
  mintTxHash?: string;
  alreadyMinted?: boolean;
  /** Client poll count for the status endpoint. */
  attempts: number;
  error?: OutboundError;
  /** Step `retry` returns to after an error. */
  resumeStep?: OutboundStep;
}

export const initialOutbound: OutboundState = { step: 'idle', attempts: 0 };

export type OutboundEvent =
  | { type: 'start'; amount: string; recipient: string; memo: string }
  | { type: 'initiated'; intentId: string; step: 'approve' | 'burn'; xdr: string; preview: SendPreview }
  | { type: 'signed' }
  | { type: 'submitted'; step: 'burn'; xdr: string; approveTxHash?: string }
  | { type: 'submitted'; step: 'attesting'; burnTxHash: string }
  | { type: 'status'; status: 'attesting' }
  | { type: 'status'; status: 'attested'; message: string; attestation: string }
  | { type: 'mint-requested' }
  | { type: 'mint-sent' }
  | { type: 'minted'; txHash?: string; alreadyMinted: boolean }
  | { type: 'failed'; code: string; message: string; remediation: string }
  | { type: 'retry' }
  | { type: 'reset' };

/** Parses a human USDC string (≤7 decimals) into stroops. Integer-only: no floats anywhere. */
export function parseUsdcStroops(raw: string): bigint {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Enter an amount in USDC.');
  if (trimmed.startsWith('-')) throw new Error('Amount must be greater than zero.');
  if (/^\d+\.\d{8,}$/.test(trimmed)) throw new Error('USDC has at most 7 decimal places on Stellar.');
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) throw new Error('Amount must be a plain USDC number such as 12.5.');
  const [whole = '0', frac = ''] = trimmed.split('.');
  const value = BigInt(whole) * 10n ** BigInt(STELLAR_DECIMALS) + BigInt(frac.padEnd(STELLAR_DECIMALS, '0'));
  if (value <= 0n) throw new Error('Amount must be greater than zero.');
  if (value > MAX_STROOPS) throw new Error('Amount is too large.');
  return value;
}

/** Formats a base-unit integer string as a decimal string, trimming trailing zeros. */
export function formatUnits(value: string, decimals: number): string {
  const v = BigInt(value);
  const unit = 10n ** BigInt(decimals);
  const whole = v / unit;
  const frac = (v % unit).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${String(whole)}.${frac}` : String(whole);
}

/** Display strings for the pre-signature preview. */
export function describePreview(p: SendPreview): { sendAmount: string; dust: string; maxFee: string; feeBps: string } {
  return {
    sendAmount: formatUnits(p.cctpAmount, 6),
    dust: formatUnits(p.dustStroops, STELLAR_DECIMALS),
    maxFee: formatUnits(p.maxFee, 6),
    feeBps: String(p.minimumFeeBps),
  };
}

/** Body of `POST /api/send/initiate`; `memo` is omitted when empty. */
export function buildInitiateRequest(
  state: Pick<OutboundState, 'amountStroops' | 'recipient' | 'memo'>,
  sourceAccount: string,
): Record<string, string | number> {
  if (state.amountStroops === undefined || !state.recipient) throw new Error('No validated draft to initiate.');
  return {
    sourceAccount,
    amount: String(state.amountStroops),
    destinationDomain: OUTBOUND_DESTINATION_DOMAIN,
    mintRecipient: state.recipient,
    ...(state.memo ? { memo: state.memo } : {}),
  };
}

const POLL_BASE_MS = 5_000;
const POLL_MAX_MS = 15_000;
const POLL_BACKOFF_AFTER = 12;

/** Delay before the next status probe: 5 s, easing to 15 s after ~1 minute of polling. */
export function nextStatusDelay(attempts: number): number {
  if (attempts < POLL_BACKOFF_AFTER) return POLL_BASE_MS;
  return Math.min(POLL_MAX_MS, POLL_BASE_MS + (attempts - POLL_BACKOFF_AFTER + 1) * 1_000);
}

/** Steps where the screen is waiting on the network, not on the user. */
export function isBusyStep(step: OutboundStep): boolean {
  return (
    step === 'initiating' ||
    step === 'submitting-approve' ||
    step === 'submitting-burn' ||
    step === 'attesting' ||
    step === 'minting'
  );
}

/** Server codes after which the signed tx is dead or the intent is gone: start over. */
const RESTART_CODES = new Set(['TX_FAILED', 'TX_REJECTED', 'XDR_MISMATCH', 'NO_INTENT', 'SIMULATION_FAILED']);

export type OutboundRowId = 'approve' | 'burn' | 'attest' | 'mint';
export type OutboundRowStatus = 'pending' | 'active' | 'done' | 'skipped';

const ROW_IDS: OutboundRowId[] = ['approve', 'burn', 'attest', 'mint'];

/** Bridge Kit style step list: which of approve / burn / attestation / mint is done, active or skipped. */
export function outboundRows(state: OutboundState): { id: OutboundRowId; status: OutboundRowStatus }[] {
  const at = state.step === 'error' ? (state.resumeStep ?? 'idle') : state.step;
  // Index of the row currently in progress; rows before it are done. 4 = everything done.
  let active: number;
  switch (at) {
    case 'awaiting-approve-signature':
    case 'submitting-approve':
      active = 0;
      break;
    case 'awaiting-burn-signature':
    case 'submitting-burn':
      active = 1;
      break;
    case 'attesting':
      active = 2;
      break;
    case 'attested':
    case 'awaiting-mint-signature':
    case 'minting':
      active = 3;
      break;
    case 'minted':
      active = 4;
      break;
    default:
      active = -1;
  }
  return ROW_IDS.map((id, i) => {
    if (id === 'approve' && state.approveNeeded === false && active > 0) return { id, status: 'skipped' };
    if (active === -1) return { id, status: 'pending' };
    if (i < active) return { id, status: 'done' };
    if (i === active) return { id, status: at === 'attested' ? 'pending' : 'active' };
    return { id, status: 'pending' };
  });
}

function resumeFor(state: OutboundState, code: string): OutboundStep {
  if (RESTART_CODES.has(code)) return 'idle';
  switch (state.step) {
    case 'submitting-approve':
      return 'awaiting-approve-signature';
    case 'submitting-burn':
      return 'awaiting-burn-signature';
    case 'awaiting-mint-signature':
    case 'minting':
      return 'attested';
    case 'initiating':
    case 'idle':
      return 'idle';
    default:
      return state.step;
  }
}

function invalid(message: string): OutboundState {
  return {
    ...initialOutbound,
    step: 'error',
    resumeStep: 'idle',
    error: { code: 'INVALID_PARAMS', message, remediation: 'Fix the highlighted input and try again.' },
  };
}

export function reduceOutbound(state: OutboundState, event: OutboundEvent): OutboundState {
  switch (event.type) {
    case 'start': {
      let amountStroops: bigint;
      try {
        amountStroops = parseUsdcStroops(event.amount);
      } catch (e) {
        return invalid(e instanceof Error ? e.message : 'Invalid amount.');
      }
      const recipient = event.recipient.trim();
      if (!EVM_ADDRESS_RE.test(recipient)) return invalid('Recipient must be a 0x Base address (20 bytes).');
      if (event.memo.length > MEMO_MAX_CHARS) return invalid(`Memo can be at most ${String(MEMO_MAX_CHARS)} characters.`);
      return { ...initialOutbound, step: 'initiating', amountStroops, recipient, memo: event.memo };
    }
    case 'initiated':
      if (state.step !== 'initiating') return state;
      return {
        ...state,
        step: event.step === 'approve' ? 'awaiting-approve-signature' : 'awaiting-burn-signature',
        intentId: event.intentId,
        approveNeeded: event.step === 'approve',
        xdr: event.xdr,
        preview: event.preview,
      };
    case 'signed':
      if (state.step === 'awaiting-approve-signature') return { ...state, step: 'submitting-approve' };
      if (state.step === 'awaiting-burn-signature') return { ...state, step: 'submitting-burn' };
      return state;
    case 'submitted':
      if (event.step === 'burn') {
        if (state.step !== 'submitting-approve') return state;
        return {
          ...state,
          step: 'awaiting-burn-signature',
          xdr: event.xdr,
          ...(event.approveTxHash ? { approveTxHash: event.approveTxHash } : {}),
        };
      }
      if (state.step !== 'submitting-burn' && state.step !== 'submitting-approve') return state;
      return { ...state, step: 'attesting', burnTxHash: event.burnTxHash, attempts: 0 };
    case 'status':
      if (state.step !== 'attesting') return state;
      if (event.status === 'attesting') return { ...state, attempts: state.attempts + 1 };
      return { ...state, step: 'attested', message: event.message, attestation: event.attestation };
    case 'mint-requested':
      return state.step === 'attested' ? { ...state, step: 'awaiting-mint-signature' } : state;
    case 'mint-sent':
      return state.step === 'awaiting-mint-signature' ? { ...state, step: 'minting' } : state;
    case 'minted':
      if (state.step !== 'minting' && state.step !== 'awaiting-mint-signature') return state;
      return {
        ...state,
        step: 'minted',
        alreadyMinted: event.alreadyMinted,
        ...(event.txHash ? { mintTxHash: event.txHash } : {}),
      };
    case 'failed':
      return {
        ...state,
        step: 'error',
        resumeStep: resumeFor(state, event.code),
        error: { code: event.code, message: event.message, remediation: event.remediation },
      };
    case 'retry': {
      if (state.step !== 'error') return state;
      const resume = state.resumeStep ?? 'idle';
      if (resume === 'idle') return initialOutbound;
      const { error: _error, resumeStep: _resume, ...rest } = state;
      return { ...rest, step: resume };
    }
    case 'reset':
      return initialOutbound;
  }
}
