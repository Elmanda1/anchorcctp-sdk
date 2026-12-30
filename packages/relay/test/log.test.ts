import { appendFileSync, closeSync, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliveryIdFor } from '../src/delivery-id.js';
import { FileDeliveryLog } from '../src/log/file.js';
import { createRelay } from '../src/relay.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { startReceiver, type Receiver } from './support/receiver.js';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'relay-log-'));
  file = join(dir, 'deliveries.jsonl');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const entry = (over: Partial<Parameters<FileDeliveryLog['record']>[0]> = {}) => ({
  id: 'd1',
  transferId: 't1',
  routeId: 'r1',
  status: 'pending' as const,
  attempts: 0,
  at: '2026-12-21T10:00:00.000Z',
  ...over,
});

describe('FileDeliveryLog', () => {
  it('rebuilds state from the file, last line winning per delivery', () => {
    const a = new FileDeliveryLog(file);
    a.record(entry());
    a.record(entry({ status: 'retrying', attempts: 1, statusCode: 503, nextAttemptAt: '2026-12-21T10:01:00.000Z' }));
    a.record(entry({ id: 'd2', status: 'delivered', attempts: 1 }));
    a.record(entry({ status: 'dead', attempts: 8 }));
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(4);

    const b = new FileDeliveryLog(file);
    expect(b.get('d1')).toMatchObject({ status: 'dead', attempts: 8 });
    expect(b.get('d2')?.status).toBe('delivered');
    expect(b.list()).toHaveLength(2);
  });

  it('skips a torn trailing line with a warning and keeps appending cleanly', () => {
    new FileDeliveryLog(file).record(entry({ status: 'delivered', attempts: 1 }));
    appendFileSync(file, '{"deliveryId":"d9","trans');
    const warn = jest.fn();
    const log = new FileDeliveryLog(file, { logger: { info: jest.fn(), warn, error: jest.fn(), debug: jest.fn() } });
    expect(log.list()).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    log.record(entry({ id: 'd3' }));
    expect(new FileDeliveryLog(file).get('d3')).toBeDefined();
  });

  it('closes a line torn after the log was already writing to the file', () => {
    const log = new FileDeliveryLog(file);
    log.record(entry());
    appendFileSync(file, '{"deliveryId":"d9","trans');
    log.record(entry({ id: 'd2' }));
    expect(new FileDeliveryLog(file).get('d2')).toBeDefined();
    expect(readFileSync(file, 'utf8')).not.toContain('\n\n');
  });

  it('closes a torn line that ends in a multi-byte character', () => {
    writeFileSync(file, '{"deliveryId":"caf\u00e9');
    new FileDeliveryLog(file).record(entry({ id: 'd2' }));
    expect(new FileDeliveryLog(file).get('d2')).toBeDefined();
    expect(readFileSync(file, 'utf8')).not.toContain('\n\n');
  });

  it('appends to a log too large to read into one string', () => {
    const log = new FileDeliveryLog(file);
    writeFileSync(file, '');
    truncateSync(file, 600_000_000); // sparse, and longer than the longest string V8 can hold
    log.record(entry());
    const fd = openSync(file, 'r');
    const tail = Buffer.alloc(fstatSync(fd).size - 600_000_000);
    readSync(fd, tail, 0, tail.length, 600_000_000);
    closeSync(fd);
    expect(tail.toString('utf8')).toMatch(/^\n\{"deliveryId":"d1".*\}\n$/);
  });

  (process.platform === 'win32' ? it.skip : it)('creates its files readable by the owner only', () => {
    const log = new FileDeliveryLog(file);
    log.record(entry());
    log.saveTransfer('d1', sampleTransfer());
    log.claimAnchorTransaction('ap-1', 't1');
    for (const f of [file, `${file}.transfers`, `${file}.claims`]) expect(statSync(f).mode & 0o777).toBe(0o600);
  });

  it('skips a corrupt line that is valid JSON of the wrong shape', () => {
    writeFileSync(file, '{"deliveryId":5}\n[]\n');
    expect(new FileDeliveryLog(file).list()).toEqual([]);
  });

  it('keeps the transfer payload for resuming retries', () => {
    const t = sampleTransfer();
    new FileDeliveryLog(file).saveTransfer('d1', t);
    expect(new FileDeliveryLog(file).getTransfer('d1')).toEqual(t);
  });

  it('starts empty when the file does not exist', () => {
    expect(new FileDeliveryLog(join(dir, 'sub', 'new.jsonl')).list()).toEqual([]);
  });
});

describe('relay with a file log', () => {
  let receiver: Receiver;
  afterEach(async () => {
    await receiver.close();
  });
  const route = (url: string) => ({ id: 'anchor-main', url, secret: SECRET });

  it('keeps the deliveryId stable across restart', async () => {
    receiver = await startReceiver();
    const first = createRelay({ routes: [route(receiver.url)], log: new FileDeliveryLog(file) });
    await first.start();
    await first.ingest(sampleTransfer());
    await first.stop();

    const second = createRelay({ routes: [route(receiver.url)], log: new FileDeliveryLog(file) });
    await second.start();
    await second.ingest(sampleTransfer());
    await second.stop();

    const expected = deliveryIdFor(sampleTransfer().transferId, 'anchor-main');
    expect(second.deliveries.list().map((e) => e.id)).toEqual([expected]);
    expect(second.deliveries.get(expected)?.status).toBe('delivered');
    expect(receiver.requests).toHaveLength(1);
    expect(receiver.requests[0]?.headers['webhook-id']).toBe(expected);
  });

  it('resumes a pending retry on start() after a restart', async () => {
    let n = 0;
    receiver = await startReceiver(() => ({ status: ++n === 1 ? 503 : 200 }));
    const first = createRelay({ routes: [route(receiver.url)], log: new FileDeliveryLog(file), scheduler: { setTimeout: () => () => undefined } });
    await first.ingest(sampleTransfer());
    await first.stop();
    expect(first.deliveries.list()[0]?.status).toBe('retrying');

    const timers: (() => void)[] = [];
    const second = createRelay({
      routes: [route(receiver.url)],
      log: new FileDeliveryLog(file),
      scheduler: { setTimeout: (fn) => (timers.push(fn), () => undefined) },
      now: () => Date.now() + 3_600_000,
    });
    await second.start();
    expect(timers).toHaveLength(1);
    timers[0]?.();
    for (let i = 0; i < 200 && second.deliveries.list()[0]?.status !== 'delivered'; i++) await new Promise((r) => setTimeout(r, 5));
    expect(second.deliveries.list()[0]).toMatchObject({ status: 'delivered', attempts: 2 });
    expect(receiver.requests).toHaveLength(2);
    await second.stop();
  });

  it('never writes the secret, a header value or the URL to the log files', async () => {
    receiver = await startReceiver(() => ({ status: 503 }));
    const relay = createRelay({ routes: [route(receiver.url)], log: new FileDeliveryLog(file), scheduler: { setTimeout: () => () => undefined } });
    await relay.ingest(sampleTransfer());
    const req = receiver.requests[0];
    const dump = readFileSync(file, 'utf8') + readFileSync(`${file}.transfers`, 'utf8');
    expect(dump).not.toContain(SECRET);
    expect(dump).not.toContain(receiver.url);
    // webhook-id is the delivery id itself, which the log must hold; every other header value must be absent.
    for (const [name, value] of Object.entries(req?.headers ?? {})) {
      if (name !== 'webhook-id' && typeof value === 'string' && value.length > 12) expect(dump).not.toContain(value);
    }
    expect(dump).not.toContain('webhook-signature');
  });
});
