import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Logger } from '@anchor-cctp/core-sdk';
import type { Relay } from './relay.js';
import type { DeliveryStatus } from './types.js';
import { InvalidSettledTransferError, validateSettledTransfer } from './validate.js';

export interface RelayServerOptions {
  relay: Relay;
  /** Bearer token required on every route except GET /health. */
  token: string;
  logger?: Logger;
  /** SSE heartbeat period in milliseconds; defaults to 15000. */
  heartbeatMs?: number;
}

const MAX_BODY = 64 * 1024;
const STATUSES: readonly DeliveryStatus[] = ['pending', 'delivered', 'retrying', 'dead'];

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), ...headers });
  res.end(text);
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

function authorized(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer (.+)$/.exec(header);
  // Hash both sides so the comparison is constant-time regardless of length.
  const given = digest(match?.[1] ?? '');
  const ok = timingSafeEqual(given, digest(token));
  return match !== null && ok;
}

class TooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new TooLarge());
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

/** Creates (but does not start) the relay's HTTP API: health, delivery list/stream/redeliver and ingest, behind a bearer token. */
export function createRelayServer(opts: RelayServerOptions): Server {
  const { relay, token, logger } = opts;
  const heartbeatMs = opts.heartbeatMs ?? 15_000;

  function stream(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(': connected\n\n');
    const off = relay.subscribe((entry) => {
      res.write(`event: delivery\ndata: ${JSON.stringify(entry)}\n\n`);
    });
    const timer = setInterval(() => res.write(': heartbeat\n\n'), heartbeatMs);
    timer.unref();
    req.on('close', () => {
      clearInterval(timer);
      off();
    });
  }

  async function ingest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      json(res, 415, { error: 'unsupported_media_type' });
      return;
    }
    let body: string;
    try {
      body = await readBody(req);
    } catch (e) {
      if (e instanceof TooLarge) {
        json(res, 413, { error: 'payload_too_large' }, { connection: 'close' });
        return;
      }
      throw e;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      json(res, 400, { error: 'invalid_json' });
      return;
    }
    try {
      validateSettledTransfer(parsed);
    } catch (e) {
      if (e instanceof InvalidSettledTransferError) {
        json(res, 400, { error: 'invalid_transfer', field: e.field });
        return;
      }
      throw e;
    }
    await relay.ingest(parsed as Parameters<Relay['ingest']>[0]);
    json(res, 202, { accepted: true });
  }

  function redeliver(id: string, res: ServerResponse): void {
    const entry = relay.deliveries.get(id);
    if (!entry) {
      json(res, 404, { error: 'not_found' });
      return;
    }
    if (entry.status !== 'dead') {
      json(res, 409, { error: 'not_dead', status: entry.status });
      return;
    }
    relay.redeliver(id).catch((e: unknown) => {
      logger?.warn('redeliver failed', { deliveryId: id, error: e instanceof Error ? e.name : 'error' });
    });
    json(res, 202, { id });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const allow = (methods: string): void => {
      json(res, 405, { error: 'method_not_allowed' }, { allow: methods });
    };

    if (path === '/health') {
      if (method !== 'GET') {
        allow('GET');
        return;
      }
      json(res, 200, { ok: true });
      return;
    }
    if (!authorized(req, token)) {
      json(res, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
      return;
    }
    const redeliverMatch = /^\/deliveries\/([^/]+)\/redeliver$/.exec(path);
    if (path === '/deliveries') {
      if (method !== 'GET') {
        allow('GET');
        return;
      }
      const status = url.searchParams.get('status');
      if (status !== null && !STATUSES.some((s) => s === status)) {
        json(res, 400, { error: 'invalid_status', allowed: STATUSES });
        return;
      }
      json(res, 200, { deliveries: relay.deliveries.list().filter((d) => status === null || d.status === status) });
    } else if (path === '/deliveries/stream') {
      if (method !== 'GET') {
        allow('GET');
        return;
      }
      stream(req, res);
    } else if (redeliverMatch) {
      if (method !== 'POST') {
        allow('POST');
        return;
      }
      redeliver(decodeURIComponent(redeliverMatch[1] ?? ''), res);
    } else if (path === '/ingest') {
      if (method !== 'POST') {
        allow('POST');
        return;
      }
      await ingest(req, res);
    } else {
      json(res, 404, { error: 'not_found' });
    }
  }

  return createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      logger?.error('request failed', { error: e instanceof Error ? e.name : 'error' });
      if (!res.headersSent) json(res, 500, { error: 'internal_error' });
      else res.end();
    });
  });
}
