// api/send/initiate.ts
// POST /api/send/initiate — deployed wrapper. Builds the prepared (simulated +
// assembled) unsigned Soroban XDR for the wallet to sign; the handler validates all.

import { handleSendInitiate } from '../../apps/demo/server/handlers.js';
import type { HandlerDeps } from '../../apps/demo/server/handlers.js';
import {
  INVALID_JSON,
  methodNotAllowed,
  readJsonObject,
  requestIp,
  respondWith,
  serverlessDeps,
  serverlessHeaders,
} from '../../apps/demo/server/serverless.js';
import type { SecurityHeaders } from '../../apps/demo/server/serverless.js';

/** Injection seam: the deployed `fetch` below is this with env-built deps + headers. */
export function createHandler(deps: HandlerDeps, headers: SecurityHeaders) {
  return async function fetchSendInitiate(request: Request): Promise<Response> {
    return respondWith(async () => {
      const body = await readJsonObject(request);
      if (body === null) return INVALID_JSON;
      const origin = request.headers.get('origin');
      return handleSendInitiate(
        { ...body, ...(origin === null ? {} : { origin }), ip: requestIp(request) },
        deps,
      );
    }, headers);
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return createHandler(serverlessDeps(), serverlessHeaders())(request);
  },
};
