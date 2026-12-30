import { describe, it, expect } from 'vitest';
import { initiateSend, submitSend, fetchSendStatus, OutboundApiError } from './outboundApi.js';

function jsonFetch(status: number, body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('outbound API client', () => {
  it('posts the initiate body and returns the parsed step', async () => {
    const { f, calls } = jsonFetch(200, { intentId: 'i1', step: 'burn', xdr: 'X', networkPassphrase: 'P', preview: { cctpAmount: '1' } });
    const r = await initiateSend(f, { sourceAccount: 'G', amount: '10', destinationDomain: 6, mintRecipient: '0x1' });
    expect(r).toMatchObject({ intentId: 'i1', step: 'burn', networkPassphrase: 'P' });
    expect(calls[0]?.url).toBe('/api/send/initiate');
    expect(JSON.parse(calls[0]?.init?.body as string)).toMatchObject({ amount: '10' });
  });

  it('turns a server error into code and remediation', async () => {
    const { f } = jsonFetch(502, { error: { code: 'TX_UNCONFIRMED', remediation: 'Retry submit.' } });
    const err = await submitSend(f, 'i1', 'SIGNED').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OutboundApiError);
    expect(err).toMatchObject({ code: 'TX_UNCONFIRMED', remediation: 'Retry submit.' });
  });

  it('maps a non-JSON failure to an actionable generic error', async () => {
    const f = (async () => new Response('<html>', { status: 500 })) as unknown as typeof fetch;
    await expect(fetchSendStatus(f, 'i1')).rejects.toMatchObject({ code: 'HTTP_500' });
  });

  it('queries status by intent id', async () => {
    const { f, calls } = jsonFetch(200, { status: 'attesting' });
    await expect(fetchSendStatus(f, 'i 1')).resolves.toEqual({ status: 'attesting' });
    expect(calls[0]?.url).toBe('/api/send/status?intentId=i%201');
  });
});
