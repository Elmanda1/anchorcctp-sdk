import { encodeHookData, decodeHookData, HookDataError } from '../src/index';
import { buildCctpForwarderHookData } from '../src/evm/hook.js';

const G = 'GCX2EQXSPCHMBSEGYZRVTZWOIDRXWRWYEFRTCNVOZPYXE4QEFPKNUF3V';
const C = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
const M = 'MCX2EQXSPCHMBSEGYZRVTZWOIDRXWRWYEFRTCNVOZPYXE4QEFPKNUAAAAAAAAAAAABFBI';

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const tlv = (type: number, value: Buffer): string =>
  Buffer.concat([Buffer.from([type, value.length >> 8, value.length & 0xff]), value]).toString('hex');
const ENV = '4143545001';
const ROUTE_DEMO = '03000464656d6f';

describe('encodeHookData / decodeHookData', () => {
  it('round-trips anchor metadata through hookData', () => {
    const metadata = {
      memo: { type: 'text' as const, value: 'order-42' },
      anchorTransactionId: 'tx-abc-123',
      routeId: 'eth-to-stellar',
      opaque: new Uint8Array([1, 2, 3, 255]),
    };
    const out = decodeHookData(encodeHookData({ forwardRecipient: G, metadata }));
    expect(out.forwardRecipient).toBe(G);
    expect(out.metadata).toEqual(metadata);
    expect(out.unknownEntries).toEqual([]);

    const idOut = decodeHookData(encodeHookData({ metadata: { memo: { type: 'id', value: 2n ** 64n - 1n } } }));
    expect(idOut.metadata?.memo).toEqual({ type: 'id', value: 2n ** 64n - 1n });
    const hash = new Uint8Array(32).fill(0xab);
    const hashOut = decodeHookData(encodeHookData({ metadata: { memo: { type: 'hash', value: hash } } }));
    expect(hashOut.metadata?.memo).toEqual({ type: 'hash', value: hash });
    expect(hashOut.forwardRecipient).toBeUndefined();
  });

  it('keeps the forwarder segment byte-identical when metadata is appended', () => {
    for (const r of [G, C, M]) {
      const base = buildCctpForwarderHookData(r);
      const out = encodeHookData({ forwardRecipient: r, metadata: { routeId: 'demo' } });
      expect(out.startsWith(base)).toBe(true);
      expect(out).toBe(base + ENV + ROUTE_DEMO);
    }
  });

  it('matches hand-computed literal vectors', () => {
    expect(encodeHookData({ metadata: { routeId: 'demo' } })).toBe('0x414354500103000464656d6f');
    expect(encodeHookData({ metadata: { memo: { type: 'text', value: 'hi' } } })).toBe('0x4143545001010003006869');
  });

  it('writes entries in ascending type order and lowercase hex', () => {
    const out = encodeHookData({ metadata: { routeId: 'demo', anchorTransactionId: 'A' } });
    expect(out).toBe('0x41435450010200014103000464656d6f');
  });

  it('encodes only a forwarder segment when metadata has no fields', () => {
    expect(encodeHookData({ forwardRecipient: G, metadata: {} })).toBe(buildCctpForwarderHookData(G));
  });

  it('rejects out-of-limit and invalid input with HookDataError', () => {
    const bad: Parameters<typeof encodeHookData>[0][] = [
      { metadata: { memo: { type: 'text', value: 'a'.repeat(29) } } },
      { metadata: { memo: { type: 'text', value: '' } } },
      { metadata: { memo: { type: 'id', value: 2n ** 64n } } },
      { metadata: { memo: { type: 'id', value: -1n } } },
      { metadata: { memo: { type: 'hash', value: new Uint8Array(31) } } },
      { metadata: { anchorTransactionId: 'a'.repeat(65) } },
      { metadata: { anchorTransactionId: '' } },
      { metadata: { routeId: 'Demo' } },
      { metadata: { routeId: 'a'.repeat(33) } },
      { metadata: { opaque: new Uint8Array(257) } },
      { metadata: { opaque: new Uint8Array(0) } },
      { forwardRecipient: 'not-a-strkey' },
      {},
      { metadata: {} },
    ];
    for (const input of bad) {
      expect(() => encodeHookData(input)).toThrow(HookDataError);
    }
    expect(() => encodeHookData({ metadata: { routeId: 'Demo' } })).toThrow(/routeId/);
  });

  it('decode never throws on malformed envelopes and returns metadata undefined', () => {
    const fwd = buildCctpForwarderHookData(G).slice(2);
    const route = ROUTE_DEMO;
    const cases: string[] = [
      '4142545001' + route, // bad magic
      '4143545002' + route, // version 2
      ENV + '030004646d', // truncated TLV value
      ENV + '0300', // truncated TLV header
      ENV + route + 'ff', // trailing garbage
      ENV + route + route, // duplicate routeId
      ENV + tlv(0x7f, Buffer.alloc(300)) + tlv(0x7e, Buffer.alloc(300)) + tlv(0x7d, Buffer.alloc(300)) + tlv(0x7c, Buffer.alloc(300)), // >1024
      ENV + tlv(0x04, Buffer.alloc(257)), // known value over limit
      ENV + tlv(0x03, Buffer.from('Demo')), // routeId regex
    ];
    for (const c of cases) {
      const standalone = decodeHookData('0x' + c);
      expect(standalone.metadata).toBeUndefined();
      expect(standalone.unknownEntries).toEqual([]);
      const inbound = decodeHookData(fwd + c);
      expect(inbound.metadata).toBeUndefined();
      expect(inbound.unknownEntries).toEqual([]);
      expect(inbound.forwardRecipient).toBe(G);
    }
  });

  it('preserves unknown TLV types while known metadata still decodes', () => {
    const out = decodeHookData('0x' + ENV + ROUTE_DEMO + '7f0002aabb');
    expect(out.metadata).toEqual({ routeId: 'demo' });
    expect(out.unknownEntries).toHaveLength(1);
    expect(out.unknownEntries[0]?.type).toBe(0x7f);
    expect(hex(out.unknownEntries[0]?.bytes ?? new Uint8Array())).toBe('aabb');
  });

  it('decodes a foreign forwarder-only hookData with metadata undefined', () => {
    const out = decodeHookData(buildCctpForwarderHookData(C));
    expect(out.forwardRecipient).toBe(C);
    expect(out.metadata).toBeUndefined();
    expect(out.unknownEntries).toEqual([]);
  });

  it('accepts input without 0x and normalizes raw to lowercase', () => {
    const out = decodeHookData('414354500103000464656D6F');
    expect(out.raw).toBe('0x414354500103000464656d6f');
    expect(out.metadata).toEqual({ routeId: 'demo' });
  });

  it('throws HookDataError for non-hex or odd-length input', () => {
    expect(() => decodeHookData('0xzz')).toThrow(HookDataError);
    expect(() => decodeHookData('0xabc')).toThrow(HookDataError);
  });

  it("detects the forwarder segment the way Circle's forwarder does", () => {
    const buf = Buffer.from(buildCctpForwarderHookData(G).slice(2), 'hex');
    buf.fill(0xff, 0, 24);
    expect(decodeHookData(`0x${buf.toString('hex')}`).forwardRecipient).toBe(G);
  });

  it('never reads envelope metadata from bytes Circle treats as a forwarder segment', () => {
    const key = Buffer.from(G, 'utf8');
    const buf = Buffer.alloc(32 + key.length); // total 88 bytes
    Buffer.from('ACTP', 'utf8').copy(buf, 0); // 0..3 magic
    buf[4] = 0x01; // 4 envelope version
    buf[5] = 0x7f; // 5 unknown TLV type
    buf.writeUInt16BE(buf.length - 8, 6); // 6..7 TLV length: value covers 8..end
    buf.writeUInt32BE(0, 24); // 24..27 hook version
    buf.writeUInt32BE(key.length, 28); // 28..31 strkey length L
    key.copy(buf, 32); // 32..32+L strkey (tail of the TLV value)
    const out = decodeHookData(`0x${buf.toString('hex')}`);
    expect(out.forwardRecipient).toBe(G);
    expect(out.metadata).toBeUndefined();
  });
});
