// apps/demo/server/web-adapter.ts
// Node http <-> Fetch API bridge, so serve.ts runs the exact handlers the Vercel
// functions run, with the request body kept as raw bytes (HMAC needs them untouched).
// ponytail: server-only module — never bundled for browser.

import type { IncomingMessage, ServerResponse } from 'node:http';

/** Largest body the bridge buffers; the sink enforces its own, tighter cap on the Request. */
const MAX_BRIDGED_BYTES = 1024 * 1024;

/** Builds a Request from a Node request. `x-real-ip` falls back to the socket address, as serve.ts does for its own routes. */
export async function nodeToWebRequest(req: IncomingMessage, origin: string): Promise<Request> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(key, v);
    else if (value !== undefined) headers.set(key, value);
  }
  if (!headers.has('x-real-ip') && req.socket.remoteAddress) headers.set('x-real-ip', req.socket.remoteAddress);

  const method = req.method ?? 'GET';
  const controller = new AbortController();
  req.on('close', () => { controller.abort(); });

  let body: Buffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buf.length;
      // Past the cap, stop buffering: the handler answers 413 from content-length or the truncated length.
      if (size <= MAX_BRIDGED_BYTES) chunks.push(buf);
    }
    body = Buffer.concat(chunks);
    if (size > MAX_BRIDGED_BYTES) headers.set('content-length', String(size));
  }
  return new Request(new URL(req.url ?? '/', origin), {
    method,
    headers,
    signal: controller.signal,
    ...(body === undefined ? {} : { body: new Uint8Array(body) }),
  });
}

/** Writes a Fetch Response through a Node response, streaming the body (SSE stays live). */
export async function writeWebResponse(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => { headers[key] = value; });
  res.writeHead(response.status, headers);
  if (!response.body) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  res.on('close', () => { void reader.cancel().catch(() => undefined); });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise<void>((resolve) => res.once('drain', resolve));
    }
  } catch {
    // The client went away mid-stream.
  } finally {
    res.end();
  }
}
