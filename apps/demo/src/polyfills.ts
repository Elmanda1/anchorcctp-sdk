/**
 * Browser bundles lack Node's global `Buffer`, which the Stellar/CCTP codecs use. Await this before
 * any dynamic import that needs it, so the landing page never downloads the polyfill.
 */
export async function ensureBuffer(scope: { Buffer?: unknown } = globalThis): Promise<void> {
  if (scope.Buffer !== undefined) return;
  const { Buffer } = await import('buffer');
  scope.Buffer = Buffer;
}
