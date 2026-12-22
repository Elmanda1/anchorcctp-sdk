import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, type CliIo } from '../src/cli.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { startReceiver, type Receiver } from './support/receiver.js';

const TOKEN = 'k'.repeat(40);

function makeIo(env: Record<string, string | undefined>, over: Partial<CliIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = { env, stdout: (s) => out.push(s), stderr: (s) => err.push(s), fetch, waitForShutdown: () => Promise.resolve(), ...over };
  return { io, out, err, json: () => JSON.parse(out.join('').trim().split('\n').pop() ?? '') as Record<string, unknown> };
}

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  if (!cond()) throw new Error('timed out');
}

describe('anchor-cctp-relay usage', () => {
  it('prints usage on stderr and exits 2 with no arguments or an unknown command', async () => {
    for (const argv of [[], ['bogus'], ['deliveries', '--status', 'nope']]) {
      const t = makeIo({});
      expect(await main(argv, t.io)).toBe(2);
      expect(t.err.join('')).toContain('Usage');
      expect(t.json()).toMatchObject({ error: { code: 'usage' } });
    }
  });

  it('--help prints usage on stderr, nothing on stdout, exit 0', async () => {
    const t = makeIo({});
    expect(await main(['--help'], t.io)).toBe(0);
    expect(t.err.join('')).toContain('anchor-cctp-relay start --config');
    expect(t.out).toEqual([]);
  });

  it('redeliver requires an id', async () => {
    const t = makeIo({ RELAY_API_TOKEN: TOKEN });
    expect(await main(['redeliver'], t.io)).toBe(2);
  });
});

describe('anchor-cctp-relay start + clients', () => {
  let receiver: Receiver;
  let dir: string;
  let shutdown: () => void;
  let stopped: Promise<void>;
  let cfgPath: string;
  let port = 0;
  const env = { WH_SECRET: SECRET, RELAY_API_TOKEN: TOKEN };

  beforeEach(async () => {
    receiver = await startReceiver();
    port = 20000 + Math.floor(Math.random() * 20000);
    dir = mkdtempSync(join(tmpdir(), 'relay-cli-'));
    cfgPath = join(dir, 'relay.json');
    writeFileSync(
      cfgPath,
      JSON.stringify({
        allowedHosts: [],
        allowInsecureLocalhost: true,
        routes: [{ id: 'main', url: `${receiver.url}/hook`, secretEnv: 'WH_SECRET' }],
        server: { port, tokenEnv: 'RELAY_API_TOKEN' },
        log: { path: join(dir, 'log', 'deliveries.jsonl') },
      }),
    );
    stopped = new Promise((r) => {
      shutdown = r;
    });
  });
  afterEach(async () => {
    shutdown();
    await receiver.close();
  });

  it('serves the API, accepts clients, and exits 0 on shutdown', async () => {
    const s = makeIo(env, { waitForShutdown: () => stopped });
    const running = main(['start', '--config', cfgPath], s.io);
    await until(() => s.out.length > 0);
    const { listening } = s.json() as { listening: string };
    expect(listening).toBe(`http://127.0.0.1:${String(port)}`);
    expect(s.err.join('')).toContain(listening);

    expect((await fetch(`${listening}/health`)).status).toBe(200);
    const ingest = await fetch(`${listening}/ingest`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(sampleTransfer()) });
    expect(ingest.status).toBe(202);
    expect(receiver.requests).toHaveLength(1);
    expect(receiver.requests[0]?.headers['webhook-signature']).toBeDefined();

    const d = makeIo(env);
    expect(await main(['deliveries', '--url', listening], d.io)).toBe(0);
    expect((d.json() as { deliveries: { status: string }[] }).deliveries[0]?.status).toBe('delivered');
    const none = makeIo(env);
    expect(await main(['deliveries', '--status', 'dead', '--url', listening], none.io)).toBe(0);
    expect(none.json()).toEqual({ deliveries: [] });

    const r = makeIo(env);
    expect(await main(['redeliver', 'missing', '--url', listening], r.io)).toBe(1);
    expect(r.json()).toMatchObject({ error: { code: 'http_404' } });

    const bad = makeIo({ RELAY_API_TOKEN: 'z'.repeat(40) });
    expect(await main(['deliveries', '--url', listening], bad.io)).toBe(1);
    expect(bad.json()).toMatchObject({ error: { code: 'unauthorized' } });
    expect(JSON.stringify(bad.json()) + bad.err.join('')).not.toContain('z'.repeat(40));

    shutdown();
    expect(await running).toBe(0);
    await expect(fetch(`${listening}/health`)).rejects.toBeDefined();
  });

  it('names the config file and the --config flag when it is missing or not given', async () => {
    const missing = makeIo(env);
    expect(await main(['start', '--config', join(dir, 'nope.json')], missing.io)).toBe(1);
    expect(missing.json()).toMatchObject({ error: { code: 'config_not_found' } });
    expect(JSON.stringify(missing.json())).toContain('nope.json');
    const none = makeIo(env);
    expect(await main(['start'], none.io)).toBe(2);
    expect(none.err.join('')).toContain('--config');
  });

  it('reports invalid JSON and invalid config actionably', async () => {
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{nope');
    const a = makeIo(env);
    expect(await main(['start', '--config', bad], a.io)).toBe(1);
    expect(a.json()).toMatchObject({ error: { code: 'config_invalid' } });
    writeFileSync(bad, JSON.stringify({ routes: [] }));
    const b = makeIo(env);
    expect(await main(['start', '--config', bad], b.io)).toBe(1);
    expect(b.json()).toMatchObject({ error: { code: 'config_invalid' } });
    expect(JSON.stringify(b.json())).toContain('allowedHosts');
  });
});

describe('anchor-cctp-relay client errors', () => {
  it('tells the operator to export RELAY_API_TOKEN when it is missing', async () => {
    const t = makeIo({});
    expect(await main(['deliveries'], t.io)).toBe(1);
    expect(t.json()).toMatchObject({ error: { code: 'token_missing' } });
    expect(t.err.join('')).toContain('export RELAY_API_TOKEN=');
  });

  it('asks whether the relay is running when the connection is refused', async () => {
    const probe = createServer();
    await new Promise<void>((r) => {
      probe.listen(0, '127.0.0.1', r);
    });
    const free = (probe.address() as AddressInfo).port;
    await new Promise<void>((r) => {
      probe.close(() => {
        r();
      });
    });
    const url = `http://127.0.0.1:${String(free)}`;
    const t = makeIo({ RELAY_API_TOKEN: TOKEN });
    expect(await main(['deliveries', '--url', url], t.io)).toBe(1);
    expect(t.json()).toMatchObject({ error: { code: 'connection_refused' } });
    expect(t.err.join('')).toContain('is `anchor-cctp-relay start` running at ' + url + '?');
  });
});

describe('anchor-cctp-relay failure modes', () => {
  const env = { RELAY_API_TOKEN: TOKEN };
  const respond = (status: number, body: unknown) => (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;

  it('treats an unknown flag as a usage error', async () => {
    const t = makeIo(env);
    expect(await main(['deliveries', '--bogus'], t.io)).toBe(2);
    expect(t.json()).toMatchObject({ error: { code: 'usage' } });
  });

  it('explains a 409 and a generic server error', async () => {
    const a = makeIo(env, { fetch: respond(409, { error: 'not_dead' }) });
    expect(await main(['redeliver', 'abc'], a.io)).toBe(1);
    expect(a.json()).toMatchObject({ error: { code: 'http_409' } });
    expect(a.err.join('')).toContain('only dead deliveries');
    const b = makeIo(env, { fetch: respond(500, 'plain') });
    expect(await main(['deliveries'], b.io)).toBe(1);
    expect(b.json()).toMatchObject({ error: { code: 'http_500' } });
  });

  it('reports any other transport failure', async () => {
    const t = makeIo(env, { fetch: (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch });
    expect(await main(['deliveries'], t.io)).toBe(1);
    expect(t.json()).toMatchObject({ error: { code: 'request_failed' } });
  });

  it('reports a port that is already in use', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-cli-'));
    const blocker = createServer();
    await new Promise<void>((r) => {
      blocker.listen(0, '127.0.0.1', r);
    });
    const port = (blocker.address() as AddressInfo).port;
    const cfg = join(dir, 'relay.json');
    writeFileSync(cfg, JSON.stringify({ allowedHosts: ['h.example'], routes: [], server: { port, tokenEnv: 'RELAY_API_TOKEN' }, log: { path: join(dir, 'l.jsonl') } }));
    const t = makeIo(env);
    expect(await main(['start', '--config', cfg], t.io)).toBe(1);
    expect(t.json()).toMatchObject({ error: { code: 'listen_failed' } });
    await new Promise<void>((r) => {
      blocker.close(() => {
        r();
      });
    });
  });

  it('logs relay warnings as JSON lines on stderr', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-cli-'));
    const cfg = join(dir, 'relay.json');
    const port = 40000 + Math.floor(Math.random() * 10000);
    writeFileSync(cfg, JSON.stringify({ allowedHosts: [], allowInsecureLocalhost: true, routes: [{ id: 'main', url: 'http://127.0.0.1:9/h', secretEnv: 'WH_SECRET' }], server: { port, tokenEnv: 'RELAY_API_TOKEN' }, log: { path: join(dir, 'l.jsonl') } }));
    let stop: () => void = () => undefined;
    const stopped = new Promise<void>((r) => {
      stop = r;
    });
    const t = makeIo({ ...env, WH_SECRET: SECRET }, { waitForShutdown: () => stopped, fetch: (() => Promise.resolve(new Response('no', { status: 400 }))) as unknown as typeof fetch });
    const running = main(['start', '--config', cfg], t.io);
    await until(() => t.out.length > 0);
    await fetch(`http://127.0.0.1:${String(port)}/ingest`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(sampleTransfer()) });
    expect(t.err.join('')).toContain('"level":"warn"');
    stop();
    await running;
  });
});

describe('built binary', () => {
  const bin = join(__dirname, '..', 'dist', 'bin.js');
  (existsSync(bin) ? it : it.skip)('runs --help from dist/bin.js', () => {
    const r = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('Usage');
    expect(r.stdout).toBe('');
  });
});
