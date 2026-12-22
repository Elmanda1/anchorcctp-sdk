import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRelay } from '../src/relay.js';
import { validateSettledTransfer, InvalidSettledTransferError } from '../src/validate.js';
import { sampleTransfer } from './support/fixtures.js';

describe('validateSettledTransfer', () => {
  it('accepts a well-formed transfer', () => {
    expect(validateSettledTransfer(sampleTransfer())).toEqual(sampleTransfer());
  });

  it('accepts every metadata field', () => {
    const t = sampleTransfer({
      hook: { raw: '0x01', metadata: { memo: { type: 'hash', value: '0xff' }, anchorTransactionId: 'tx-1', routeId: 'main', opaque: '0x00' } },
    });
    expect(validateSettledTransfer(t)).toEqual(t);
    for (const type of ['text', 'id'] as const) {
      const m = sampleTransfer({ hook: { raw: '0x', metadata: { memo: { type, value: '7' } } } });
      expect(validateSettledTransfer(m)).toEqual(m);
    }
  });

  it.each([
    ['not an object', 'nope', 'transfer'],
    ['zero amount', { amount: '0' }, 'amount'],
    ['negative amount', { amount: '-1' }, 'amount'],
    ['float amount', { amount: '1.5' }, 'amount'],
    ['numeric amount', { amount: 5 }, 'amount'],
    ['bad direction', { direction: 'sideways' }, 'direction'],
    ['fractional domain', { sourceDomain: 1.5 }, 'sourceDomain'],
    ['negative domain', { destinationDomain: -1 }, 'destinationDomain'],
    ['empty transferId', { transferId: '' }, 'transferId'],
    ['bad hook raw', { hook: { raw: 'zz' } }, 'hook.raw'],
    ['bad settledAt', { settledAt: 'yesterday' }, 'settledAt'],
    ['unknown field', { extra: 1 }, 'extra'],
    ['bad memo type', { hook: { raw: '0x', metadata: { memo: { type: 'x', value: '1' } } } }, 'hook.metadata.memo.type'],
    ['unknown metadata field', { hook: { raw: '0x', metadata: { nope: 1 } } }, 'hook.metadata.nope'],
    ['non-object hook', { hook: 'x' }, 'hook'],
    ['non-object metadata', { hook: { raw: '0x', metadata: 'x' } }, 'hook.metadata'],
    ['non-object memo', { hook: { raw: '0x', metadata: { memo: 'x' } } }, 'hook.metadata.memo'],
    ['empty anchorTransactionId', { hook: { raw: '0x', metadata: { anchorTransactionId: '' } } }, 'hook.metadata.anchorTransactionId'],
    ['bad opaque', { hook: { raw: '0x', metadata: { opaque: 'abc' } } }, 'hook.metadata.opaque'],
  ])('rejects %s naming the field', (_n, patch, field) => {
    const input = typeof patch === 'string' ? patch : { ...sampleTransfer(), ...patch };
    let err: unknown;
    try {
      validateSettledTransfer(input);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(InvalidSettledTransferError);
    expect((err as InvalidSettledTransferError).field).toBe(field);
    expect((err as Error).message).toContain(field);
  });

  it('is described by a draft 2020-12 JSON schema listing the same fields', () => {
    const schema = JSON.parse(readFileSync(join(__dirname, '..', 'schemas', 'settled-transfer.v1.json'), 'utf8')) as {
      $schema: string;
      required: string[];
      additionalProperties: boolean;
      properties: Record<string, unknown>;
    };
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.additionalProperties).toBe(false);
    expect([...schema.required].sort()).toEqual(Object.keys(sampleTransfer()).sort());
    expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(sampleTransfer()).sort());
  });
});

describe('Relay.ingest signature', () => {
  it('only accepts a SettledTransfer at compile time and still validates at runtime', async () => {
    const relay = createRelay({ routes: [] });
    // @ts-expect-error a string is not a SettledTransfer
    await expect(relay.ingest('nope')).rejects.toBeInstanceOf(InvalidSettledTransferError);
  });
});
