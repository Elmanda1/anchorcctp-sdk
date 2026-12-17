import { failNotInteger, parseCommandArgs, parseIntegerStrict, parsePositiveInt, type ArgSpec } from '../args.js';
import {
  AttestationClient,
  AnchorCCTPError,
  assertSupportedDomain,
  decodeCctpMessage,
  decodeHookData,
  normalizeSourceTxHash,
} from '@anchor-cctp/core-sdk';
import { hookDataToJson } from './hook.js';

const VERIFY_SPEC: ArgSpec = {
  command: 'verify',
  positionals: ['txHash'],
  requiredPositionals: ['txHash'],
  flags: {
    '--source-domain': 'value',
    '--base-url': 'value',
    '--max-retries': 'value',
    '--poll-interval': 'value',
    '--tx-hash': 'value',
    '--testnet': 'boolean',
  },
};

const HASH_FORMATS = {
  EVM: '0x followed by 64 hex characters',
  SVM: 'a base58 transaction signature',
  Move: 'a base58 transaction digest (Sui) or 0x-prefixed hex (Aptos)',
  Cairo: '0x-prefixed hex',
  Stellar: '64 hex characters',
} as const;

export async function runVerifyCommand(args: string[]): Promise<number> {
  const outcome = parseCommandArgs(VERIFY_SPEC, args);
  if ('exitCode' in outcome) return outcome.exitCode;
  const f = outcome.parsed.flags;
  const str = (k: string): string | undefined => {
    const v = f[k];
    return typeof v === 'string' ? v : undefined;
  };
  const txHash = str('--tx-hash') ?? outcome.parsed.positionals[0];
  const baseUrl = str('--base-url');
  const rawDomain = str('--source-domain');
  let sourceDomain: number | undefined;
  if (rawDomain !== undefined) {
    sourceDomain = parseIntegerStrict(rawDomain);
    if (sourceDomain === undefined) return failNotInteger('--source-domain', rawDomain);
  }
  const positive = (flag: string, dflt: number): number | undefined => {
    const raw = str(flag);
    return raw === undefined ? dflt : parsePositiveInt(raw);
  };
  const maxRetries = positive('--max-retries', 30);
  const pollIntervalMs = positive('--poll-interval', 1000);
  for (const [flag, value] of [['--max-retries', maxRetries], ['--poll-interval', pollIntervalMs]] as const) {
    if (value === undefined) {
      const raw = str(flag) ?? '';
      process.stdout.write(
        JSON.stringify(
          {
            error: `Invalid ${flag} value: "${raw}". Must be a positive integer.`,
            code: 'INVALID_OPTION_VALUE',
            remediation: `Pass a positive integer (1 or more) for ${flag}.`,
          },
          null,
          2
        ) + '\n'
      );
      process.stderr.write(`[ERROR] Invalid ${flag}: ${raw}\n`);
      return 1;
    }
  }
  const testnet = f['--testnet'] === true;

  if (!txHash) {
    process.stdout.write(
      JSON.stringify(
        {
          error: 'Missing required argument <txHash>.',
          code: 'MISSING_ARGUMENT',
          remediation: 'Usage: anchor-cctp verify <txHash>',
        },
        null,
        2
      ) + '\n'
    );
    process.stderr.write('[ERROR] Missing required argument <txHash>\n');
    return 1;
  }

  // Validate sourceDomain: must be integer in CCTP allowlist
  const resolvedDomain = sourceDomain ?? 0;
  try {
    assertSupportedDomain(resolvedDomain);
  } catch {
    process.stdout.write(
      JSON.stringify(
        {
          error: `Unsupported source domain: ${String(resolvedDomain)}.`,
          code: 'INVALID_DOMAIN',
          remediation: 'Provide a supported sourceDomain (e.g. 0 for Ethereum, 6 for Base, 27 for Stellar).',
        },
        null,
        2
      ) + '\n'
    );
    process.stderr.write(`[ERROR] Unsupported source domain: ${String(resolvedDomain)}\n`);
    return 1;
  }

  let canonicalHash: string;
  try {
    canonicalHash = normalizeSourceTxHash(resolvedDomain, txHash);
  } catch (err: unknown) {
    const detail = (err as Error).message;
    const { networkType, name } = assertSupportedDomain(resolvedDomain);
    const remediation = `Domain ${String(resolvedDomain)} (${name}) expects ${HASH_FORMATS[networkType as keyof typeof HASH_FORMATS]}.`;
    process.stdout.write(JSON.stringify({ error: detail, code: 'INVALID_HASH', remediation }, null, 2) + '\n');
    process.stderr.write(`[ERROR] Invalid txHash for domain ${String(resolvedDomain)}: ${detail}\n`);
    return 1;
  }

  // Validate baseUrl: https-only (allow http for localhost)
  if (baseUrl !== undefined) {
    const isLocalhost = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl);
    if (!baseUrl.startsWith('https://') && !isLocalhost) {
      process.stdout.write(
        JSON.stringify(
          {
            error: '--base-url must use HTTPS (value not shown).',
            code: 'INVALID_CONFIG',
            remediation: 'Use https:// for attestation API URLs. http:// is only allowed for localhost.',
          },
          null,
          2
        ) + '\n'
      );
      process.stderr.write('[ERROR] Non-HTTPS --base-url rejected.\n');
      return 1;
    }
  }

  const resolvedBase = baseUrl ?? (testnet ? 'https://iris-api-sandbox.circle.com' : undefined);

  try {
    const client = new AttestationClient({
      baseUrl: resolvedBase,
      maxRetries,
      pollIntervalMs,
    });
    process.stderr.write(`[INFO] Polling attestation for ${canonicalHash}...\n`);
    const result = await client.pollAttestationByTx(resolvedDomain, canonicalHash, (attempt, elapsedMs) => {
      process.stderr.write(`[DEBUG] Attempt ${String(attempt)} (${String(elapsedMs)}ms elapsed)...\n`);
    });

    const isVerified = client.isWellFormedAttestation(result.message, result.signature);

    let finality: unknown = null;
    let fee: unknown = null;
    let hook: unknown = null;
    let destinationDomain: number | null = null;
    try {
      const m = decodeCctpMessage(result.message);
      destinationDomain = m.destinationDomain;
      const executed = m.finalityThresholdExecuted;
      finality = { requested: m.minFinalityThreshold, executed, mode: executed <= 1000 ? 'fast' : 'standard' };
      fee = { max: m.maxFee.toString(), executed: m.feeExecuted.toString() };
      hook = hookDataToJson(decodeHookData(m.hookData));
    } catch {
      // Not a canonical CCTP v2 frame: leave destinationDomain, finality, fee and hook null.
    }

    const output = {
      txHash: canonicalHash,
      attested: result.status === 'complete' && isVerified,
      status: result.status,
      sourceDomain: resolvedDomain,
      destinationDomain,
      attestation: result.attestation,
      message: result.message,
      finality,
      fee,
      hook,
      delayReason: result.delayReason ?? null,
    };

    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
    return 0;
  } catch (err: unknown) {
    if (err instanceof AnchorCCTPError) {
      process.stdout.write(
        JSON.stringify(
          {
            error: err.message,
            code: err.code,
            remediation: err.remediation,
          },
          null,
          2
        ) + '\n'
      );
      process.stderr.write(`[ERROR] ${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }

    process.stdout.write(
      JSON.stringify(
        {
          error: err instanceof Error ? err.message : String(err),
          code: 'VERIFY_FAILED',
          remediation: 'Verify Circle Iris API availability or check burn transaction hash.',
        },
        null,
        2
      ) + '\n'
    );
    process.stderr.write(`[ERROR] ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}
