import * as api from '../src/index.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('@anchor-cctp/relay package manifest', () => {
  const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as {
    name: string;
    bin: Record<string, string>;
    dependencies: Record<string, string>;
  };

  it('exposes the anchor-cctp-relay binary from dist/bin.js', () => {
    expect(pkg.name).toBe('@anchor-cctp/relay');
    expect(pkg.bin['anchor-cctp-relay']).toBe('./dist/bin.js');
  });

  it('depends on core only among workspace packages', () => {
    const internal = Object.keys(pkg.dependencies).filter((d) => d.startsWith('@anchor-cctp/'));
    expect(internal).toEqual(['@anchor-cctp/core-sdk']);
  });
});

describe('public API', () => {
  it('exports the documented entry points', () => {
    expect(Object.keys(api).sort()).toEqual([
      'FileDeliveryLog',
      'InMemoryDeliveryLog',
      'InvalidSettledTransferError',
      'NormalizeError',
      'RelayConfigError',
      'createForwarderSource',
      'createRelay',
      'createRelayServer',
      'deliveryIdFor',
      'ingestReceiveResult',
      'ingestSendResult',
      'parseForwarderEvents',
      'parseRelayConfig',
      'parseRelayFile',
      'route',
      'signWebhook',
      'toSettledTransfer',
      'validateSettledTransfer',
      'verifyWebhookSignature',
      'watchCore',
    ]);
  });
});
