import { parseRelayConfig, RelayConfigError } from '../src/config.js';
import { createRelay } from '../src/relay.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { USDC_ISSUER } from './support/anchor-platform.js';
import { startReceiver } from './support/receiver.js';

const ENV = { ANCHOR_WH_SECRET: SECRET };
const base = {
  allowedHosts: ['hooks.anchor.example'],
  routes: [{ id: 'main', url: 'https://hooks.anchor.example/cctp', secretEnv: 'ANCHOR_WH_SECRET' }],
};

function failure(raw: unknown, env: Record<string, string | undefined> = ENV): RelayConfigError {
  try {
    parseRelayConfig(raw, env);
  } catch (e) {
    if (e instanceof RelayConfigError) return e;
    throw e;
  }
  throw new Error('expected parseRelayConfig to throw');
}

describe('parseRelayConfig', () => {
  it('resolves the secret from the environment, never from the file', () => {
    const cfg = parseRelayConfig(base, ENV);
    expect(cfg.routes).toEqual([{ id: 'main', url: 'https://hooks.anchor.example/cctp', secret: SECRET }]);
  });

  it('refuses a webhook URL outside the allowlist', () => {
    const e = failure({ ...base, routes: [{ ...base.routes[0], url: 'https://evil.example/hook' }] });
    expect(e.field).toBe('routes[0].url');
    expect(e.message).toContain('allowedHosts');
    expect(e.message).toContain('evil.example');
  });

  it('compares hosts exactly, not by suffix', () => {
    const e = failure({ ...base, routes: [{ ...base.routes[0], url: 'https://hooks.anchor.example.evil.test/x' }] });
    expect(e.field).toBe('routes[0].url');
  });

  it('refuses http without allowInsecureLocalhost', () => {
    const e = failure({ ...base, routes: [{ ...base.routes[0], url: 'http://127.0.0.1:9000/hook' }] });
    expect(e.field).toBe('routes[0].url');
    expect(e.message).toContain('allowInsecureLocalhost');
  });

  it('refuses http to a non-local host even with allowInsecureLocalhost', () => {
    const e = failure({ ...base, allowInsecureLocalhost: true, routes: [{ ...base.routes[0], url: 'http://hooks.anchor.example/x' }] });
    expect(e.field).toBe('routes[0].url');
  });

  it.each(['http://localhost:3000/h', 'http://127.0.0.1:3000/h'])('allows %s with allowInsecureLocalhost', (url) => {
    const cfg = parseRelayConfig({ ...base, allowInsecureLocalhost: true, routes: [{ ...base.routes[0], url }] }, ENV);
    expect(cfg.routes[0]?.url).toBe(url);
  });

  it('refuses credentials embedded in the URL and non-http schemes', () => {
    expect(failure({ ...base, routes: [{ ...base.routes[0], url: 'https://user:pw@hooks.anchor.example/x' }] }).field).toBe('routes[0].url');
    expect(failure({ ...base, routes: [{ ...base.routes[0], url: 'ftp://hooks.anchor.example/x' }] }).field).toBe('routes[0].url');
    expect(failure({ ...base, routes: [{ ...base.routes[0], url: 'not a url' }] }).field).toBe('routes[0].url');
  });

  it('names the env var when the secret is missing, without a value', () => {
    const e = failure(base, {});
    expect(e.field).toBe('routes[0].secretEnv');
    expect(e.message).toContain('ANCHOR_WH_SECRET');
  });

  it('refuses a secret that is not a whsec_ value without echoing it', () => {
    const e = failure(base, { ANCHOR_WH_SECRET: 'hunter2-plain' });
    expect(e.field).toBe('routes[0].secretEnv');
    expect(e.message).not.toContain('hunter2-plain');
    expect(e.message).toContain('whsec_');
  });

  it('refuses unknown fields at every level, naming the field', () => {
    expect(failure({ ...base, surprise: 1 }).field).toBe('surprise');
    expect(failure({ ...base, routes: [{ ...base.routes[0], secret: 'whsec_x' }] }).field).toBe('routes[0].secret');
  });

  it.each([
    ['non-object config', 'x', 'config'],
    ['missing allowedHosts', { routes: base.routes }, 'allowedHosts'],
    ['non-string host', { ...base, allowedHosts: [1] }, 'allowedHosts[0]'],
    ['non-boolean flag', { ...base, allowInsecureLocalhost: 'yes' }, 'allowInsecureLocalhost'],
    ['missing routes', { allowedHosts: base.allowedHosts }, 'routes'],
    ['non-object route', { ...base, routes: ['x'] }, 'routes[0]'],
    ['bad route id', { ...base, routes: [{ ...base.routes[0], id: 'Bad Id' }] }, 'routes[0].id'],
    ['missing url', { ...base, routes: [{ id: 'main', secretEnv: 'ANCHOR_WH_SECRET' }] }, 'routes[0].url'],
    ['bad env name', { ...base, routes: [{ ...base.routes[0], secretEnv: 'not valid!' }] }, 'routes[0].secretEnv'],
    ['duplicate route ids', { ...base, routes: [base.routes[0], base.routes[0]] }, 'routes[1].id'],
  ])('refuses %s', (_n, raw, field) => {
    expect(failure(raw).field).toBe(field);
  });
});

describe('a validated route against a redirecting receiver', () => {
  it('does not follow the redirect and counts it as a failed delivery', async () => {
    const target = await startReceiver();
    const redirecting = await startReceiver(() => ({ status: 307, headers: { location: target.url } }));
    const cfg = parseRelayConfig(
      { allowedHosts: [], allowInsecureLocalhost: true, routes: [{ id: 'main', url: redirecting.url, secretEnv: 'ANCHOR_WH_SECRET' }] },
      ENV,
    );
    const relay = createRelay(cfg);
    await relay.ingest(sampleTransfer());
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'dead', statusCode: 307 });
    expect(target.requests).toHaveLength(0);
    await target.close();
    await redirecting.close();
  });
});

describe('parseRelayConfig sep', () => {
  const env = { ...ENV, AP_KEY: 'ap-key', AP_JWT: 'a.b.c' };
  const sep = { adapter: 'anchor-platform', url: 'https://ap.anchor.example/', authType: 'api_key', authEnv: 'AP_KEY', usdcIssuer: USDC_ISSUER };
  const cfg = (s: unknown) => ({ ...base, allowedHosts: [...base.allowedHosts, 'ap.anchor.example', 'anchor.example'], sep: s });

  it('resolves an anchor-platform route with its auth secret from the environment', () => {
    expect(parseRelayConfig(cfg(sep), env).sep).toEqual({ id: 'sep', adapter: 'anchor-platform', url: 'https://ap.anchor.example/', usdcIssuer: USDC_ISSUER, auth: { type: 'api_key', secret: 'ap-key' } });
    expect(parseRelayConfig(cfg({ ...sep, authType: 'jwt', authEnv: 'AP_JWT' }), env).sep).toMatchObject({ auth: { type: 'jwt', secret: 'a.b.c' } });
  });

  it('resolves a callback route with a whsec_ secret', () => {
    const cb = { adapter: 'callback', url: 'https://anchor.example/cb', secretEnv: 'ANCHOR_WH_SECRET' };
    expect(parseRelayConfig(cfg(cb), env).sep).toEqual({ id: 'sep', adapter: 'callback', url: 'https://anchor.example/cb', secret: SECRET });
  });

  it('applies the URL allowlist to the SEP URL', () => {
    const e = failure({ ...base, sep }, env);
    expect(e.field).toBe('sep.url');
    expect(e.message).toContain('allowedHosts');
  });

  it('rejects a bad adapter, auth type and auth env', () => {
    expect(failure(cfg({ ...sep, adapter: 'x' }), env).field).toBe('sep.adapter');
    expect(failure(cfg({ ...sep, authType: 'basic' }), env).field).toBe('sep.authType');
    expect(failure(cfg({ ...sep, authEnv: 'MISSING' }), env).field).toBe('sep.authEnv');
    expect(failure(cfg({ ...sep, authEnv: 'not a name' }), env).field).toBe('sep.authEnv');
    expect(failure(cfg('x'), env).field).toBe('sep');
    expect(failure(cfg({ ...sep, extra: 1 }), env).field).toBe('sep.extra');
    expect(failure(cfg({ ...sep, usdcIssuer: undefined }), env).field).toBe('sep.usdcIssuer');
    expect(failure(cfg({ ...sep, usdcIssuer: 'GABC' }), env).field).toBe('sep.usdcIssuer');
  });

  it('rejects a callback secret that is not whsec_', () => {
    const cb = { adapter: 'callback', url: 'https://anchor.example/cb', secretEnv: 'AP_KEY' };
    expect(failure(cfg(cb), env).field).toBe('sep.secretEnv');
  });

  it('leaves sep undefined when absent', () => {
    expect(parseRelayConfig(base, ENV).sep).toBeUndefined();
  });
});

