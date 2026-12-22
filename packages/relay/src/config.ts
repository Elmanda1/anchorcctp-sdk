import type { RelayConfig, SepAuth, SepRoute, WebhookRoute } from './types.js';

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
const ISSUER = /^G[A-Z2-7]{55}$/;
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
  return { id, url, secret: whsec(secret, secretEnv, `${p}.secretEnv`) };
}

function whsec(secret: string, envName: string, field: string): string {
  if (!secret.startsWith('whsec_') || secret.length <= 'whsec_'.length) throw new RelayConfigError(field, `environment variable ${envName} must hold a whsec_<base64> secret`);
  return secret;
}

function envSecret(raw: unknown, field: string, env: Record<string, string | undefined>, hint: string): { name: string; value: string } {
  if (typeof raw !== 'string' || !ENV_NAME.test(raw)) throw new RelayConfigError(field, 'must be the NAME of an environment variable, not the secret itself');
  const value = env[raw];
  if (value === undefined || value === '') throw new RelayConfigError(field, `environment variable ${raw} is not set; export it as ${hint}`);
  return { name: raw, value };
}

function parseSep(raw: unknown, allowedHosts: readonly string[], allowInsecureLocalhost: boolean, env: Record<string, string | undefined>): SepRoute {
  if (!isObj(raw)) throw new RelayConfigError('sep', 'must be an object with adapter and url');
  const adapter = raw.adapter;
  if (adapter === 'anchor-platform') {
    noUnknown(raw, ['adapter', 'url', 'authType', 'authEnv', 'usdcIssuer'], 'sep.');
    const url = checkUrl(raw.url, 'sep.url', allowedHosts, allowInsecureLocalhost);
    const type = raw.authType;
    if (type !== 'api_key' && type !== 'jwt') throw new RelayConfigError('sep.authType', 'must be "api_key" (X-Api-Key) or "jwt" (Authorization: Bearer), matching PLATFORM_API_AUTH_TYPE');
    const auth: SepAuth = { type, secret: envSecret(raw.authEnv, 'sep.authEnv', env, 'the Platform API key or JWT').value };
    const usdcIssuer = raw.usdcIssuer;
    if (typeof usdcIssuer !== 'string' || !ISSUER.test(usdcIssuer)) throw new RelayConfigError('sep.usdcIssuer', 'must be the Stellar G... address that issues the USDC your anchor pays out');
    return { id: 'sep', adapter, url, auth, usdcIssuer };
  }
  if (adapter === 'callback') {
    noUnknown(raw, ['adapter', 'url', 'secretEnv'], 'sep.');
    const url = checkUrl(raw.url, 'sep.url', allowedHosts, allowInsecureLocalhost);
    const { name, value } = envSecret(raw.secretEnv, 'sep.secretEnv', env, 'a whsec_ secret');
    return { id: 'sep', adapter, url, secret: whsec(value, name, 'sep.secretEnv') };
  }
  throw new RelayConfigError('sep.adapter', 'must be "anchor-platform" or "callback"');
}

/**
 * Parses and validates a relay config file's contents, resolving each route's secret from `env`.
 * Throws `RelayConfigError` naming the first offending field. Secret values never appear in errors.
 */
export function parseRelayConfig(raw: unknown, env: Record<string, string | undefined>): RelayConfig {
  if (!isObj(raw)) throw new RelayConfigError('config', 'must be an object');
  noUnknown(raw, ['allowedHosts', 'allowInsecureLocalhost', 'routes', 'sep'], '');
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
  if (routes.some((r) => r.id === 'sep') && raw.sep !== undefined) throw new RelayConfigError('routes', 'must not use the id "sep", which is reserved for the sep route');
  return raw.sep === undefined ? { routes } : { routes, sep: parseSep(raw.sep, allowedHosts, flag, env) };
}

/** Settings the `anchor-cctp-relay start` command needs on top of the relay config. */
export interface RelayFile {
  config: RelayConfig;
  /** `token` is the resolved bearer token, never the env var name. */
  server: { host: string; port: number; token: string };
  log: { path: string };
}

/**
 * Parses the JSON file read by `anchor-cctp-relay start`: everything `parseRelayConfig` accepts plus `server` and `log`.
 * Throws `RelayConfigError` naming the first offending field. Secret values never appear in errors.
 */
export function parseRelayFile(raw: unknown, env: Record<string, string | undefined>): RelayFile {
  if (!isObj(raw)) throw new RelayConfigError('config', 'must be an object');
  noUnknown(raw, ['allowedHosts', 'allowInsecureLocalhost', 'routes', 'sep', 'server', 'log'], '');
  const { server: rawServer, log: rawLog, ...rest } = raw;
  const config = parseRelayConfig(rest, env);
  if (!isObj(rawServer)) throw new RelayConfigError('server', 'must be an object with tokenEnv (and optionally host and port)');
  noUnknown(rawServer, ['host', 'port', 'tokenEnv'], 'server.');
  const host = rawServer.host ?? '127.0.0.1';
  if (typeof host !== 'string' || host === '') throw new RelayConfigError('server.host', 'must be a host or IP string such as 127.0.0.1');
  const port = rawServer.port ?? 8787;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new RelayConfigError('server.port', 'must be an integer from 1 to 65535');
  const { name, value } = envSecret(rawServer.tokenEnv, 'server.tokenEnv', env, 'the API bearer token (at least 32 characters)');
  if (value.length < 32) throw new RelayConfigError('server.tokenEnv', `environment variable ${name} must hold at least 32 characters; generate one with: openssl rand -hex 32`);
  if (!isObj(rawLog)) throw new RelayConfigError('log', 'must be an object with path');
  noUnknown(rawLog, ['path'], 'log.');
  if (typeof rawLog.path !== 'string' || rawLog.path === '') throw new RelayConfigError('log.path', 'must be the file path of the delivery log, e.g. ./relay-data/deliveries.jsonl');
  return { config, server: { host, port, token: value }, log: { path: rawLog.path } };
}
