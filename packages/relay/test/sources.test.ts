import { createEventEmitter, decodeHookData, type ReceiveResult, type SendResult } from '@anchor-cctp/core-sdk';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliveryIdFor } from '../src/delivery-id.js';
import { InMemoryDeliveryLog } from '../src/log/memory.js';
import { createRelay } from '../src/relay.js';
import type { SettledTransfer } from '../src/types.js';
import { ingestReceiveResult, ingestSendResult, watchCore } from '../src/sources/core.js';
import { createForwarderSource, parseForwarderEvents, type ResolvedTransfer } from '../src/sources/forwarder.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { startReceiver, type Receiver } from './support/receiver.js';

const fx = (name: string): { result: { events: RpcEvent[]; cursor: string; latestLedger: number } } =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'soroban', name), 'utf8')) as { result: { events: RpcEvent[]; cursor: string; latestLedger: number } };
interface RpcEvent {
  id: string;
  txHash: string;
  ledgerClosedAt: string;
  contractId: string;
  topic: string[];
  value: string;
}
const page1 = fx('getEvents.page1.json').result;
const page2 = fx('getEvents.page2.json').result;
const emptyResponse = fx('getEvents.empty.json').result;
const recorded = [...page1.events, ...page2.events];
const CONTRACT = recorded[0]?.contractId ?? '';

/** A real local HTTP JSON-RPC server that serves slices of the recorded getEvents events by cursor. */
async function startRpc(): Promise<{ url: string; bodies: Record<string, unknown>[]; close(): Promise<void> }> {
  const bodies: Record<string, unknown>[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { method: string; params?: { pagination?: { cursor?: string; limit?: number } } };
      bodies.push(body);
      res.setHeader('content-type', 'application/json');
      if (body.method === 'getLatestLedger') {
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { sequence: page2.latestLedger } }));
        return;
      }
      const cursor = body.params?.pagination?.cursor;
      const limit = body.params?.pagination?.limit ?? 100;
      const from = cursor === undefined ? 0 : recorded.findIndex((e) => e.id === cursor) + 1;
      const events = recorded.slice(from, from + limit);
      const last = events[events.length - 1];
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ...emptyResponse, events, cursor: last?.id ?? emptyResponse.cursor } }));
    });
  });
  await new Promise<void>((r) => {
    server.listen(0, '127.0.0.1', r);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    bodies,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

const burn = (n: number): string => '0x' + String(n).padStart(64, '0');
const resolveByIndex =
  (indexOf: (id: string) => number) =>
  (e: { id: string }): Promise<ResolvedTransfer> =>
    Promise.resolve({ transferId: burn(indexOf(e.id)), sourceTxHash: burn(indexOf(e.id)), sourceDomain: 0 });

describe('parseForwarderEvents', () => {
  it('decodes a recorded mint_and_forward event', () => {
    const [first] = parseForwarderEvents(page1.events);
    expect(first).toEqual({
      id: page1.events[0]?.id,
      txHash: page1.events[0]?.txHash,
      ledgerClosedAt: page1.events[0]?.ledgerClosedAt,
      amount: 10000000n,
      forwardRecipient: 'GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD',
      token: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
    });
    expect(parseForwarderEvents(page1.events)).toHaveLength(3);
  });

  it('skips an event with another topic or an undecodable value', () => {
    const [e] = page1.events;
    if (!e) throw new Error('fixture empty');
    expect(parseForwarderEvents([{ ...e, topic: [] }, { ...e, value: 'not-xdr' }, { ...e, topic: [e.value] }])).toEqual([]);
  });
});

describe('forwarder source', () => {
  let rpc: Awaited<ReturnType<typeof startRpc>>;
  let receiver: Receiver;
  let dir: string;
  beforeEach(async () => {
    rpc = await startRpc();
    receiver = await startReceiver();
    dir = mkdtempSync(join(tmpdir(), 'relay-cursor-'));
  });
  afterEach(async () => {
    await rpc.close();
    await receiver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const indexOf = (id: string): number => recorded.findIndex((e) => e.id === id);
  const relayFor = () => createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });

  it('turns every recorded event into a SettledTransfer delivery', async () => {
    const relay = relayFor();
    const source = createForwarderSource({ rpcUrl: rpc.url, contractId: CONTRACT, cursorFile: join(dir, 'cursor.json'), relay, resolveTransfer: resolveByIndex(indexOf), limit: 3 });
    expect(await source.pollOnce()).toBe(4);
    expect(receiver.requests).toHaveLength(4);
    const body = JSON.parse(receiver.requests[0]?.body ?? '{}') as { data: unknown };
    expect(body.data).toEqual({
      transferId: burn(0),
      direction: 'inbound',
      sourceDomain: 0,
      destinationDomain: 27,
      sourceTxHash: burn(0),
      settlementTxHash: recorded[0]?.txHash,
      amount: '10000000',
      recipient: 'GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD',
      hook: { raw: '0x' },
      settledAt: recorded[0]?.ledgerClosedAt,
    });
  });

  it('starts at the configured ledger, filters on the forwarder contract, then resumes from the cursor after a restart', async () => {
    const cursorFile = join(dir, 'cursor.json');
    let calls = 0;
    const failing = (e: { id: string }): Promise<ResolvedTransfer> => {
      calls += 1;
      if (calls === 3) return Promise.reject(new Error('iris lookup failed'));
      return resolveByIndex(indexOf)(e);
    };
    const a = createForwarderSource({ rpcUrl: rpc.url, contractId: CONTRACT, cursorFile, relay: relayFor(), resolveTransfer: failing, startLedger: 6345621, limit: 10 });
    expect(await a.pollOnce()).toBe(2);
    const first = rpc.bodies[0] as { params: { startLedger?: number; filters: unknown; pagination: { cursor?: string } } };
    expect(first.params.startLedger).toBe(6345621);
    expect(first.params.pagination.cursor).toBeUndefined();
    expect(first.params.filters).toEqual([{ type: 'contract', contractIds: [CONTRACT] }]);
    expect(JSON.parse(readFileSync(cursorFile, 'utf8'))).toEqual({ cursor: recorded[1]?.id });
    expect(readdirSync(dir)).toEqual(['cursor.json']);

    // "Restart": a new source and relay over the same cursor file picks up after event 2.
    rpc.bodies.length = 0;
    const b = createForwarderSource({ rpcUrl: rpc.url, contractId: CONTRACT, cursorFile, relay: relayFor(), resolveTransfer: resolveByIndex(indexOf), startLedger: 6345621, limit: 10 });
    expect(await b.pollOnce()).toBe(2);
    const resumed = rpc.bodies[0] as { params: { startLedger?: number; pagination: { cursor?: string } } };
    expect(resumed.params.pagination.cursor).toBe(recorded[1]?.id);
    expect(resumed.params.startLedger).toBeUndefined();
    expect(receiver.requests).toHaveLength(4);
    expect(JSON.parse(readFileSync(cursorFile, 'utf8'))).toEqual({ cursor: recorded[3]?.id });
  });

  it('starts at the latest ledger when there is neither a cursor nor a startLedger', async () => {
    const source = createForwarderSource({ rpcUrl: rpc.url, contractId: CONTRACT, cursorFile: join(dir, 'c.json'), relay: relayFor(), resolveTransfer: resolveByIndex(indexOf) });
    await source.pollOnce();
    expect(rpc.bodies[0]).toMatchObject({ method: 'getLatestLedger' });
    expect(rpc.bodies[1]).toMatchObject({ method: 'getEvents', params: { startLedger: page2.latestLedger } });
  });

  it('skips events it cannot resolve without blocking the cursor, and never throws on an RPC error', async () => {
    const warn = jest.fn();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
    const source = createForwarderSource({
      rpcUrl: rpc.url,
      contractId: CONTRACT,
      cursorFile: join(dir, 'c.json'),
      relay,
      resolveTransfer: () => Promise.resolve(undefined),
      startLedger: 1,
      logger: { debug: jest.fn(), info: jest.fn(), warn, error: jest.fn() },
    });
    expect(await source.pollOnce()).toBe(0);
    expect(receiver.requests).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'c.json'), 'utf8'))).toEqual({ cursor: recorded[3]?.id });
    expect(warn).toHaveBeenCalled();

    await rpc.close();
    expect(await source.pollOnce()).toBe(0);
    rpc = await startRpc();
  });

  it('warns and relays nothing on a malformed RPC response', async () => {
    const cursorFile = join(dir, 'c.json');
    const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const bad = createForwarderSource({
      rpcUrl: 'http://127.0.0.1:1',
      contractId: CONTRACT,
      cursorFile,
      relay: relayFor(),
      resolveTransfer: resolveByIndex(indexOf),
      startLedger: 1,
      logger,
      fetch: () => Promise.resolve(new Response('{"result":{"events":"nope"}}')),
    });
    expect(await bad.pollOnce()).toBe(0);
    expect(existsSync(cursorFile)).toBe(false);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('falls back to startLedger and warns when the cursor file is corrupt', async () => {
    const cursorFile = join(dir, 'c.json');
    writeFileSync(cursorFile, '{not json');
    const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const source = createForwarderSource({ rpcUrl: rpc.url, contractId: CONTRACT, cursorFile, relay: relayFor(), resolveTransfer: resolveByIndex(indexOf), startLedger: 5, logger });
    expect(await source.pollOnce()).toBe(4);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('corrupt'), expect.anything());
    expect(rpc.bodies[0]).toMatchObject({ params: { startLedger: 5 } });
  });

  it('skips an event whose resolved transfer fails validation', async () => {
    const warn = jest.fn();
    const source = createForwarderSource({
      rpcUrl: rpc.url,
      contractId: CONTRACT,
      cursorFile: join(dir, 'c.json'),
      relay: relayFor(),
      resolveTransfer: () => Promise.resolve({ transferId: '', sourceTxHash: 'x', sourceDomain: 0 }),
      startLedger: 1,
      logger: { debug: jest.fn(), info: jest.fn(), warn, error: jest.fn() },
    });
    expect(await source.pollOnce()).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('not a valid transfer'), expect.anything());
  });

  it('keeps the cursor before an event whose ingest failed to write', async () => {
    const cursorFile = join(dir, 'c.json');
    let saves = 0;
    const log = new (class extends InMemoryDeliveryLog {
      override saveTransfer(id: string, transfer: SettledTransfer): void {
        saves += 1;
        if (saves === 2) throw new Error('disk full');
        super.saveTransfer(id, transfer);
      }
    })();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }], log });
    const source = createForwarderSource({ rpcUrl: rpc.url, contractId: CONTRACT, cursorFile, relay, resolveTransfer: resolveByIndex(indexOf), startLedger: 1 });

    expect(await source.pollOnce()).toBe(1);
    expect(JSON.parse(readFileSync(cursorFile, 'utf8'))).toEqual({ cursor: recorded[0]?.id });

    expect(await source.pollOnce()).toBe(3);
    expect(receiver.requests).toHaveLength(4);
  });

  it('start() twice does not schedule twice, and stop() cancels', () => {
    const cancel = jest.fn();
    const scheduled: (() => void)[] = [];
    const source = createForwarderSource({
      rpcUrl: rpc.url,
      contractId: CONTRACT,
      cursorFile: join(dir, 'c.json'),
      relay: relayFor(),
      resolveTransfer: resolveByIndex(indexOf),
      scheduler: { setTimeout: (fn) => (scheduled.push(fn), cancel) },
    });
    source.start();
    source.start();
    expect(scheduled).toHaveLength(1);
    source.stop();
    expect(cancel).toHaveBeenCalled();
  });

  it('start() polls on an interval until stop()', async () => {
    const scheduled: (() => void)[] = [];
    const source = createForwarderSource({
      rpcUrl: rpc.url,
      contractId: CONTRACT,
      cursorFile: join(dir, 'c.json'),
      relay: relayFor(),
      resolveTransfer: resolveByIndex(indexOf),
      startLedger: 1,
      scheduler: { setTimeout: (fn) => (scheduled.push(fn), () => undefined) },
      pollIntervalMs: 1000,
    });
    source.start();
    expect(scheduled).toHaveLength(1);
    scheduled[0]?.();
    await new Promise((r) => setTimeout(r, 200));
    expect(receiver.requests.length).toBeGreaterThan(0);
    expect(scheduled.length).toBeGreaterThanOrEqual(2);
    source.stop();
  });
});

const receiveResult = (over: Partial<ReceiveResult> = {}): ReceiveResult => ({
  amount: 25000000n,
  dust: 0n,
  txHash: 'cd'.repeat(32),
  settled: true,
  hook: decodeHookData('0x'),
  finality: { requested: 2000, executed: 2000, mode: 'standard' },
  fee: { max: 0n, executed: 0n },
  ...over,
});

describe('core source', () => {
  let receiver: Receiver;
  afterEach(async () => {
    await receiver.close();
  });
  const GA = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';

  it('ingests a settled receive() result as an inbound transfer', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
    await ingestReceiveResult(relay, { sourceDomain: 0, burnTxHash: burn(7), recipient: GA, result: receiveResult(), settledAt: new Date('2026-12-21T10:00:00Z') });
    expect(JSON.parse(receiver.requests[0]?.body ?? '{}')).toMatchObject({ data: { transferId: burn(7), direction: 'inbound', amount: '25000000' } });
  });

  it('ingests a minted send() result as an outbound transfer and refuses an unminted one', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
    const minted: SendResult = { idempotencyKey: 'k', status: 'minted', burnTxHash: 'ab'.repeat(32), cctpAmount: 1000000n, dustStroops: 0n, maxFee: 0n, mintTxHash: '0x' + 'ee'.repeat(32), destinationDomain: 0 };
    await ingestSendResult(relay, { result: minted, recipient: '0x' + '11'.repeat(20), settledAt: new Date('2026-12-21T10:00:00Z') });
    expect(JSON.parse(receiver.requests[0]?.body ?? '{}')).toMatchObject({ data: { direction: 'outbound', settlementTxHash: '0x' + 'ee'.repeat(32) } });
    await expect(ingestSendResult(relay, { result: { ...minted, status: 'attested' }, recipient: 'x', settledAt: new Date() })).rejects.toThrow('not minted');
  });

  const logger = (warn: jest.Mock) => ({ debug: jest.fn(), info: jest.fn(), warn, error: jest.fn() });
  const settled = (n: number, extra: Record<string, unknown> = {}) => ({ amount: 5000000n, dust: 0n, txHash: n.toString(16).padStart(2, '0').repeat(32), sourceDomain: 0, destinationAddress: GA, burnTxHash: burn(n), ...extra });
  const bodies = () => receiver.requests.map((r) => JSON.parse(r.body) as { data: { transferId: string; settlementTxHash: string; hook?: { metadata?: { anchorTransactionId?: string } } } });

  it('ingests onSettled events from a core emitter using the burn hash they carry', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
    const emitter = createEventEmitter();
    const stop = watchCore(emitter, relay);
    emitter.emit('onSettled', settled(9, { txHash: 'aa'.repeat(32), timestamp: '2026-12-21T10:00:00.000Z' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(receiver.requests).toHaveLength(1);
    expect(JSON.parse(receiver.requests[0]?.body ?? '{}')).toMatchObject({ data: { transferId: burn(9), sourceDomain: 0, recipient: GA, settlementTxHash: 'aa'.repeat(32) } });
    stop();
    emitter.emit('onSettled', settled(10));
    await new Promise((r) => setTimeout(r, 50));
    expect(receiver.requests).toHaveLength(1);
  });

  it('relays concurrent settlements on one domain to their own burns', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
    const emitter = createEventEmitter();
    watchCore(emitter, relay);
    emitter.emit('onReceiving', { burnTxHash: burn(1), status: 'attesting', sourceDomain: 0 });
    emitter.emit('onReceiving', { burnTxHash: burn(2), status: 'attesting', sourceDomain: 0 });
    emitter.emit('onSettled', settled(2));
    emitter.emit('onSettled', settled(1));
    await new Promise((r) => setTimeout(r, 100));
    const byTransfer = new Map(bodies().map((b) => [b.data.transferId, b.data.settlementTxHash]));
    expect(byTransfer.size).toBe(2);
    expect(byTransfer.get(burn(1))).toBe(settled(1).txHash);
    expect(byTransfer.get(burn(2))).toBe(settled(2).txHash);
  });

  it('drops an onSettled without a burnTxHash and warns without the payload', async () => {
    receiver = await startReceiver();
    const warn = jest.fn();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
    const emitter = createEventEmitter();
    watchCore(emitter, relay, { logger: logger(warn) });
    emitter.emit('onSettled', settled(3, { burnTxHash: undefined }));
    emitter.emit('onSettled', settled(4, { sourceDomain: undefined }));
    emitter.emit('onSettled', settled(5, { destinationAddress: undefined }));
    await new Promise((r) => setTimeout(r, 50));
    expect(receiver.requests).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls[0]?.[1]).toEqual({ txHash: settled(3).txHash });
  });

  it('passes the hook of the settlement, including an anchorTransactionId, to the transfer', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
    const emitter = createEventEmitter();
    watchCore(emitter, relay);
    const hook = { raw: '0x' as const, metadata: { anchorTransactionId: 'ap-tx-1' }, unknownEntries: [] };
    emitter.emit('onSettled', settled(6, { hook }));
    emitter.emit('onSettled', settled(7));
    await new Promise((r) => setTimeout(r, 100));
    const byTransfer = new Map(bodies().map((b) => [b.data.transferId, b.data]));
    expect(byTransfer.get(burn(6))?.hook?.metadata?.anchorTransactionId).toBe('ap-tx-1');
    expect(byTransfer.get(burn(7))?.hook?.metadata?.anchorTransactionId).toBeUndefined();
  });

  it('logs and drops an invalid event instead of throwing', async () => {
    receiver = await startReceiver();
    const warn = jest.fn();
    const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
    const emitter = createEventEmitter();
    watchCore(emitter, relay, { logger: logger(warn) });
    emitter.emit('onSettled', settled(1, { amount: 0n }));
    await new Promise((r) => setTimeout(r, 50));
    expect(receiver.requests).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
  });
});

describe('dedupe across sources', () => {
  it('deduplicates a transfer seen by two sources', async () => {
    const receiver = await startReceiver();
    const rpc = await startRpc();
    const dir = mkdtempSync(join(tmpdir(), 'relay-dedupe-'));
    try {
      const relay = createRelay({ routes: [{ id: 'main', url: receiver.url, secret: SECRET }] });
      const first = recorded[0];
      if (!first) throw new Error('fixture empty');
      const sharedBurn = burn(42);
      // Source 1: core receive() result for burn 42.
      await ingestReceiveResult(relay, { sourceDomain: 0, burnTxHash: sharedBurn, recipient: sampleTransfer().recipient, result: receiveResult({ txHash: first.txHash }), settledAt: new Date(first.ledgerClosedAt) });
      // Source 2: the forwarder event for the same mint, resolved to the same burn.
      const source = createForwarderSource({
        rpcUrl: rpc.url,
        contractId: CONTRACT,
        cursorFile: join(dir, 'c.json'),
        relay,
        startLedger: 1,
        limit: 1,
        resolveTransfer: (e) => Promise.resolve(e.id === first.id ? { transferId: sharedBurn, sourceTxHash: sharedBurn, sourceDomain: 0 } : undefined),
      });
      await source.pollOnce();
      expect(receiver.requests).toHaveLength(1);
      expect(relay.deliveries.list()).toHaveLength(1);
      expect(relay.deliveries.list()[0]?.id).toBe(deliveryIdFor(sharedBurn, 'main'));
    } finally {
      await rpc.close();
      await receiver.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
