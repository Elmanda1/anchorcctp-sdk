import type { SendPreview } from './outboundMachine.js';

/** A failed `/api/send/*` call: the server's `error.code` and `error.remediation`. */
export class OutboundApiError extends Error {
  constructor(
    readonly code: string,
    readonly remediation: string,
  ) {
    super(remediation);
    this.name = 'OutboundApiError';
  }
}

export interface InitiateResponse {
  intentId: string;
  step: 'approve' | 'burn';
  xdr: string;
  networkPassphrase: string;
  preview: SendPreview;
}

export type SubmitResponse =
  | { step: 'burn'; xdr: string; networkPassphrase: string }
  | { step: 'attesting'; burnTxHash: string };

export type StatusResponse =
  | { status: 'attesting' }
  | { status: 'attested'; message: string; attestation: string; destinationDomain: number; mintRecipient: string };

async function parse<T>(res: Response): Promise<T> {
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const e = (body as { error?: { code?: unknown; remediation?: unknown } } | undefined)?.error;
    throw new OutboundApiError(
      typeof e?.code === 'string' ? e.code : `HTTP_${String(res.status)}`,
      typeof e?.remediation === 'string'
        ? e.remediation
        : `The server answered ${String(res.status)}. Retry shortly.`,
    );
  }
  return body as T;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** `POST /api/send/initiate`: prepares the first unsigned step and the dust/fee preview. */
export async function initiateSend(fetcher: typeof fetch, request: Record<string, string | number>): Promise<InitiateResponse> {
  return parse(await fetcher('/api/send/initiate', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(request) }));
}

/** `POST /api/send/submit`: relays the Freighter-signed envelope. */
export async function submitSend(fetcher: typeof fetch, intentId: string, signedXdr: string): Promise<SubmitResponse> {
  return parse(
    await fetcher('/api/send/submit', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ intentId, signedXdr }) }),
  );
}

/** `GET /api/send/status`: one attestation probe. */
export async function fetchSendStatus(fetcher: typeof fetch, intentId: string): Promise<StatusResponse> {
  return parse(await fetcher(`/api/send/status?intentId=${encodeURIComponent(intentId)}`));
}
