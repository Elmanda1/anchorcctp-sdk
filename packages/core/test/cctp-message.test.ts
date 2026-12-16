import { decodeCctpMessage, MIN_MESSAGE_BYTES, parseTransferAmounts } from '../src/cctp-message.js';
import { AttestationVerificationError } from '../src/errors/index.js';

function buildFrame(overrides: {
  version?: number;
  sourceDomain?: number;
  destinationDomain?: number;
  minFinality?: number;
  executed?: number;
  burnVersion?: number;
  amount?: bigint;
  maxFee?: bigint;
  fee?: bigint;
  expirationBlock?: bigint;
  hookHex?: string;
} = {}): string {
  const hook = Buffer.from(overrides.hookHex ?? '', 'hex');
  const buf = Buffer.alloc(MIN_MESSAGE_BYTES + hook.length);
  buf.writeUInt32BE(overrides.version ?? 1, 0);
  buf.writeUInt32BE(overrides.sourceDomain ?? 6, 4);
  buf.writeUInt32BE(overrides.destinationDomain ?? 27, 8);
  Buffer.alloc(32, 0x11).copy(buf, 12);
  Buffer.alloc(32, 0x22).copy(buf, 44);
  Buffer.alloc(32, 0x33).copy(buf, 76);
  Buffer.alloc(32, 0x44).copy(buf, 108);
  buf.writeUInt32BE(overrides.minFinality ?? 1000, 140);
  buf.writeUInt32BE(overrides.executed ?? 1000, 144);
  buf.writeUInt32BE(overrides.burnVersion ?? 1, 148);
  Buffer.alloc(32, 0x55).copy(buf, 152);
  Buffer.alloc(32, 0x66).copy(buf, 184);
  const put = (abs: number, v: bigint) => buf.write(v.toString(16).padStart(64, '0'), abs, 'hex');
  put(216, overrides.amount ?? 1_000_000n);
  Buffer.alloc(32, 0x77).copy(buf, 248);
  put(280, overrides.maxFee ?? 13n);
  put(312, overrides.fee ?? 13n);
  put(344, overrides.expirationBlock ?? 0n);
  hook.copy(buf, 376);
  return '0x' + buf.toString('hex');
}

// Real Iris frame: minFinalityThreshold 1000, executed 1000, amount 100000, maxFee 5000, feeExecuted 13.
const MESSAGE = '0x00000001000000060000001bb7757e8fb73064f5ab68152c80d7ac6f04cecbd36e45e2bb68862733171563e10000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b83de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e000003e8000003e800000001000000000000000000000000036cbd53842c5426634e7929541ec2318f3dcf7e3de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e00000000000000000000000000000000000000000000000000000000000186a0000000000000000000000000edd1b3b72e41d16425075eabe699612fe22c0e630000000000000000000000000000000000000000000000000000000000001388000000000000000000000000000000000000000000000000000000000000000d00000000000000000000000000000000000000000000000000000000004a27d5afa242f2788ec0c886c66359e6ce40e37b46d821633136aecbf17272042bd4da';

it('parses amount=100000 and feeExecuted=13 from the real Fast frame', () => {
  expect(parseTransferAmounts(MESSAGE)).toEqual({ amount: 100000n, feeExecuted: 13n });
});

it('rejects short messages fail-closed', () => {
  expect(() => parseTransferAmounts('0x1234')).toThrow(/too short/i);
});

it('throws AttestationVerificationError (not a bare Error) on short input', () => {
  expect(() => parseTransferAmounts('0x1234')).toThrow(AttestationVerificationError);
});

it('accepts a message without the 0x prefix', () => {
  expect(parseTransferAmounts(MESSAGE.slice(2))).toEqual({ amount: 100000n, feeExecuted: 13n });
});

it('parses the boundary message that is exactly MIN_MESSAGE_BYTES (376 bytes)', () => {
  const buf = Buffer.alloc(MIN_MESSAGE_BYTES, 0);
  buf.writeBigUInt64BE(7n, 312 + 24);
  buf.writeBigUInt64BE(9n, 216 + 24);
  expect(parseTransferAmounts('0x' + buf.toString('hex'))).toEqual({
    amount: 9n,
    feeExecuted: 7n,
  });
});

test('rejects a 375-byte frame the old 344-byte floor accepted', () => {
  expect(() => decodeCctpMessage(buildFrame().slice(0, 2 + 375 * 2))).toThrow(AttestationVerificationError);
});

test('rejects odd-length and non-hex payloads instead of truncating', () => {
  expect(() => decodeCctpMessage('0xabc')).toThrow(AttestationVerificationError);
  expect(() => decodeCctpMessage('0x' + 'zz'.repeat(400))).toThrow(AttestationVerificationError);
});

test('decodes every canonical field', () => {
  const f = decodeCctpMessage(buildFrame({ amount: 2_500_000n, maxFee: 13n, fee: 13n }));
  expect(f).toMatchObject({
    version: 1,
    sourceDomain: 6,
    destinationDomain: 27,
    burnVersion: 1,
    minFinalityThreshold: 1000,
    finalityThresholdExecuted: 1000,
    amount: 2_500_000n,
    maxFee: 13n,
    feeExecuted: 13n,
    expirationBlock: 0n,
  });
  expect(f.nonce).toHaveLength(66);
});

test('extracts the forwarded strkey from hook data', () => {
  const recipient = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const bytes = Buffer.from(recipient, 'utf8');
  const hook = Buffer.alloc(32 + bytes.length);
  hook.writeUInt32BE(0, 24);
  hook.writeUInt32BE(bytes.length, 28);
  bytes.copy(hook, 32);
  expect(decodeCctpMessage(buildFrame({ hookHex: hook.toString('hex') })).hookRecipient).toBe(recipient);
});

test('parseTransferAmounts still works with buildFrame', () => {
  expect(parseTransferAmounts(buildFrame({ amount: 7n, fee: 3n }))).toEqual({ amount: 7n, feeExecuted: 3n });
});

describe('hookRecipient strictness', () => {
  const G = 'GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD';
  const seg = (str: string, prefixByte = 0): string => {
    const b = Buffer.from(str, 'utf8');
    const h = Buffer.alloc(32 + b.length);
    h.fill(prefixByte, 0, 24);
    h.writeUInt32BE(b.length, 28);
    b.copy(h, 32);
    return h.toString('hex');
  };

  it('hookRecipient requires a valid StrKey like the on-chain forwarder', () => {
    expect(decodeCctpMessage(buildFrame({ hookHex: seg('not-a-strkey') })).hookRecipient).toBeUndefined();
    expect(decodeCctpMessage(buildFrame({ hookHex: seg(G, 0x07) })).hookRecipient).toBe(G);
  });
});
