import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_LIVE_ENV,
  missingLiveEnv,
  countSucceededDeliveries,
  renderE2eReport,
  runLocalHarness,
} from './e2e-phase2.js';

describe('e2e-phase2 script', () => {
  it('reports all required live env vars when unset', () => {
    const missing = missingLiveEnv({});
    assert.deepEqual(missing, [...REQUIRED_LIVE_ENV]);
  });

  it('returns empty missing list when required live env vars are present', () => {
    const env = {
      RELAY_URL: 'https://relay.anchorcctp.dev',
      RELAY_TOKEN: 'test-token',
      ANCHOR_CCTP_SENDER_SECRET: 'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      ANCHOR_CCTP_EVM_MINTER_KEY: '0x01',
      EVM_RECIPIENT: '0x1111111111111111111111111111111111111111',
      CIRCLE_TESTNET_BURN_TX: '0x2222222222222222222222222222222222222222222222222222222222222222',
    };
    assert.deepEqual(missingLiveEnv(env), []);
  });

  it('counts succeeded deliveries from delivery summaries', () => {
    const count = countSucceededDeliveries([
      { routeId: 'wh-1', direction: 'inbound', status: 'succeeded', statusCode: 200 },
      { routeId: 'sep-1', direction: 'inbound', status: 'succeeded', statusCode: 200 },
      { routeId: 'wh-1', direction: 'outbound', status: 'failed', statusCode: 500 },
      { routeId: 'wh-2', direction: 'outbound', status: 'succeeded', statusCode: 200 },
    ]);
    assert.equal(count, 3);
  });

  it('renders d4-e2e.md markdown with JSON delivery statuses matching plan_verify.sh', () => {
    const md = renderE2eReport({
      mode: 'live-testnet',
      date: '2026-12-22',
      inboundBurnTx: '0xburnin',
      inboundMintTx: 'stellar-mint-in',
      outboundBurnTx: 'stellar-burn-out',
      outboundMintTx: '0xmintout',
      memoText: 'inv-e2e-1',
      deliveries: [
        { routeId: 'webhook-primary', direction: 'inbound', status: 'succeeded', statusCode: 200 },
        { routeId: 'sep-callback', direction: 'inbound', status: 'succeeded', statusCode: 200 },
        { routeId: 'webhook-primary', direction: 'outbound', status: 'succeeded', statusCode: 200 },
        { routeId: 'webhook-audit', direction: 'outbound', status: 'succeeded', statusCode: 200 },
      ],
    });
    assert.match(md, /# D4 End-to-End Phase 2 Run/);
    assert.match(md, /inv-e2e-1/);
    assert.equal((md.match(/"status":\s*"succeeded"/g) ?? []).length, 4);
  });

  it('executes local in-process harness with >=4 signed deliveries (inbound webhooks+SEP, outbound webhooks)', async () => {
    const summary = await runLocalHarness();
    assert.equal(summary.mode, 'local-harness');
    assert.ok(countSucceededDeliveries(summary.deliveries) >= 4);
    assert.equal(summary.verifiedWebhookSignatures, 4);
    assert.equal(summary.verifiedSepCallbacks, 1);
  });
});
