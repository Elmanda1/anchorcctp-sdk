import type { SettledTransfer, WireHookMetadata, WireMemo } from './types.js';

/** Raised at the ingest boundary; `field` is the dotted path of the first offending field. */
export class InvalidSettledTransferError extends Error {
  constructor(
    readonly field: string,
    reason: string,
  ) {
    super(`Invalid SettledTransfer: "${field}" ${reason}. See schemas/settled-transfer.v1.json.`);
    this.name = 'InvalidSettledTransferError';
  }
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function exact(o: Obj, allowed: readonly string[], path: string): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) throw new InvalidSettledTransferError(path ? `${path}.${k}` : k, 'is not a known field');
  }
}

function str(o: Obj, k: string, path: string, re?: RegExp): string {
  const v = o[k];
  const field = path ? `${path}.${k}` : k;
  if (typeof v !== 'string' || v.length === 0 || v.length > 512) throw new InvalidSettledTransferError(field, 'must be a non-empty string');
  if (re && !re.test(v)) throw new InvalidSettledTransferError(field, 'has an invalid format');
  return v;
}

function domain(o: Obj, k: string): number {
  const v = o[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new InvalidSettledTransferError(k, 'must be a non-negative integer');
  return v;
}

const HEX = /^0x(?:[0-9a-fA-F]{2})*$/;

function memo(v: unknown): WireMemo {
  const p = 'hook.metadata.memo';
  if (!isObj(v)) throw new InvalidSettledTransferError(p, 'must be an object');
  exact(v, ['type', 'value'], p);
  const value = str(v, 'value', p);
  switch (v.type) {
    case 'text':
      return { type: 'text', value };
    case 'id':
      return { type: 'id', value };
    case 'hash':
      return { type: 'hash', value };
    default:
      throw new InvalidSettledTransferError(`${p}.type`, 'must be "text", "id" or "hash"');
  }
}

function metadata(v: unknown): WireHookMetadata {
  const p = 'hook.metadata';
  if (!isObj(v)) throw new InvalidSettledTransferError(p, 'must be an object');
  exact(v, ['memo', 'anchorTransactionId', 'routeId', 'opaque'], p);
  const out: WireHookMetadata = {};
  if (v.memo !== undefined) out.memo = memo(v.memo);
  if (v.anchorTransactionId !== undefined) out.anchorTransactionId = str(v, 'anchorTransactionId', p);
  if (v.routeId !== undefined) out.routeId = str(v, 'routeId', p);
  if (v.opaque !== undefined) out.opaque = str(v, 'opaque', p, HEX);
  return out;
}

/** Parses untrusted input into a `SettledTransfer` or throws `InvalidSettledTransferError`. Unknown fields are rejected. */
export function validateSettledTransfer(input: unknown): SettledTransfer {
  if (!isObj(input)) throw new InvalidSettledTransferError('transfer', 'must be an object');
  exact(input, ['transferId', 'direction', 'sourceDomain', 'destinationDomain', 'sourceTxHash', 'settlementTxHash', 'amount', 'recipient', 'hook', 'settledAt'], '');
  const direction = input.direction;
  if (direction !== 'inbound' && direction !== 'outbound') throw new InvalidSettledTransferError('direction', 'must be "inbound" or "outbound"');
  const hook = input.hook;
  if (!isObj(hook)) throw new InvalidSettledTransferError('hook', 'must be an object');
  exact(hook, ['metadata', 'raw'], 'hook');
  const settledAt = str(input, 'settledAt', '');
  if (Number.isNaN(Date.parse(settledAt))) throw new InvalidSettledTransferError('settledAt', 'must be an ISO-8601 timestamp');
  return {
    transferId: str(input, 'transferId', ''),
    direction,
    sourceDomain: domain(input, 'sourceDomain'),
    destinationDomain: domain(input, 'destinationDomain'),
    sourceTxHash: str(input, 'sourceTxHash', ''),
    settlementTxHash: str(input, 'settlementTxHash', ''),
    amount: str(input, 'amount', '', /^[1-9]\d{0,77}$/),
    recipient: str(input, 'recipient', ''),
    hook: hook.metadata === undefined ? { raw: str(hook, 'raw', 'hook', HEX) } : { raw: str(hook, 'raw', 'hook', HEX), metadata: metadata(hook.metadata) },
    settledAt,
  };
}
