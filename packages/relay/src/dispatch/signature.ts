import { createHmac, timingSafeEqual } from 'node:crypto';

const PREFIX = 'whsec_';
const SIG_VERSION = 'v1';

function keyFor(secret: string): Buffer {
  if (!secret.startsWith(PREFIX) || secret.length === PREFIX.length) {
    throw new Error(`Webhook secret must start with "${PREFIX}" followed by a base64 key; generate one with: echo "${PREFIX}$(openssl rand -base64 32)"`);
  }
  return Buffer.from(secret.slice(PREFIX.length), 'base64');
}

function mac(key: Buffer, id: string, timestamp: number | string, body: string): Buffer {
  return createHmac('sha256', key).update(`${id}.${String(timestamp)}.${body}`).digest();
}

/** Returns the `webhook-signature` header value (`v1,<base64 HMAC-SHA256(id.timestamp.body)>`). */
export function signWebhook(args: { id: string; timestamp: number; body: string; secret: string }): string {
  return `${SIG_VERSION},${mac(keyFor(args.secret), args.id, args.timestamp, args.body).toString('base64')}`;
}

/**
 * Verifies a Standard Webhooks HMAC signature in constant time.
 * Accepts several space-separated signatures (secret rotation) and rejects timestamps outside `toleranceSec`.
 */
export function verifyWebhookSignature(headers: Headers, body: string, secret: string, toleranceSec = 300): boolean {
  const id = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signature = headers.get('webhook-signature');
  if (id === null || timestamp === null || signature === null) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > toleranceSec) return false;

  const expected = mac(keyFor(secret), id, timestamp, body);
  let matched = false;
  for (const candidate of signature.split(' ')) {
    const [version, encoded] = candidate.split(',');
    if (version !== SIG_VERSION || encoded === undefined) continue;
    const given = Buffer.from(encoded, 'base64');
    if (given.length === expected.length && timingSafeEqual(given, expected)) matched = true;
  }
  return matched;
}
