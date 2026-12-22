import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Logger } from '@anchor-cctp/core-sdk';
import { parseRelayFile, RelayConfigError } from './config.js';
import { FileDeliveryLog } from './log/file.js';
import { createRelay } from './relay.js';
import { createRelayServer } from './server.js';

/** Everything the CLI touches outside its own process, injected so tests need no child process. */
export interface CliIo {
  env: Record<string, string | undefined>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  fetch: typeof fetch;
  /** Resolves when the process should shut down (SIGINT or SIGTERM by default). */
  waitForShutdown: () => Promise<void>;
}

const USAGE = `Usage:
  anchor-cctp-relay start --config <path>
  anchor-cctp-relay deliveries [--status pending|retrying|delivered|dead] [--url http://127.0.0.1:8787]
  anchor-cctp-relay redeliver <id> [--url http://127.0.0.1:8787]

The deliveries and redeliver commands read the bearer token from RELAY_API_TOKEN.
stdout carries JSON only; messages for people go to stderr.
`;

const DEFAULT_URL = 'http://127.0.0.1:8787';
const STATUSES = ['pending', 'retrying', 'delivered', 'dead'];

class CliError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string,
    readonly exit: 1 | 2 = 1,
  ) {
    super(message);
  }
}

const usageError = (message: string, hint: string): CliError => new CliError('usage', message, hint, 2);

async function start(argv: string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { config: { type: 'string' } }, allowPositionals: false });
  const path = values.config;
  if (path === undefined) throw usageError('missing --config', 'pass the relay config file: anchor-cctp-relay start --config ./relay.json');
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new CliError('config_not_found', `cannot read config file ${path}`, `pass an existing file with --config <path>; see relay.example.json`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CliError('config_invalid', `${path} is not valid JSON`, 'fix the JSON syntax in the config file');
  }
  let parsed;
  try {
    parsed = parseRelayFile(raw, io.env);
  } catch (e) {
    if (e instanceof RelayConfigError) throw new CliError('config_invalid', e.message, `fix "${e.field}" in ${path}`);
    throw e;
  }
  const logger = stderrLogger(io);
  const relay = createRelay({ ...parsed.config, logger, fetch: io.fetch, log: new FileDeliveryLog(parsed.log.path, { logger }) });
  const server = createRelayServer({ relay, token: parsed.server.token, logger });
  await relay.start();
  const { host, port } = parsed.server;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  }).catch((e: unknown) => {
    throw new CliError('listen_failed', `cannot listen on ${host}:${String(port)}: ${e instanceof Error ? e.message : 'error'}`, 'pick another port in server.port or stop the process using it');
  });
  const url = `http://${host}:${String(port)}`;
  io.stdout(`${JSON.stringify({ listening: url })}\n`);
  io.stderr(`anchor-cctp-relay listening on ${url}\n`);
  await io.waitForShutdown();
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  await relay.stop();
  io.stderr('anchor-cctp-relay stopped\n');
  return 0;
}

function stderrLogger(io: CliIo): Logger {
  const write = (level: string) => (msg: string, meta?: Record<string, unknown>) => {
    io.stderr(`${JSON.stringify({ level, msg, ...meta })}\n`);
  };
  return { info: write('info'), warn: write('warn'), error: write('error'), debug: write('debug') };
}

/** Calls a running relay with the bearer token from the environment and prints the server's JSON body. */
async function call(io: CliIo, url: string, method: string, path: string): Promise<number> {
  const token = io.env.RELAY_API_TOKEN;
  if (token === undefined || token === '') throw new CliError('token_missing', 'RELAY_API_TOKEN is not set', 'export RELAY_API_TOKEN=<the token the relay was started with>');
  let res: Response;
  try {
    res = await io.fetch(url.replace(/\/+$/, '') + path, { method, headers: { authorization: `Bearer ${token}` } });
  } catch (e) {
    if (errorCode(e) === 'ECONNREFUSED') throw new CliError('connection_refused', `connection refused at ${url}`, `is \`anchor-cctp-relay start\` running at ${url}?`);
    throw new CliError('request_failed', `request to ${url} failed`, `check --url and that the relay is reachable at ${url}`);
  }
  const text = await res.text();
  if (res.status === 401) throw new CliError('unauthorized', 'the relay rejected the token', 'RELAY_API_TOKEN does not match the relay\'s server.tokenEnv value; export the same token');
  if (!res.ok) {
    let detail = String(res.status);
    try {
      const body = JSON.parse(text) as { error?: unknown };
      if (typeof body.error === 'string') detail = body.error;
    } catch {
      // non-JSON body: keep the status
    }
    throw new CliError(`http_${String(res.status)}`, `the relay answered ${String(res.status)} (${detail})`, hintFor(res.status));
  }
  io.stdout(`${text.trim()}\n`);
  return 0;
}

/** The errno code of a fetch failure; undici nests it in `cause` (or in `cause.errors` for dual-stack hosts). */
function errorCode(e: unknown): string | undefined {
  const cause = (e as { cause?: { code?: unknown; errors?: { code?: unknown }[] } } | null)?.cause;
  const code = cause?.code ?? cause?.errors?.[0]?.code;
  return typeof code === 'string' ? code : undefined;
}

function hintFor(status: number): string {
  if (status === 404) return 'no delivery with that id; list ids with: anchor-cctp-relay deliveries';
  if (status === 409) return 'only dead deliveries can be redelivered; check: anchor-cctp-relay deliveries --status dead';
  return 'see the relay log on stderr for details';
}

async function run(argv: string[], io: CliIo): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    io.stderr(USAGE);
    return 0;
  }
  try {
    if (cmd === undefined) throw usageError('no command given', 'run anchor-cctp-relay --help');
    if (cmd === 'start') return await start(rest, io);
    if (cmd === 'deliveries') {
      const { values } = parseArgs({ args: rest, options: { status: { type: 'string' }, url: { type: 'string' } }, allowPositionals: false });
      if (values.status !== undefined && !STATUSES.includes(values.status)) throw usageError(`invalid --status "${values.status}"`, `use one of ${STATUSES.join(', ')}`);
      const query = values.status === undefined ? '' : `?status=${values.status}`;
      return await call(io, values.url ?? DEFAULT_URL, 'GET', `/deliveries${query}`);
    }
    if (cmd === 'redeliver') {
      const { values, positionals } = parseArgs({ args: rest, options: { url: { type: 'string' } }, allowPositionals: true });
      const [id] = positionals;
      if (id === undefined) throw usageError('missing delivery id', 'usage: anchor-cctp-relay redeliver <id> [--url ...]');
      return await call(io, values.url ?? DEFAULT_URL, 'POST', `/deliveries/${encodeURIComponent(id)}/redeliver`);
    }
    throw usageError(`unknown command "${cmd}"`, 'run anchor-cctp-relay --help');
  } catch (e) {
    const err = e instanceof CliError ? e : isUsage(e) ? usageError(e.message, 'run anchor-cctp-relay --help') : new CliError('internal_error', e instanceof Error ? e.message : 'unexpected error', 'rerun and report this if it persists');
    io.stdout(`${JSON.stringify({ error: { code: err.code, message: err.message, hint: err.hint } })}\n`);
    io.stderr(`error: ${err.message}\n${err.hint}\n`);
    if (err.exit === 2) io.stderr(USAGE);
    return err.exit;
  }
}

function isUsage(e: unknown): e is Error {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS');
}

/** Runs the `anchor-cctp-relay` CLI; resolves to the process exit code (0 ok, 1 runtime error, 2 usage error). */
export function main(argv: string[], io: CliIo): Promise<number> {
  return run(argv, io);
}
