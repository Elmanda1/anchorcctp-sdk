import { createRelay } from '../src/relay.js';
import type { DeliveryEntry } from '../src/types.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { startReceiver, type Receiver } from './support/receiver.js';

describe('Relay.subscribe', () => {
  let receiver: Receiver;
  afterEach(async () => {
    await receiver.close();
  });

  it('notifies a listener of each delivery entry the relay writes', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }] });
    const seen: DeliveryEntry[] = [];
    relay.subscribe((e) => seen.push(e));

    await relay.ingest(sampleTransfer());

    expect(seen.map((e) => e.status)).toEqual(['pending', 'delivered']);
  });

  it('notifies on redeliver', async () => {
    let status = 500;
    receiver = await startReceiver(() => ({ status }));
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], random: () => 0, scheduler: { setTimeout: () => () => undefined } });
    await relay.ingest(sampleTransfer());
    const id = relay.deliveries.list()[0]?.id ?? '';
    const prior = relay.deliveries.get(id);
    if (!prior) throw new Error('no delivery');
    relay.deliveries.record({ ...prior, status: 'dead' });
    status = 200;
    const seen: string[] = [];
    relay.subscribe((e) => seen.push(e.status));

    await relay.redeliver(id);

    expect(seen).toEqual(['pending', 'delivered']);
  });

  it('keeps delivering when a listener throws, and stops notifying after unsubscribe', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }] });
    relay.subscribe(() => {
      throw new Error('boom');
    });
    const seen: string[] = [];
    const off = relay.subscribe((e) => seen.push(e.status));

    await relay.ingest(sampleTransfer());
    expect(relay.deliveries.list()[0]?.status).toBe('delivered');
    expect(seen).toEqual(['pending', 'delivered']);

    off();
    await relay.ingest(sampleTransfer({ transferId: '0x' + 'cd'.repeat(32) }));
    expect(seen).toHaveLength(2);
  });
});
