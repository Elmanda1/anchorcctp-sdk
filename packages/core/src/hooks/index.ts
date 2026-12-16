import { StrKey } from '@stellar/stellar-sdk';
import { HookDataError } from '../errors/index.js';

/** AnchorCCTP memo carried in hookData metadata. */
export type Memo =
  | { type: 'text'; value: string }
  | { type: 'id'; value: bigint }
  | { type: 'hash'; value: Uint8Array };

/** Optional AnchorCCTP metadata fields appended after Circle's forwarder segment. */
export interface HookMetadata {
  memo?: Memo;
  anchorTransactionId?: string;
  routeId?: string;
  opaque?: Uint8Array;
}

/** Result of parsing hookData: forwarder recipient, metadata, and preserved unknown TLV entries. */
export interface DecodedHookData {
  forwardRecipient?: string;
  metadata?: HookMetadata;
  unknownEntries: { type: number; bytes: Uint8Array }[];
  raw: `0x${string}`;
}

const MAGIC = Buffer.from('ACTP', 'ascii');
const ENVELOPE_VERSION = 1;
const MAX_ENVELOPE = 1024;
const T_MEMO = 0x01;
const T_TXID = 0x02;
const T_ROUTE = 0x03;
const T_OPAQUE = 0x04;
const ROUTE_RE = /^[a-z0-9-]{1,32}$/;
const MAX_U64 = 2n ** 64n - 1n;

function isStrKey(s: string): boolean {
  return StrKey.isValidEd25519PublicKey(s) || StrKey.isValidContract(s) || StrKey.isValidMed25519PublicKey(s);
}

/** Returns a limit violation for the memo value bytes, or the encoded bytes. */
function encodeMemo(memo: Memo): Buffer {
  if (memo.type === 'text') {
    const b = Buffer.from(memo.value, 'utf8');
    if (b.length < 1 || b.length > 28) throw new HookDataError('memo text must be 1..28 bytes');
    return Buffer.concat([Buffer.from([0]), b]);
  }
  if (memo.type === 'id') {
    if (memo.value < 0n || memo.value > MAX_U64) throw new HookDataError('memo id must be within 0..2^64-1');
    const b = Buffer.alloc(9);
    b.writeBigUInt64BE(memo.value, 1);
    b[0] = 1;
    return b;
  }
  if (memo.value.length !== 32) throw new HookDataError('memo hash must be exactly 32 bytes');
  return Buffer.concat([Buffer.from([2]), memo.value]);
}

function decodeMemo(v: Buffer): Memo | undefined {
  const kind = v[0];
  const payload = v.subarray(1);
  if (kind === 0 && payload.length >= 1 && payload.length <= 28) {
    try {
      return { type: 'text', value: new TextDecoder('utf-8', { fatal: true }).decode(payload) };
    } catch {
      return undefined;
    }
  }
  if (kind === 1 && payload.length === 8) return { type: 'id', value: payload.readBigUInt64BE(0) };
  if (kind === 2 && payload.length === 32) return { type: 'hash', value: new Uint8Array(payload) };
  return undefined;
}

function validTxId(b: Buffer): boolean {
  if (b.length < 1 || b.length > 64) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

function entry(type: number, value: Buffer): Buffer {
  const head = Buffer.alloc(3);
  head[0] = type;
  head.writeUInt16BE(value.length, 1);
  return Buffer.concat([head, value]);
}

function encodeEnvelope(m: HookMetadata): Buffer | undefined {
  const parts: Buffer[] = [];
  if (m.memo !== undefined) parts.push(entry(T_MEMO, encodeMemo(m.memo)));
  if (m.anchorTransactionId !== undefined) {
    const b = Buffer.from(m.anchorTransactionId, 'utf8');
    if (!validTxId(b)) throw new HookDataError('anchorTransactionId must be 1..64 bytes');
    parts.push(entry(T_TXID, b));
  }
  if (m.routeId !== undefined) {
    if (!ROUTE_RE.test(m.routeId)) throw new HookDataError('routeId must match [a-z0-9-]{1,32}');
    parts.push(entry(T_ROUTE, Buffer.from(m.routeId, 'ascii')));
  }
  if (m.opaque !== undefined) {
    if (m.opaque.length < 1 || m.opaque.length > 256) throw new HookDataError('opaque must be 1..256 bytes');
    parts.push(entry(T_OPAQUE, Buffer.from(m.opaque)));
  }
  if (parts.length === 0) return undefined;
  const env = Buffer.concat([MAGIC, Buffer.from([ENVELOPE_VERSION]), ...parts]);
  if (env.length > MAX_ENVELOPE) throw new HookDataError('metadata envelope exceeds 1024 bytes');
  return env;
}

/** Builds CCTP hookData: Circle forwarder segment and/or AnchorCCTP metadata envelope. Throws HookDataError on invalid input. */
export function encodeHookData(input: { forwardRecipient?: string; metadata?: HookMetadata }): `0x${string}` {
  const chunks: Buffer[] = [];
  if (input.forwardRecipient !== undefined) {
    if (!isStrKey(input.forwardRecipient)) throw new HookDataError('forwardRecipient is not a valid G/C/M StrKey');
    const r = Buffer.from(input.forwardRecipient, 'utf8');
    const seg = Buffer.alloc(32);
    seg.writeUInt32BE(0, 24);
    seg.writeUInt32BE(r.length, 28);
    chunks.push(seg, r);
  }
  const env = input.metadata ? encodeEnvelope(input.metadata) : undefined;
  if (env) chunks.push(env);
  if (chunks.length === 0) throw new HookDataError('provide a forwardRecipient or at least one metadata field');
  return `0x${Buffer.concat(chunks).toString('hex')}`;
}

function parseEnvelope(rem: Buffer): Pick<DecodedHookData, 'metadata' | 'unknownEntries'> {
  const none = { metadata: undefined, unknownEntries: [] };
  if (rem.length > MAX_ENVELOPE || rem.length < 5) return none;
  if (!rem.subarray(0, 4).equals(MAGIC) || rem[4] !== ENVELOPE_VERSION) return none;
  const metadata: HookMetadata = {};
  const seen = new Set<number>();
  const unknownEntries: { type: number; bytes: Uint8Array }[] = [];
  let o = 5;
  while (o < rem.length) {
    if (o + 3 > rem.length) return none;
    const type = rem.readUInt8(o);
    const len = rem.readUInt16BE(o + 1);
    o += 3;
    if (o + len > rem.length) return none;
    const v = rem.subarray(o, o + len);
    o += len;
    if (type >= T_MEMO && type <= T_OPAQUE) {
      if (seen.has(type)) return none;
      seen.add(type);
      if (type === T_MEMO) {
        const memo = decodeMemo(v);
        if (!memo) return none;
        metadata.memo = memo;
      } else if (type === T_TXID) {
        if (!validTxId(v)) return none;
        metadata.anchorTransactionId = v.toString('utf8');
      } else if (type === T_ROUTE) {
        const s = v.toString('latin1');
        if (!ROUTE_RE.test(s)) return none;
        metadata.routeId = s;
      } else {
        if (len < 1 || len > 256) return none;
        metadata.opaque = new Uint8Array(v);
      }
    } else {
      unknownEntries.push({ type, bytes: new Uint8Array(v) });
    }
  }
  return { metadata, unknownEntries };
}

/** Parses CCTP hookData. Never throws on foreign or malformed envelopes: metadata is undefined instead. */
export function decodeHookData(hex: string): DecodedHookData {
  const body = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (body.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(body)) {
    throw new HookDataError('hookData must be an even-length hex string');
  }
  const bytes = Buffer.from(body, 'hex');
  const raw = `0x${body.toLowerCase()}` as const;

  let forwardRecipient: string | undefined;
  let rem: Buffer = bytes;
  // Mirrors Circle's validate_hook_data (stellar-cctp cctp-forwarder message.rs): bytes 0..23 are not checked on-chain.
  if (bytes.length >= 32 && bytes.readUInt32BE(24) === 0) {
    const len = bytes.readUInt32BE(28);
    if (32 + len <= bytes.length) {
      const s = bytes.subarray(32, 32 + len).toString('utf8');
      if (isStrKey(s)) {
        forwardRecipient = s;
        rem = bytes.subarray(32 + len);
      }
    }
  }
  const parsed = rem.length === 0 ? { metadata: undefined, unknownEntries: [] } : parseEnvelope(rem);
  const out: DecodedHookData = { unknownEntries: parsed.unknownEntries, raw };
  if (forwardRecipient !== undefined) out.forwardRecipient = forwardRecipient;
  if (parsed.metadata !== undefined) out.metadata = parsed.metadata;
  return out;
}
