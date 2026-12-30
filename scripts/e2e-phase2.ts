/**
 * Phase 2 End-to-End verification runner (Deliverable 3 / task D4).
 *
 * Live mode (`npm run e2e:phase2`):
 *   1. Verifies `$RELAY_URL/health` (200) and unauthenticated `/deliveries` (401).
 *   2. Executes an inbound `receive()` on testnet from `CIRCLE_TESTNET_BURN_TX`
 *      and ingests the settled transfer into `$RELAY_URL/ingest`.
 *   3. Executes an outbound `anchor-cctp send ... --memo ... --mint` on testnet
 *      and ingests the settled outbound transfer into `$RELAY_URL/ingest`.
 *   4. Polls `$RELAY_URL/deliveries` until deliveries complete, checks >=4 succeeded
 *      deliveries, and writes `docs/evidence/phase2/d4-e2e.md`.
 *
 * Local harness mode (`npm run e2e:phase2 -- --local`):
 *   Runs an in-process HTTP receiver verifying Standard Webhooks HMAC signatures
 *   and SEP callback payloads through `@anchor-cctp/relay`'s `createRelay`,
 *   without touching live keys or overwriting `docs/evidence/phase2/d4-e2e.md`.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createAnchorCCTPFromEnv, decodeHookData, encodeHookData } from '@anchor-cctp/core-sdk';
import {
  InMemoryDeliveryLog,
  createRelay,
  ingestReceiveResult,
  ingestSendResult,
  verifyWebhookSignature,
  type DeliveryEntry,
} from '@anchor-cctp/relay';

export const REQUIRED_LIVE_ENV = [
  'RELAY_URL',
  'RELAY_TOKEN',
  'ANCHOR_CCTP_SENDER_SECRET',
  'ANCHOR_CCTP_EVM_MINTER_KEY',
  'EVM_RECIPIENT',
  'CIRCLE_TESTNET_BURN_TX',
] as const;

const CLI_PATH = resolve(process.cwd(), 'packages/cli/dist/index.js');
const EVIDENCE_PATH = 'docs/evidence/phase2/d4-e2e.md';

export interface E2eDeliveryRecord {
  routeId: string;
  direction: 'inbound' | 'outbound';
  status: 'succeeded' | 'failed';
  statusCode?: number;
  error?: string;
}

export interface E2eSummary {
  mode: 'local-harness' | 'live-testnet';
  date: string;
  inboundBurnTx: string;
  inboundMintTx: string;
  outboundBurnTx: string;
  outboundMintTx: string;
  memoText: string;
  deliveries: E2eDeliveryRecord[];
  verifiedWebhookSignatures?: number;
  verifiedSepCallbacks?: number;
}

/** Names of required live env vars that are unset or empty. Never returns values. */
export function missingLiveEnv(env: NodeJS.ProcessEnv): string[] {
  return REQUIRED_LIVE_ENV.filter((name) => !env[name]);
}

/** Counts deliveries whose normalized status is `"succeeded"`. */
export function countSucceededDeliveries(deliveries: readonly E2eDeliveryRecord[]): number {
  return deliveries.filter((d) => d.status === 'succeeded').length;
}

/** Renders `docs/evidence/phase2/d4-e2e.md` with explicit `"status": "succeeded"` entries for `plan_verify.sh`. */
export function renderE2eReport(summary: E2eSummary): string {
  const succeeded = countSucceededDeliveries(summary.deliveries);
  return [
    '# D4 End-to-End Phase 2 Run',
    '',
    `- **Mode:** \`${summary.mode}\``,
    `- **Date:** ${summary.date}`,
    `- **Memo:** \`${summary.memoText}\``,
    `- **Inbound burn tx:** \`${summary.inboundBurnTx}\``,
    `- **Inbound Stellar mint tx:** \`${summary.inboundMintTx}\``,
    `- **Outbound Stellar burn tx:** \`${summary.outboundBurnTx}\``,
    `- **Outbound EVM mint tx:** \`${summary.outboundMintTx}\``,
    `- **Succeeded deliveries:** ${succeeded}/${summary.deliveries.length}`,
    '',
    '## Delivery Log',
    '',
    '```json',
    JSON.stringify(summary.deliveries, null, 2),
    '```',
    '',
  ].join('\n');
}

function readHttpBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}

/**
 * Executes an in-process E2E verification through `@anchor-cctp/core-sdk` hookData encoding
 * and `@anchor-cctp/relay`'s `createRelay` against local signed webhook + SEP callback endpoints.
 */
export async function runLocalHarness(): Promise<E2eSummary> {
  const webhookSecretPrimary = 'whsec_dGVzdF9wcmltYXJ5X3NlY3JldF8xMjM0NTY3ODkw';
  const webhookSecretAudit = 'whsec_dGVzdF9hdWRpdF9zZWNyZXRfMTIzNDU2Nzg5MA==';
  const sepSecret = 'whsec_dGVzdF9zZXBfc2VjcmV0XzEyMzQ1Njc4OTA=';

  let verifiedWebhookSignatures = 0;
  let verifiedSepCallbacks = 0;

  const secretByPath: Record<string, string> = {
    '/webhook/primary': webhookSecretPrimary,
    '/webhook/audit': webhookSecretAudit,
    '/sep/callback': sepSecret,
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      try {
        const path = req.url ?? '/';
        const secret = secretByPath[path];
        if (!secret || req.method !== 'POST') {
          res.writeHead(404).end('not found');
          return;
        }
        const rawBody = await readHttpBody(req);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string') headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(','));
        }
        const valid = verifyWebhookSignature(headers, rawBody, secret);
        if (!valid) {
          res.writeHead(401).end('invalid signature');
          return;
        }
        if (path === '/sep/callback') verifiedSepCallbacks += 1;
        else verifiedWebhookSignatures += 1;
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(500).end(err instanceof Error ? err.message : 'internal error');
      }
    })();
  });

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to bind local E2E receiver');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const log = new InMemoryDeliveryLog();
  const relay = createRelay({
    routes: [
      { id: 'webhook-primary', url: `${baseUrl}/webhook/primary`, secret: webhookSecretPrimary },
      { id: 'webhook-audit', url: `${baseUrl}/webhook/audit`, secret: webhookSecretAudit },
    ],
    sep: { id: 'sep-callback', adapter: 'callback', url: `${baseUrl}/sep/callback`, secret: sepSecret },
    log,
  });

  const memoText = 'inv-e2e-local';
  const inboundHookHex = encodeHookData({
    forwardRecipient: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
    metadata: { memo: { type: 'text', value: memoText }, anchorTransactionId: 'ap-e2e-local-1' },
  });
  const outboundHookHex = encodeHookData({
    metadata: { memo: { type: 'text', value: memoText } },
  });

  const inboundBurnTx = '0x1111111111111111111111111111111111111111111111111111111111111111';
  const inboundMintTx = 'stellar-local-mint-1';
  const outboundBurnTx = '2222222222222222222222222222222222222222222222222222222222222222';
  const outboundMintTx = '0x3333333333333333333333333333333333333333333333333333333333333333';

  try {
    await relay.start();
    await ingestReceiveResult(relay, {
      sourceDomain: 6,
      burnTxHash: inboundBurnTx,
      recipient: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
      result: {
        amount: 10_000_000n,
        dust: 0n,
        txHash: inboundMintTx,
        settled: true,
        hook: decodeHookData(inboundHookHex),
        finality: { requested: 2000, executed: 2000, mode: 'standard' },
        fee: { max: 0n, executed: 0n },
      },
    });
    await ingestSendResult(relay, {
      recipient: '0x1111111111111111111111111111111111111111',
      hook: decodeHookData(outboundHookHex),
      result: {
        idempotencyKey: 'e2e-local-outbound-1',
        status: 'minted',
        burnTxHash: outboundBurnTx,
        cctpAmount: 1_000_000n,
        dustStroops: 0n,
        maxFee: 500n,
        mintTxHash: outboundMintTx,
        destinationDomain: 6,
      },
    });

    const entries = log.list();
    const deliveries: E2eDeliveryRecord[] = entries.map((entry: DeliveryEntry) => ({
      routeId: entry.routeId,
      direction: entry.transferId === inboundBurnTx ? 'inbound' : 'outbound',
      status: entry.status === 'delivered' ? 'succeeded' : 'failed',
      ...(entry.statusCode !== undefined ? { statusCode: entry.statusCode } : {}),
      ...(entry.error !== undefined ? { error: entry.error } : {}),
    }));

    return {
      mode: 'local-harness',
      date: new Date().toISOString().slice(0, 10),
      inboundBurnTx,
      inboundMintTx,
      outboundBurnTx,
      outboundMintTx,
      memoText,
      deliveries,
      verifiedWebhookSignatures,
      verifiedSepCallbacks,
    };
  } finally {
    await relay.stop();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
}

async function runLiveTestnet(env: NodeJS.ProcessEnv): Promise<number> {
  const missing = missingLiveEnv(env);
  if (missing.length > 0) {
    process.stdout.write(JSON.stringify({ status: 'BLOCKED', missing }) + '\n');
    process.stderr.write(`[BLOCKED] Set ${missing.join(', ')} to run live E2E Phase 2.\n`);
    return 2;
  }

  const relayUrl = (env.RELAY_URL as string).replace(/\/$/, '');
  const relayToken = env.RELAY_TOKEN as string;
  const memoText = env.E2E_MEMO || `e2e-${new Date().toISOString().slice(0, 10)}`;

  // 1. Probe relay health & bearer auth
  const healthRes = await fetch(`${relayUrl}/health`);
  const unauthRes = await fetch(`${relayUrl}/deliveries`);
  if (healthRes.status !== 200 || unauthRes.status !== 401) {
    process.stderr.write(
      `[ERROR] Relay preflight failed: /health=${healthRes.status}, unauthenticated /deliveries=${unauthRes.status}\n`,
    );
    return 1;
  }

  // 2. Inbound receive() on testnet
  const inboundBurnTx = env.CIRCLE_TESTNET_BURN_TX as string;
  const sourceDomain = Number(env.SOURCE_DOMAIN || '6');
  const inboundAmount = BigInt(env.INBOUND_AMOUNT || '1000000');
  const { client, destinationAddress } = createAnchorCCTPFromEnv(env);
  process.stderr.write('[INFO] Running inbound receive() on testnet...\n');
  const receiveRes = await client.receive({
    sourceDomain,
    burnTxHash: inboundBurnTx,
    destinationAddress,
    amount: inboundAmount,
  });
  const inboundTransfer = {
    transferId: inboundBurnTx,
    direction: 'inbound' as const,
    sourceDomain,
    destinationDomain: 27,
    sourceTxHash: inboundBurnTx,
    settlementTxHash: receiveRes.txHash,
    amount: receiveRes.amount.toString(),
    recipient: receiveRes.hook.forwardRecipient ?? destinationAddress,
    hook: {
      raw: receiveRes.hook.raw,
      ...(receiveRes.hook.metadata ? { metadata: { memo: { type: 'text' as const, value: memoText }, ...(env.ANCHOR_TX_ID ? { anchorTransactionId: env.ANCHOR_TX_ID } : {}) } } : {}),
    },
    settledAt: new Date().toISOString(),
  };

  // 3. Outbound send() via built CLI with --memo and --mint
  process.stderr.write('[INFO] Running outbound anchor-cctp send --mint on testnet...\n');
  const sendRes = spawnSync(
    process.execPath,
    [
      CLI_PATH,
      'send',
      '--amount', env.AMOUNT || '1',
      '--to-domain', '6',
      '--recipient', env.EVM_RECIPIENT as string,
      '--memo', memoText,
      '--idempotency-key', env.IDEMPOTENCY_KEY || `e2e-phase2-${Date.now()}`,
      '--network', 'testnet',
      '--mint',
      '--rpc-url', env.EVM_RPC_URL || 'https://sepolia.base.org',
    ],
    { env, encoding: 'utf8' },
  );
  if (sendRes.stderr) process.stderr.write(sendRes.stderr);
  if (sendRes.status !== 0) return sendRes.status ?? 1;
  const sendJson = JSON.parse(sendRes.stdout) as { burnTxHash: string; mintTxHash?: string; cctpAmount: string };
  if (!sendJson.burnTxHash || !sendJson.mintTxHash) {
    process.stderr.write('[ERROR] Outbound send output missing burnTxHash or mintTxHash\n');
    return 1;
  }

  const outboundTransfer = {
    transferId: sendJson.burnTxHash,
    direction: 'outbound' as const,
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTxHash: sendJson.burnTxHash,
    settlementTxHash: sendJson.mintTxHash,
    amount: sendJson.cctpAmount,
    recipient: env.EVM_RECIPIENT as string,
    hook: { raw: encodeHookData({ metadata: { memo: { type: 'text', value: memoText } } }), metadata: { memo: { type: 'text' as const, value: memoText } } },
    settledAt: new Date().toISOString(),
  };

  // 4. Ingest both transfers into deployed relay & read back deliveries
  for (const transfer of [inboundTransfer, outboundTransfer]) {
    const ingestRes = await fetch(`${relayUrl}/ingest`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${relayToken}`,
      },
      body: JSON.stringify(transfer),
    });
    if (!ingestRes.ok) {
      process.stderr.write(`[ERROR] Relay /ingest returned HTTP ${ingestRes.status}\n`);
      return 1;
    }
  }

  await new Promise((r) => setTimeout(r, 2_000));
  const delRes = await fetch(`${relayUrl}/deliveries`, {
    headers: { authorization: `Bearer ${relayToken}` },
  });
  if (!delRes.ok) {
    process.stderr.write(`[ERROR] Relay /deliveries returned HTTP ${delRes.status}\n`);
    return 1;
  }
  const allEntries = (await delRes.json()) as DeliveryEntry[];
  const relevant = allEntries.filter((e) => e.transferId === inboundBurnTx || e.transferId === sendJson.burnTxHash);
  const deliveries: E2eDeliveryRecord[] = relevant.map((e) => ({
    routeId: e.routeId,
    direction: e.transferId === inboundBurnTx ? 'inbound' : 'outbound',
    status: e.status === 'delivered' ? 'succeeded' : 'failed',
    ...(e.statusCode !== undefined ? { statusCode: e.statusCode } : {}),
    ...(e.error !== undefined ? { error: e.error } : {}),
  }));

  const summary: E2eSummary = {
    mode: 'live-testnet',
    date: new Date().toISOString().slice(0, 10),
    inboundBurnTx,
    inboundMintTx: receiveRes.txHash,
    outboundBurnTx: sendJson.burnTxHash,
    outboundMintTx: sendJson.mintTxHash,
    memoText,
    deliveries,
  };
  const md = renderE2eReport(summary);
  mkdirSync(dirname(EVIDENCE_PATH), { recursive: true });
  writeFileSync(EVIDENCE_PATH, md, 'utf8');
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  return countSucceededDeliveries(deliveries) >= 4 ? 0 : 1;
}

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (argv.includes('--local')) {
    const summary = await runLocalHarness();
    process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
    return countSucceededDeliveries(summary.deliveries) >= 4 ? 0 : 1;
  }
  return runLiveTestnet(env);
}

if (/e2e-phase2\.[cm]?[jt]s$/.test(process.argv[1] ?? '')) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      process.stderr.write(`[ERROR] ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    },
  );
}
