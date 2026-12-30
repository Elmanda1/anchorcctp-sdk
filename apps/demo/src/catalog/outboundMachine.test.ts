import { describe, it, expect } from 'vitest';
import {
  initialOutbound,
  reduceOutbound,
  parseUsdcStroops,
  formatUnits,
  describePreview,
  buildInitiateRequest,
  nextStatusDelay,
  outboundRows,
  MEMO_MAX_CHARS,
  type OutboundState,
  type OutboundEvent,
  type OutboundStep,
} from './outboundMachine.js';

const SOURCE = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const EVM = '0x' + '11'.repeat(20);
const BURN = 'ab'.repeat(32);

const PREVIEW = {
  cctpAmount: '100000000',
  dustStroops: '7',
  maxFee: '10000',
  minimumFeeBps: 1,
  finalityThreshold: 2000,
};

function run(events: OutboundEvent[], from: OutboundState = initialOutbound): OutboundState {
  return events.reduce(reduceOutbound, from);
}

const start: OutboundEvent = { type: 'start', amount: '100.0000007', recipient: EVM, memo: '' };
const initiatedBurn: OutboundEvent = {
  type: 'initiated',
  intentId: 'send_1',
  step: 'burn',
  xdr: 'XDR1',
  preview: PREVIEW,
};

describe('parseUsdcStroops (7 dp, integer only)', () => {
  it.each([
    ['100', 1_000_000_000n],
    ['100.0000007', 1_000_000_007n],
    ['0.0000001', 1n],
    [' 1.5 ', 15_000_000n],
  ])('parses %s', (raw, expected) => {
    expect(parseUsdcStroops(raw)).toBe(expected);
  });

  it.each(['', '0', '0.0000000', '-1', '1.12345678', '1e3', 'abc', '1,5', '.5', '1.'])(
    'rejects %j',
    (raw) => {
      expect(() => parseUsdcStroops(raw)).toThrow();
    },
  );
});

describe('formatUnits', () => {
  it('formats base units without floats', () => {
    expect(formatUnits('100000000', 6)).toBe('100');
    expect(formatUnits('7', 7)).toBe('0.0000007');
    expect(formatUnits('10000', 6)).toBe('0.01');
    expect(formatUnits('1234567', 6)).toBe('1.234567');
  });
});

describe('outbound state machine', () => {
  it('outbound panel previews dust and fee', () => {
    const s = run([start, initiatedBurn]);
    expect(s.step).toBe('awaiting-burn-signature');
    if (!s.preview) throw new Error('state has no preview');
    expect(describePreview(s.preview)).toEqual({
      sendAmount: '100',
      dust: '0.0000007',
      maxFee: '0.01',
      feeBps: '1',
    });
  });

  it('outbound panel sends the memo to initiate', () => {
    const s = run([{ ...start, memo: 'invoice 42' }]);
    expect(s.step).toBe('initiating');
    expect(buildInitiateRequest(s, SOURCE)).toEqual({
      sourceAccount: SOURCE,
      amount: '1000000007',
      destinationDomain: 6,
      mintRecipient: EVM,
      memo: 'invoice 42',
    });
  });

  it('omits the memo field when empty', () => {
    const s = run([start]);
    expect(buildInitiateRequest(s, SOURCE)).not.toHaveProperty('memo');
  });

  it('rejects a memo over the server bound and a bad recipient before any request', () => {
    const longMemo = run([{ ...start, memo: 'x'.repeat(MEMO_MAX_CHARS + 1) }]);
    expect(longMemo.step).toBe('error');
    expect(longMemo.error?.code).toBe('INVALID_PARAMS');
    const bad = run([{ ...start, recipient: '0x123' }]);
    expect(bad.step).toBe('error');
    const zero = run([{ ...start, amount: '0' }]);
    expect(zero.step).toBe('error');
  });

  it('walks approve → burn → attesting → attested → minted', () => {
    const steps: OutboundStep[] = [];
    let s = initialOutbound;
    const feed = (e: OutboundEvent) => {
      s = reduceOutbound(s, e);
      steps.push(s.step);
    };
    feed(start);
    feed({ ...initiatedBurn, step: 'approve' });
    feed({ type: 'signed' });
    feed({ type: 'submitted', step: 'burn', xdr: 'XDR2', approveTxHash: 'cd'.repeat(32) });
    feed({ type: 'signed' });
    feed({ type: 'submitted', step: 'attesting', burnTxHash: BURN });
    feed({ type: 'status', status: 'attesting' });
    feed({ type: 'status', status: 'attested', message: '0xaa', attestation: '0xbb' });
    feed({ type: 'mint-requested' });
    feed({ type: 'mint-sent' });
    feed({ type: 'minted', txHash: '0x' + '22'.repeat(32), alreadyMinted: false });
    expect(steps).toEqual([
      'initiating',
      'awaiting-approve-signature',
      'submitting-approve',
      'awaiting-burn-signature',
      'submitting-burn',
      'attesting',
      'attesting',
      'attested',
      'awaiting-mint-signature',
      'minting',
      'minted',
    ]);
    expect(s.burnTxHash).toBe(BURN);
    expect(s.xdr).toBe('XDR2');
    expect(s.mintTxHash).toBe('0x' + '22'.repeat(32));
  });

  it('shows an already-minted nonce as minted without a hash', () => {
    const s = run([
      start,
      initiatedBurn,
      { type: 'signed' },
      { type: 'submitted', step: 'attesting', burnTxHash: BURN },
      { type: 'status', status: 'attested', message: '0xaa', attestation: '0xbb' },
      { type: 'mint-requested' },
      { type: 'minted', alreadyMinted: true },
    ]);
    expect(s.step).toBe('minted');
    expect(s.alreadyMinted).toBe(true);
  });

  it('keeps the server code and remediation, and retry resumes the failed step', () => {
    const submitting = run([start, initiatedBurn, { type: 'signed' }]);
    const failed = reduceOutbound(submitting, {
      type: 'failed',
      code: 'TX_UNCONFIRMED',
      message: 'not confirmed',
      remediation: 'Retry submit with the same signed XDR.',
    });
    expect(failed.step).toBe('error');
    expect(failed.error).toEqual({
      code: 'TX_UNCONFIRMED',
      message: 'not confirmed',
      remediation: 'Retry submit with the same signed XDR.',
    });
    // The prepared XDR is kept so the same envelope can be re-submitted.
    expect(reduceOutbound(failed, { type: 'retry' }).step).toBe('awaiting-burn-signature');
    expect(reduceOutbound(failed, { type: 'retry' }).xdr).toBe('XDR1');
  });

  it('a failed burn tx restarts from initiate; a failed mint resumes at attested', () => {
    const burnFailed = reduceOutbound(run([start, initiatedBurn, { type: 'signed' }]), {
      type: 'failed',
      code: 'TX_FAILED',
      message: 'm',
      remediation: 'r',
    });
    expect(reduceOutbound(burnFailed, { type: 'retry' }).step).toBe('idle');

    const attested = run([
      start,
      initiatedBurn,
      { type: 'signed' },
      { type: 'submitted', step: 'attesting', burnTxHash: BURN },
      { type: 'status', status: 'attested', message: '0xaa', attestation: '0xbb' },
      { type: 'mint-requested' },
    ]);
    const mintFailed = reduceOutbound(attested, { type: 'failed', code: 'MINT_FAILED', message: 'm', remediation: 'r' });
    const back = reduceOutbound(mintFailed, { type: 'retry' });
    expect(back.step).toBe('attested');
    expect(back.attestation).toBe('0xbb');
  });

  it('lists Bridge Kit rows: approve skipped when the allowance is enough, attestation active while waiting', () => {
    const status = (s: OutboundState) => outboundRows(s).map((r) => `${r.id}:${r.status}`);
    expect(status(initialOutbound)).toEqual(['approve:pending', 'burn:pending', 'attest:pending', 'mint:pending']);
    const burnReady = run([start, initiatedBurn]);
    expect(status(burnReady)).toEqual(['approve:skipped', 'burn:active', 'attest:pending', 'mint:pending']);
    const waiting = run([start, initiatedBurn, { type: 'signed' }, { type: 'submitted', step: 'attesting', burnTxHash: BURN }]);
    expect(status(waiting)).toEqual(['approve:skipped', 'burn:done', 'attest:active', 'mint:pending']);
    const approving = run([start, { ...initiatedBurn, step: 'approve' }]);
    expect(status(approving)).toEqual(['approve:active', 'burn:pending', 'attest:pending', 'mint:pending']);
    const attested = reduceOutbound(waiting, { type: 'status', status: 'attested', message: '0xaa', attestation: '0xbb' });
    expect(status(attested)).toEqual(['approve:skipped', 'burn:done', 'attest:done', 'mint:pending']);
    const minted = run([{ type: 'mint-requested' }, { type: 'minted', alreadyMinted: false }], attested);
    expect(status(minted)).toEqual(['approve:skipped', 'burn:done', 'attest:done', 'mint:done']);
  });

  it('status polling backs off', () => {
    expect(nextStatusDelay(0)).toBe(5_000);
    expect(nextStatusDelay(30)).toBeGreaterThan(nextStatusDelay(0));
    expect(nextStatusDelay(1000)).toBeLessThanOrEqual(15_000);
  });
});
