import type { RelayConfig, WebhookRoute } from './types.js';

/** Raised when the relay config is invalid; `field` is the path of the offending field. */
export class RelayConfigError extends Error {
  constructor(
    readonly field: string,
    problem: string,
  ) {
    super(`Invalid relay config: "${field}" ${problem}`);
    this.name = 'RelayConfigError';
  }
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const ROUTE_ID = /^[a-z0-9-]{1,32}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

function noUnknown(o: Obj, allowed: readonly string[], prefix: string): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) throw new RelayConfigError(prefix + k, `is not a known field; remove it (known fields: ${allowed.join(', ')})`);
  }
}

function checkUrl(raw: unknown, field: string, allowedHosts: readonly string[], allowInsecureLocalhost: boolean): string {
  if (typeof raw !== 'string') throw new RelayConfigError(field, 'must be a URL string');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RelayConfigError(field, 'must be an absolute URL such as https://hooks.example.com/cctp');
  }
  if (url.username !== '' || url.password !== '') throw new RelayConfigError(field, 'must not embed credentials; the webhook secret signs the body instead');
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:') {
    if (!allowedHosts.includes(host)) throw new RelayConfigError(field, `host "${host}" is not in allowedHosts; add it to allowedHosts if you trust it`);
    return raw;
  }
  if (url.protocol === 'http:') {
    if (!LOCAL_HOSTS.includes(host)) throw new RelayConfigError(field, 'must use https; plain http is only allowed for localhost or 127.0.0.1');
    if (!allowInsecureLocalhost) throw new RelayConfigError(field, 'uses http; set allowInsecureLocalhost: true to allow http://localhost or http://127.0.0.1 (development only)');
    return raw;
  }
  throw new RelayConfigError(field, 'must use https');
}

function parseRoute(raw: unknown, i: number, allowedHosts: readonly string[], allowInsecureLocalhost: boolean, env: Record<string, string | undefined>): WebhookRoute {
  const p = `routes[${String(i)}]`;
  if (!isObj(raw)) throw new RelayConfigError(p, 'must be an object with id, url and secretEnv');
  noUnknown(raw, ['id', 'url', 'secretEnv'], `${p}.`);
  const { id, secretEnv } = raw;
  if (typeof id !== 'string' || !ROUTE_ID.test(id)) throw new RelayConfigError(`${p}.id`, 'must match [a-z0-9-]{1,32}');
  const url = checkUrl(raw.url, `${p}.url`, allowedHosts, allowInsecureLocalhost);
  if (typeof secretEnv !== 'string' || !ENV_NAME.test(secretEnv)) throw new RelayConfigError(`${p}.secretEnv`, 'must be the NAME of an environment variable, not the secret itself');
  const secret = env[secretEnv];
  if (secret === undefined || secret === '') throw new RelayConfigError(`${p}.secretEnv`, `environment variable ${secretEnv} is not set; export it as a whsec_ secret`);
  if (!secret.startsWith('whsec_') || secret.length <= 'whsec_'.length) throw new RelayConfigError(`${p}.secretEnv`, `environment variable ${secretEnv} must hold a whsec_<base64> secret`);
  return { id, url, secret };
}

/**
 * Parses and validates a relay config file's contents, resolving each route's secret from `env`.
 * Throws `RelayConfigError` naming the first offending field. Secret values never appear in errors.
 */
export function parseRelayConfig(raw: unknown, env: Record<string, string | undefined>): RelayConfig {
  if (!isObj(raw)) throw new RelayConfigError('config', 'must be an object');
  noUnknown(raw, ['allowedHosts', 'allowInsecureLocalhost', 'routes'], '');
  const hostsRaw = raw.allowedHosts;
  if (!Array.isArray(hostsRaw)) throw new RelayConfigError('allowedHosts', 'must be an array of host names');
  const allowedHosts = hostsRaw.map((h: unknown, i) => {
    if (typeof h !== 'string' || h === '') throw new RelayConfigError(`allowedHosts[${String(i)}]`, 'must be a host name string');
    return h.toLowerCase();
  });
  const flag = raw.allowInsecureLocalhost ?? false;
  if (typeof flag !== 'boolean') throw new RelayConfigError('allowInsecureLocalhost', 'must be true or false');
  if (!Array.isArray(raw.routes)) throw new RelayConfigError('routes', 'must be an array of routes');
  const routes = raw.routes.map((r: unknown, i) => parseRoute(r, i, allowedHosts, flag, env));
  const seen = new Set<string>();
  routes.forEach((r, i) => {
    if (seen.has(r.id)) throw new RelayConfigError(`routes[${String(i)}].id`, `duplicates route id "${r.id}"`);
    seen.add(r.id);
  });
  return { routes };
}
