// api/relay/sink.ts
// POST /api/relay/sink — deployed wrapper over the Fetch handler in apps/demo/server/relay-sink.ts.
// A Fetch-style default export receives the untouched Request, so `sink` reads the raw body
// bytes its HMAC covers (no body parser runs).

import { createRelaySinkRoutes } from '../../apps/demo/server/relay-sink.js';
import type { RelaySinkDeps } from '../../apps/demo/server/relay-sink.js';
import { methodNotAllowed, serverlessDeps, serverlessHeaders } from '../../apps/demo/server/serverless.js';
import type { SecurityHeaders } from '../../apps/demo/server/serverless.js';

/** Injection seam: the deployed `fetch` below is this with env-built deps + headers. */
export function createHandler(deps: RelaySinkDeps, headers: SecurityHeaders) {
  return createRelaySinkRoutes(deps, headers).sink;
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    const { relaySink, buckets } = serverlessDeps();
    return createHandler({ relaySink, buckets, secret: process.env.RELAY_SINK_SECRET }, serverlessHeaders())(request);
  },
};
