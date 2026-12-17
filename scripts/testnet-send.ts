/**
 * Testnet outbound send (Stellar testnet -> Base Sepolia) via the built CLI.
 *
 * Spawns `packages/cli/dist/index.js send ... --mint` and, on success, writes the
 * evidence receipt docs/evidence/phase2/d2-outbound-testnet.md (task S8).
 * Requires funded keys, so it is never run in CI.
 *
 * Env (read from the process environment, values are never printed):
 *   ANCHOR_CCTP_SENDER_SECRET   Stellar secret seed of the funded sender (required)
 *   ANCHOR_CCTP_EVM_MINTER_KEY  EVM key that pays gas for the destination mint (required)
 *   EVM_RECIPIENT               0x recipient on the destination chain (required)
 *   AMOUNT                      USDC amount (default 1)
 *   IDEMPOTENCY_KEY             default testnet-send-<ISO date>; reuse to resume
 *   EVM_RPC_URL                 default https://sepolia.base.org
 *
 * stdout: CLI JSON (or BLOCKED JSON). stderr: human context.
 *
 * Usage: npm run testnet:send
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const REQUIRED_ENV = [
  'ANCHOR_CCTP_SENDER_SECRET',
  'ANCHOR_CCTP_EVM_MINTER_KEY',
  'EVM_RECIPIENT',
] as const;

const CLI_PATH = resolve(process.cwd(), 'packages/cli/dist/index.js');
const RECEIPT_PATH = 'docs/evidence/phase2/d2-outbound-testnet.md';

/** Names of required env vars that are unset or empty. Never returns values. */
export function missingEnv(env: NodeJS.ProcessEnv): string[] {
  return REQUIRED_ENV.filter((name) => !env[name]);
}

export interface SendReceipt {
  status?: string;
  burnTxHash: string;
  mintTxHash: string;
  [key: string]: unknown;
}

/** Parses the CLI stdout and requires both transaction hashes. */
export function parseReceipt(stdout: string): SendReceipt {
  const parsed = JSON.parse(stdout) as Record<string, unknown>;
  const burnTxHash = parsed.burnTxHash;
  const mintTxHash = parsed.mintTxHash;
  if (typeof burnTxHash !== 'string' || burnTxHash === '') {
    throw new Error('CLI output has no burnTxHash');
  }
  if (typeof mintTxHash !== 'string' || mintTxHash === '') {
    throw new Error('CLI output has no mintTxHash (was --mint applied and did it complete?)');
  }
  return { ...parsed, burnTxHash, mintTxHash };
}

/** Renders the evidence markdown from the CLI's JSON stdout. */
export function renderReceipt(stdout: string, date: string): string {
  const r = parseReceipt(stdout);
  return [
    '# D2 Outbound testnet receipt (Stellar testnet -> Base Sepolia)',
    '',
    `- **Date:** ${date}`,
    `- **Stellar burn tx:** \`${r.burnTxHash}\``,
    `- **EVM mint tx:** \`${r.mintTxHash}\``,
    `- **Stellar explorer:** https://stellar.expert/explorer/testnet/tx/${r.burnTxHash}`,
    `- **EVM explorer:** https://sepolia.basescan.org/tx/${r.mintTxHash}`,
    '',
    '## CLI output',
    '',
    '```json',
    stdout.trim(),
    '```',
    '',
  ].join('\n');
}

export function main(env: NodeJS.ProcessEnv = process.env): number {
  const missing = missingEnv(env);
  if (missing.length > 0) {
    process.stdout.write(JSON.stringify({ status: 'BLOCKED', missing }) + '\n');
    process.stderr.write(`[BLOCKED] Set ${missing.join(', ')} to run the testnet send (see .env.example).\n`);
    return 2;
  }

  const now = new Date();
  const args = [
    CLI_PATH,
    'send',
    '--amount', env.AMOUNT || '1',
    '--to-domain', '6',
    '--recipient', env.EVM_RECIPIENT as string,
    '--idempotency-key', env.IDEMPOTENCY_KEY || `testnet-send-${now.toISOString()}`,
    '--network', 'testnet',
    '--mint',
    '--rpc-url', env.EVM_RPC_URL || 'https://sepolia.base.org',
  ];
  process.stderr.write('[INFO] Running anchor-cctp send on testnet (burn, attest, mint)...\n');
  const res = spawnSync(process.execPath, args, { env, encoding: 'utf8' });
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.status !== 0) return res.status ?? 1;

  try {
    const md = renderReceipt(res.stdout, now.toISOString().slice(0, 10));
    mkdirSync(dirname(RECEIPT_PATH), { recursive: true });
    writeFileSync(RECEIPT_PATH, md, 'utf8');
    process.stderr.write(`[INFO] Receipt written to ${RECEIPT_PATH}\n`);
  } catch (err) {
    process.stderr.write(`[ERROR] ${String((err as Error).message)}\n`);
    return 1;
  }
  return 0;
}

if (/testnet-send\.[cm]?[jt]s$/.test(process.argv[1] ?? '')) {
  process.exit(main());
}
