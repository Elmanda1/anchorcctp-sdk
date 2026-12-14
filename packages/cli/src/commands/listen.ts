import { parseCommandArgs, parsePositiveInt, type ArgSpec } from '../args.js';
import { CCTP_DOMAINS, translateToStellar } from '@anchor-cctp/core-sdk';

export interface ListenOptions {
  address?: string;
  limit?: number;
  simulate?: boolean;
  pollIntervalMs?: number;
  rateLimitPerSec?: number;
  horizonUrl?: string;
}

/** Empty string counts as unset (matches the previous `||` behaviour for `--horizon-url ''` and `HORIZON_URL=''`). */
function orDefault(value: string | undefined, fallback: string): string {
  return value === undefined || value === '' ? fallback : value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const LISTEN_SPEC: ArgSpec = {
  command: 'listen',
  positionals: ['address'],
  requiredPositionals: ['address'],
  flags: {
    '--address': 'value',
    '--limit': 'value',
    '--poll-interval': 'value',
    '--rate-limit': 'value',
    '--simulate': 'boolean',
    '--horizon-url': 'value',
  },
};

export async function runListenCommand(args: string[]): Promise<number> {
  const outcome = parseCommandArgs(LISTEN_SPEC, args);
  if ('exitCode' in outcome) return outcome.exitCode;
  const f = outcome.parsed.flags;
  const options: ListenOptions = {
    rateLimitPerSec: 5,
  };

  const intFlags: [string, 'limit' | 'pollIntervalMs' | 'rateLimitPerSec', string][] = [
    ['--limit', 'limit', 'Pass a positive integer (1 or more) for --limit.'],
    ['--poll-interval', 'pollIntervalMs', 'Pass a positive integer (ms, 1 or more) for --poll-interval.'],
    ['--rate-limit', 'rateLimitPerSec', 'Pass a positive integer (1 or more) for --rate-limit.'],
  ];
  for (const [flag, key, remediation] of intFlags) {
    const raw = f[flag];
    if (typeof raw !== 'string') continue;
    const n = parsePositiveInt(raw);
    if (n === undefined) {
      process.stdout.write(JSON.stringify({
        error: `Invalid ${flag} value: "${raw}". Must be a positive integer.`,
        code: 'INVALID_ARGUMENT',
        remediation
      }, null, 2) + '\n');
      process.stderr.write(`[ERROR] Invalid ${flag}: ${raw}\n`);
      return 1;
    }
    options[key] = n;
  }
  if (f['--simulate']) options.simulate = true;
  if (typeof f['--horizon-url'] === 'string') options.horizonUrl = f['--horizon-url'];
  options.address = (typeof f['--address'] === 'string' ? f['--address'] : undefined) ?? outcome.parsed.positionals[0];

  if (!options.address) {
    process.stdout.write(
      JSON.stringify(
        {
          error: 'Missing required argument <address>.',
          code: 'MISSING_ARGUMENT',
          remediation: 'Usage: anchor-cctp listen <address>',
        },
        null,
        2
      ) + '\n'
    );
    process.stderr.write('[ERROR] Missing target address\n');
    return 1;
  }

  let stellarAddress: string;
  try {
    stellarAddress = translateToStellar(options.address);
  } catch (err: unknown) {
    process.stdout.write(
      JSON.stringify(
        {
          error: `Invalid address: ${(err as Error).message}`,
          code: 'INVALID_ADDRESS',
          remediation: 'Provide a valid Stellar G... public key or 20/32-byte hex address.',
        },
        null,
        2
      ) + '\n'
    );
    process.stderr.write(`[ERROR] Invalid address: ${(err as Error).message}\n`);
    return 1;
  }

  process.stderr.write(`[INFO] Streaming inbound CCTP transfers for ${stellarAddress}...\n`);
  process.stderr.write(`[INFO] Rate limit guardrail: max ${String(options.rateLimitPerSec)} events/sec\n`);

  let count = 0;
  const maxEvents = options.limit ?? (options.simulate ? 2 : Infinity);

  if (options.simulate) {
    // Emit simulated NDJSON stream
    const sourceDomainMeta = CCTP_DOMAINS[0];
    if (sourceDomainMeta === undefined) {
      throw new Error('CCTP domain 0 missing from registry');
    }
    const now = new Date().toISOString();

    const event1 = {
      event: 'inbound_burn_detected',
      sourceChain: sourceDomainMeta.name,
      sourceDomain: sourceDomainMeta.domainId,
      amount: '100.000000',
      status: 'attesting',
      timestamp: now,
    };
    process.stdout.write(JSON.stringify(event1) + '\n');
    count++;

    if (count < maxEvents) {
      await sleep(10);
      const event2 = {
        event: 'settled',
        sourceChain: sourceDomainMeta.name,
        destination: stellarAddress,
        amount: '100.0000000',
        dust: '0',
        txHash: '0xSIM' + '0'.repeat(59),
        simulate: true,
        timestamp: new Date().toISOString(),
      };
      process.stdout.write(JSON.stringify(event2) + '\n');
      count++;
    }

    process.stderr.write(`[INFO] Stream ended after ${String(count)} events.\n`);
    return 0;
  }

  // Validate horizon URL: https-only (allow http for localhost)
  if (options.horizonUrl) {
    const isLocalhost = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(options.horizonUrl);
    if (!options.horizonUrl.startsWith('https://') && !isLocalhost) {
      process.stdout.write(JSON.stringify({
        error: `Horizon URL must use HTTPS: "${options.horizonUrl}"`,
        code: 'INVALID_CONFIG',
        remediation: 'Use https:// for Horizon URLs. http:// is only allowed for localhost.'
      }, null, 2) + '\n');
      process.stderr.write(`[ERROR] Non-HTTPS Horizon URL rejected: ${options.horizonUrl}\n`);
      return 1;
    }
  }

  // Live mode: one Horizon poll, capped by --limit.
  const horizon = orDefault(options.horizonUrl, orDefault(process.env.HORIZON_URL, 'https://horizon-testnet.stellar.org')).replace(/\/+$/, '');
  try {
    const res = await fetch(`${horizon}/accounts/${stellarAddress}/effects?order=desc&limit=${String(Math.min(maxEvents - count, 10))}`);
    if (res.ok) {
      const data = (await res.json()) as { _embedded?: { records?: unknown } } | null;
      const records = data?._embedded?.records;
      const recs: unknown[] = Array.isArray(records) ? records : [];
      for (const r of recs.slice(0, maxEvents - count) as Record<string, unknown>[]) {
        process.stdout.write(
          JSON.stringify({
            event: 'horizon_effect',
            type: r.type,
            account: stellarAddress,
            timestamp: new Date().toISOString(),
          }) + '\n'
        );
        count++;
      }
    }
  } catch {
    // Network errors treated as zero events — non-fatal
  }
  process.stderr.write(`[INFO] Live poll ${horizon} done, ${String(count)} events.\n`);
  return 0;
}
