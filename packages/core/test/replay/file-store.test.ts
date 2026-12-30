import {
  ReplayStore,
  SettlementRecord,
} from '../../src/replay/index.js';
import { FileReplayStore } from '../../src/replay/file-store.js';
import { ReplayStoreError } from '../../src/errors/index.js';
import { settlementRecordReplacer } from '../../src/replay/settlement-json.js';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as ts from 'typescript';

const TMP_DIR = path.join(os.tmpdir(), 'opencode');

describe('Replay Guard & Idempotency Store', () => {
  it('marks and checks processed transactions in memory', async () => {
    const s = new ReplayStore();
    expect(await s.isProcessed('0x1')).toBe(false);
    expect(await s.getRecord('0x1')).toBeNull();

    const record: SettlementRecord = {
      burnTxHash: '0x1',
      txHash: '0xm',
      amount: 10000000n,
      dust: 0n,
      timestamp: new Date().toISOString(),
    };

    await s.markProcessed('0x1', record);
    expect(await s.isProcessed('0x1')).toBe(true);
    const retrieved = await s.getRecord('0x1');
    expect(retrieved).not.toBeNull();
    if (!retrieved) throw new Error('fixture missing');
    expect(retrieved.txHash).toBe('0xm');
    expect(retrieved.amount).toBe(10000000n);
  });

  it('supports custom pluggable store adapter', async () => {
    const customMap = new Map<string, SettlementRecord>();
    const customAdapter = {
      isProcessed: async (h: string) => customMap.has(h),
      markProcessed: async (h: string, r: SettlementRecord) => {
        customMap.set(h, r);
      },
      getRecord: async (h: string) => customMap.get(h) ?? null,
    };

    const s = new ReplayStore(customAdapter);
    expect(await s.isProcessed('0x2')).toBe(false);

    await s.markProcessed('0x2', { burnTxHash: '0x2', txHash: '0xcustom' });
    expect(await s.isProcessed('0x2')).toBe(true);
    expect(customMap.get('0x2')?.txHash).toBe('0xcustom');
  });
});

describe('ReplayStore key normalization (in-memory)', () => {
  it('normalizes case: 0xABC and 0xabc resolve to same key', async () => {
    const s = new ReplayStore();
    const hash = '0x' + 'ab'.repeat(32);
    await s.markProcessed(hash, { burnTxHash: hash, txHash: 'T1' });

    const upper = '0x' + 'AB'.repeat(32);
    expect(await s.isProcessed(upper)).toBe(true);
    const record = await s.getRecord(upper);
    expect(record).not.toBeNull();
    if (!record) throw new Error('fixture missing');
    expect(record.txHash).toBe('T1');
  });

  it('in-memory store works without adapter', async () => {
    const s = new ReplayStore();
    expect(s).toBeDefined();
    await expect(s.isProcessed('NOT NORMALIZED')).resolves.toBe(false);
  });
});

describe('FileReplayStore', () => {
  const storePath = path.join(TMP_DIR, 'replay-test.json');

  beforeEach(() => {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    try { fs.unlinkSync(storePath); } catch { /* ok */ }
    try { fs.unlinkSync(storePath + '.tmp'); } catch { /* ok */ }
  });

  afterEach(() => {
    try { fs.unlinkSync(storePath); } catch { /* ok */ }
    try { fs.unlinkSync(storePath + '.tmp'); } catch { /* ok */ }
    try { fs.rmSync(storePath + '-dir', { recursive: true, force: true }); } catch { /* ok */ }
  });

  it('same adapter across clients rejects replay (restart-simulated)', async () => {
    const adapter = new FileReplayStore(storePath);
    const a = new ReplayStore(adapter);
    const b = new ReplayStore(adapter);
    const h = '0x' + 'dd'.repeat(32);
    await a.markProcessed(h, { burnTxHash: h, txHash: 'T1' });
    await expect(b.isProcessed(h)).resolves.toBe(true);
  });

  it('normalizes case across file reads', async () => {
    const adapter = new FileReplayStore(storePath);
    const s = new ReplayStore(adapter);
    const lower = '0x' + 'aa'.repeat(32);
    const upper = '0x' + 'AA'.repeat(32);
    await s.markProcessed(lower, { burnTxHash: lower, txHash: 'T1' });
    expect(await s.isProcessed(upper)).toBe(true);
    expect(await s.getRecord(upper)).not.toBeNull();
  });

  // Windows ignores POSIX file modes, so this assertion only holds on POSIX hosts.
  const itPosix = process.platform === 'win32' ? it.skip : it;

  itPosix('writes file with restricted permissions', async () => {
    const adapter = new FileReplayStore(storePath);
    const s = new ReplayStore(adapter);
    await s.markProcessed('0x' + 'bb'.repeat(32), { burnTxHash: '0x' + 'bb'.repeat(32), txHash: 'T2' });
    const stat = fs.statSync(storePath);
    const mode = (stat.mode & 0o777).toString(8);
    expect(mode).toBe('600');
  });

  it('fails closed on corrupt JSON instead of forgetting processed hashes', async () => {
    const hash = '0x' + 'ab'.repeat(32);
    const adapter = new FileReplayStore(storePath);
    adapter.markProcessed(hash, { burnTxHash: hash, txHash: 'T1' });
    fs.writeFileSync(storePath, '{"truncated":', 'utf8');

    const fresh = new FileReplayStore(storePath);
    expect(() => fresh.isProcessed(hash)).toThrow(ReplayStoreError);
    expect(() => { fresh.markProcessed(hash, { burnTxHash: hash, txHash: 'T2' }); }).toThrow(ReplayStoreError);
    expect(fs.readFileSync(storePath, 'utf8')).toBe('{"truncated":');

    const wrapped = new ReplayStore(new FileReplayStore(storePath));
    await expect(wrapped.isProcessed(hash)).rejects.toBeInstanceOf(ReplayStoreError);
  });

  it('fails closed when the store file is not a JSON object', () => {
    fs.writeFileSync(storePath, 'null', 'utf8');
    expect(() =>
      new FileReplayStore(storePath).isProcessed('0x' + 'ab'.repeat(32))
    ).toThrow(ReplayStoreError);
  });

  it('fails closed when the store path is not a readable file', () => {
    const dirPath = storePath + '-dir';
    fs.mkdirSync(dirPath, { recursive: true });
    expect(() =>
      new FileReplayStore(dirPath).isProcessed('0x' + 'ab'.repeat(32))
    ).toThrow(ReplayStoreError);
  });

  it('fails closed when the store parent directory is missing', () => {
    const missing = path.join(TMP_DIR, 'missing-parent', 'replay.json');
    expect(() =>
      new FileReplayStore(missing).isProcessed('0x' + 'ab'.repeat(32))
    ).toThrow(ReplayStoreError);
  });

  it('returns null/empty for missing keys', async () => {
    const adapter = new FileReplayStore(storePath);
    const s = new ReplayStore(adapter);
    expect(await s.isProcessed('0x' + 'cc'.repeat(32))).toBe(false);
    expect(await s.getRecord('0x' + 'cc'.repeat(32))).toBeNull();
  });

  it('atomic write survives partial read (file always valid JSON)', async () => {
    const adapter = new FileReplayStore(storePath);
    const s = new ReplayStore(adapter);
    await s.markProcessed('0x' + 'ee'.repeat(32), { burnTxHash: '0x' + 'ee'.repeat(32), txHash: 'T3' });
    await s.markProcessed('0x' + 'ff'.repeat(32), { burnTxHash: '0x' + 'ff'.repeat(32), txHash: 'T4' });
    const raw = fs.readFileSync(storePath, 'utf8');
    expect(() => JSON.parse(raw)).not.toThrow();
  });

  // F1: a confirmed mint's receipt carries bigint amount/dust. A bare JSON.stringify
  // throws on those, so the durable record would never be written and a retry would
  // re-enter receive(). The round-trip must return bigints.
  it('round-trips bigint amount/dust through a real file (no TypeError)', async () => {
    const hash = '0x' + 'ab'.repeat(32);
    const adapter = new FileReplayStore(storePath);
    expect(() => {
      adapter.markProcessed(hash, {
        burnTxHash: hash,
        txHash: 'MINT1',
        amount: 10000000n,
        dust: 0n,
        sourceDomain: 6,
        destinationAddress: 'GDEST',
        timestamp: '2026-09-25T00:00:00.000Z',
        status: 'settled',
      });
    }).not.toThrow();

    // Fresh adapter = fresh read from disk, no shared in-memory state.
    const reread = new FileReplayStore(storePath).getRecord(hash);
    if (!reread) throw new Error('fixture missing');
    expect(reread.amount).toBe(10000000n);
    expect(typeof reread.amount).toBe('bigint');
    expect(reread.dust).toBe(0n);
    expect(typeof reread.dust).toBe('bigint');
    expect(reread.status).toBe('settled');
    expect(reread.sourceDomain).toBe(6);
    expect(reread.txHash).toBe('MINT1');

    // The file stays valid JSON and stores the bigints as "…n" strings.
    const raw = fs.readFileSync(storePath, 'utf8');
    expect(() => JSON.parse(raw)).not.toThrow();
    expect(raw).toContain('"10000000n"');
  });

  it('round-trips a record without amount/dust (submitted, pre-conversion)', async () => {
    const hash = '0x' + 'ac'.repeat(32);
    const adapter = new FileReplayStore(storePath);
    adapter.markProcessed(hash, {
      burnTxHash: hash,
      txHash: 'MINT2',
      status: 'submitted',
      timestamp: '2026-09-25T00:00:00.000Z',
    });
    const reread = new FileReplayStore(storePath).getRecord(hash);
    if (!reread) throw new Error('fixture missing');
    expect(reread.status).toBe('submitted');
    expect(reread.amount).toBeUndefined();
    expect(reread.dust).toBeUndefined();
  });
});

/** Emits the store's sources as CJS so child processes can run them without a prior build. */
function transpileSources(outDir: string): void {
  const src = path.join(__dirname, '../../src');
  for (const name of ['errors/index.ts', 'replay/file-store.ts', 'replay/settlement-json.ts'].concat(
    fs.readdirSync(path.join(src, 'internal')).map((f) => `internal/${f}`)
  )) {
    const out = path.join(outDir, name.replace(/\.ts$/, '.js'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const { outputText } = ts.transpileModule(fs.readFileSync(path.join(src, name), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    fs.writeFileSync(out, outputText);
  }
}

describe('FileReplayStore across processes', () => {
  let dir = '';
  let file = '';

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchorcctp-replay-mp-'));
    file = path.join(dir, 'replay.json');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps every record when two processes write at once', async () => {
    const lib = path.join(dir, 'lib');
    transpileSources(lib);
    const script = path.join(dir, 'writer.js');
    fs.writeFileSync(
      script,
      `const { FileReplayStore } = require('./lib/replay/file-store.js');
       const [file, prefix] = process.argv.slice(2);
       process.once('message', () => {
         const store = new FileReplayStore(file);
         for (let i = 0; i < 100; i++) store.markProcessed(prefix + i, { txHash: 'T' });
         process.disconnect();
       });
       process.send('ready');`
    );
    const writers = ['a', 'b'].map((prefix) =>
      spawn(process.execPath, [script, file, prefix], {
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      })
    );
    const exits = writers.map((w) => new Promise((resolve) => w.once('exit', resolve)));
    // Release both together, so their writes overlap.
    await Promise.all(writers.map((w) => new Promise((resolve) => w.once('message', resolve))));
    writers.forEach((w) => w.send('go'));
    expect(await Promise.all(exits)).toEqual([0, 0]);

    expect(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')) as object)).toHaveLength(200);
  }, 20_000);

  it('still records a settlement when a stale lockfile was left behind', () => {
    const lock = `${file}.lock`;
    fs.writeFileSync(lock, '');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, old, old);

    const started = Date.now();
    new FileReplayStore(file).markProcessed('k', { burnTxHash: 'k', txHash: 'T' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(new FileReplayStore(file).isProcessed('k')).toBe(true);
    expect(fs.existsSync(lock)).toBe(false);
  });
});

describe('replay keys for non-EVM sources', () => {
  const lower = 'abcdefghijkmnopqrstuvwxyz'; // base58-safe letters
  const keyA = `5:${lower}`;
  const keyB = `5:${lower.slice(0, 3)}${lower.slice(3).toUpperCase()}`;

  async function check(mk: () => ReplayStore) {
    const s = mk();
    await s.markProcessed(keyA, { burnTxHash: keyA, txHash: 't1' });
    expect(await s.isProcessed(keyA)).toBe(true);
    expect(await s.isProcessed(keyB)).toBe(false);
    expect((await s.getRecord(keyA))?.burnTxHash).toBe(keyA);
    expect(await s.getRecord(keyB)).toBeNull();
    // Solana-style raw signatures differing only by case are distinct too
    const sigA = '3SX8qWb1m1cG';
    const sigB = '3sx8qwb1m1cg';
    await s.markProcessed(sigA, { burnTxHash: sigA, txHash: 't2' });
    expect(await s.isProcessed(sigB)).toBe(false);
    expect((await s.getRecord(sigA))?.burnTxHash).toBe(sigA);
  }

  it('keeps case-distinct and prefixed keys apart in memory', async () => {
    await check(() => new ReplayStore());
  });

  it('keeps case-distinct and prefixed keys apart on disk', async () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p3k-')), 'r.json');
    await check(() => new ReplayStore(new FileReplayStore(f)));
  });
});


describe('FileReplayStore on-disk consistency', () => {
  const hashA = '0x' + 'a1'.repeat(32);
  const hashB = '0x' + 'b2'.repeat(32);
  const record = (hash: string): SettlementRecord => ({
    burnTxHash: hash,
    txHash: 'MINT',
    amount: 10000000n,
    dust: 0n,
    status: 'settled',
  });
  let dir = '';
  let file = '';

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchorcctp-replay-'));
    file = path.join(dir, 'replay.json');
  });

  afterEach(() => {
    fs.chmodSync(dir, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('sees a record another store instance wrote after this one cached the file', () => {
    const a = new FileReplayStore(file);
    const b = new FileReplayStore(file);
    a.markProcessed('0x01', record('0x01'));
    expect(a.isProcessed(hashB)).toBe(false);

    b.markProcessed(hashB, record(hashB));
    expect(a.isProcessed(hashB)).toBe(true);

    a.markProcessed(hashA, record(hashA));
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(onDisk).sort()).toEqual(['0x01', hashA, hashB]);
  });

  it('reports a file deleted after caching as empty', () => {
    const s = new FileReplayStore(file);
    s.markProcessed(hashA, record(hashA));
    expect(s.isProcessed(hashA)).toBe(true);
    fs.unlinkSync(file);
    expect(s.isProcessed(hashA)).toBe(false);
    expect(s.getRecord(hashA)).toBeNull();
  });

  it('fails closed when the file is corrupted after caching', () => {
    const s = new FileReplayStore(file);
    s.markProcessed(hashA, record(hashA));
    expect(s.isProcessed(hashA)).toBe(true);
    fs.writeFileSync(file, '{"truncated":', 'utf8');
    expect(() => s.isProcessed(hashA)).toThrow(ReplayStoreError);
    expect(() => { s.markProcessed(hashB, record(hashB)); }).toThrow(ReplayStoreError);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"truncated":');
  });

  it('is not affected by mutating a returned or passed-in record', () => {
    const s = new FileReplayStore(file);
    const passed = record(hashA);
    s.markProcessed(hashA, passed);
    passed.txHash = 'CHANGED';
    const first = s.getRecord(hashA);
    if (!first) throw new Error('fixture missing');
    first.txHash = 'CHANGED';
    first.status = 'submitted';
    expect(s.getRecord(hashA)).toEqual(record(hashA));
  });

  it('writes the same bytes as stringifying the whole store, and leaves no tmp file', () => {
    const s = new FileReplayStore(file);
    s.markProcessed('zeta', record('zeta'));
    s.markProcessed('10', record('10'));
    s.markProcessed('2', record('2'));
    s.markProcessed('zeta', { ...record('zeta'), txHash: 'MINT2' });
    const expected: Record<string, SettlementRecord> = {};
    expected.zeta = { ...record('zeta'), txHash: 'MINT2' };
    expected['10'] = record('10');
    expected['2'] = record('2');
    expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(expected, settlementRecordReplacer));
    expect(fs.readdirSync(dir)).toEqual(['replay.json']);
  });

  const itReadOnlyDir = process.platform === 'win32' || process.getuid?.() === 0 ? it.skip : it;

  itReadOnlyDir('keeps earlier records and drops the new one when a write fails', () => {
    const s = new FileReplayStore(file);
    s.markProcessed(hashA, record(hashA));
    fs.chmodSync(dir, 0o500);
    expect(() => { s.markProcessed(hashB, record(hashB)); }).toThrow();
    expect(s.isProcessed(hashA)).toBe(true);
    expect(s.isProcessed(hashB)).toBe(false);
    expect(fs.readdirSync(dir)).toEqual(['replay.json']);
  });
});
