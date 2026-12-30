import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Logger } from '@anchor-cctp/core-sdk';
import { scValToNative, xdr } from '@stellar/stellar-sdk';
import type { Relay } from '../relay.js';
import { defaultScheduler } from '../scheduler.js';
import type { Scheduler, SettledTransfer } from '../types.js';
import { InvalidSettledTransferError } from '../validate.js';

/** CCTP domain id of Stellar. */
const STELLAR_DOMAIN = 27;
const EVENT_TOPIC = 'mint_and_forward';

/** A decoded `mint_and_forward` event of the CCTP forwarder contract (topic `mint_and_forward`, value `{amount, forward_recipient, token}`). */
export interface ForwarderMint {
  /** Soroban RPC event id, also its pagination cursor. */
  id: string;
  /** The mint transaction. */
  txHash: string;
  ledgerClosedAt: string;
  /** 7-decimal stroops. */
  amount: bigint;
  forwardRecipient: string;
  token: string;
}

/**
 * What the event does not carry: the burn it settled. The caller supplies it (for example from Iris or the burn tx).
 * `undefined` means the event is not a transfer to relay; throwing means "try again on the next poll".
 */
export interface ResolvedTransfer {
  /** Must equal the other sources' id for the same burn (the burn tx hash) so the deliveries dedupe. */
  transferId: string;
  sourceTxHash: string;
  sourceDomain: number;
  hook?: SettledTransfer['hook'];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function decodeEvent(raw: unknown): ForwarderMint | undefined {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.txHash !== 'string' || typeof raw.ledgerClosedAt !== 'string' || typeof raw.value !== 'string') return undefined;
  const [topic] = Array.isArray(raw.topic) ? (raw.topic as unknown[]) : [];
  if (typeof topic !== 'string') return undefined;
  try {
    if (scValToNative(xdr.ScVal.fromXDR(topic, 'base64')) !== EVENT_TOPIC) return undefined;
    const value: unknown = scValToNative(xdr.ScVal.fromXDR(raw.value, 'base64'));
    if (!isObj(value) || typeof value.amount !== 'bigint' || typeof value.forward_recipient !== 'string' || typeof value.token !== 'string') return undefined;
    return { id: raw.id, txHash: raw.txHash, ledgerClosedAt: raw.ledgerClosedAt, amount: value.amount, forwardRecipient: value.forward_recipient, token: value.token };
  } catch {
    return undefined;
  }
}

/** Decodes Soroban RPC `getEvents` events, dropping any that are not a well-formed `mint_and_forward`. */
export function parseForwarderEvents(events: readonly unknown[]): ForwarderMint[] {
  return events.flatMap((e) => decodeEvent(e) ?? []);
}

export interface ForwarderSourceOptions {
  rpcUrl: string;
  /** The forwarder contract id (C...). */
  contractId: string;
  /** JSON file holding the last processed event id; written atomically so a restart resumes after it. */
  cursorFile: string;
  relay: Pick<Relay, 'ingest'>;
  resolveTransfer(event: ForwarderMint): Promise<ResolvedTransfer | undefined>;
  /** First ledger to read when there is no cursor yet; defaults to the latest ledger (history is not replayed). */
  startLedger?: number;
  /** Events per request, default 100. */
  limit?: number;
  pollIntervalMs?: number;
  logger?: Logger;
  fetch?: typeof fetch;
  scheduler?: Scheduler;
}

export interface ForwarderSource {
  /** Reads every new event once and relays it. Resolves to the number relayed; never rejects. */
  pollOnce(): Promise<number>;
  start(): void;
  stop(): void;
}

function readCursor(file: string, logger?: Logger): string | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (isObj(parsed) && typeof parsed.cursor === 'string' && parsed.cursor !== '') return parsed.cursor;
  } catch {
    // fall through to the warning
  }
  logger?.warn('forwarder cursor file is corrupt; starting from startLedger', { cursorFile: file });
  return undefined;
}

function writeCursor(file: string, cursor: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ cursor }), { mode: 0o600 });
  renameSync(tmp, file);
}

/** Polls Soroban RPC `getEvents` for the forwarder contract and relays each `mint_and_forward` as an inbound transfer. */
export function createForwarderSource(opts: ForwarderSourceOptions): ForwarderSource {
  const fetchFn = opts.fetch ?? fetch;
  const scheduler = opts.scheduler ?? defaultScheduler;
  const limit = opts.limit ?? 100;
  const interval = opts.pollIntervalMs ?? 10_000;
  const filters = [{ type: 'contract', contractIds: [opts.contractId] }];
  let cancel: (() => void) | undefined;
  let running = false;

  async function rpc(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await fetchFn(opts.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Soroban RPC ${method} returned HTTP ${String(res.status)}`);
    const body: unknown = await res.json();
    if (!isObj(body) || !isObj(body.result)) throw new Error(`Soroban RPC ${method} returned no result`);
    return body.result;
  }

  async function startLedger(): Promise<number> {
    if (opts.startLedger !== undefined) return opts.startLedger;
    const latest = (await rpc('getLatestLedger', {})).sequence;
    if (typeof latest !== 'number') throw new Error('Soroban RPC getLatestLedger returned no sequence');
    return latest;
  }

  async function relayEvent(event: ForwarderMint): Promise<boolean> {
    const resolved = await opts.resolveTransfer(event);
    if (!resolved) {
      opts.logger?.warn('forwarder event skipped: no burn resolved for it', { eventId: event.id, txHash: event.txHash });
      return false;
    }
    try {
      await opts.relay.ingest({
        transferId: resolved.transferId,
        direction: 'inbound',
        sourceDomain: resolved.sourceDomain,
        destinationDomain: STELLAR_DOMAIN,
        sourceTxHash: resolved.sourceTxHash,
        settlementTxHash: event.txHash,
        amount: event.amount.toString(),
        recipient: event.forwardRecipient,
        hook: resolved.hook ?? { raw: '0x' },
        settledAt: event.ledgerClosedAt,
      });
      return true;
    } catch (e) {
      // Anything else (a failed log write) must keep the cursor before this event, or the transfer is lost.
      if (!(e instanceof InvalidSettledTransferError)) throw e;
      opts.logger?.warn('forwarder event skipped: not a valid transfer', { eventId: event.id, error: e.message });
      return false;
    }
  }

  async function pollOnce(): Promise<number> {
    let relayed = 0;
    try {
      let cursor = readCursor(opts.cursorFile, opts.logger);
      for (;;) {
        const pagination = cursor === undefined ? { limit } : { cursor, limit };
        const params = cursor === undefined ? { startLedger: await startLedger(), filters, pagination } : { filters, pagination };
        const result = await rpc('getEvents', params);
        const events = Array.isArray(result.events) ? (result.events as unknown[]) : undefined;
        if (!events || typeof result.cursor !== 'string') throw new Error('Soroban RPC getEvents returned a malformed result');
        for (const raw of events) {
          const event = decodeEvent(raw);
          if (event && (await relayEvent(event))) relayed += 1;
          // A resolver or delivery-log write that throws leaves the cursor before this event, so it is retried on the next poll.
          if (isObj(raw) && typeof raw.id === 'string') {
            cursor = raw.id;
            writeCursor(opts.cursorFile, cursor);
          }
        }
        if (events.length === 0 || result.cursor !== cursor) {
          cursor = result.cursor;
          writeCursor(opts.cursorFile, cursor);
        }
        if (events.length < limit) return relayed;
      }
    } catch (e) {
      opts.logger?.warn('forwarder poll failed; will retry', { error: e instanceof Error ? e.message : 'unknown' });
      return relayed;
    }
  }

  function schedule(delayMs: number): void {
    cancel = scheduler.setTimeout(() => {
      void pollOnce().then(() => {
        if (running) schedule(interval);
      });
    }, delayMs);
  }

  return {
    pollOnce,
    start() {
      if (running) return;
      running = true;
      schedule(0);
    },
    stop() {
      running = false;
      cancel?.();
    },
  };
}
