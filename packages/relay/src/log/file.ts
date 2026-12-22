import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Logger } from '@anchor-cctp/core-sdk';
import type { DeliveryEntry, DeliveryLog, DeliveryStatus, SettledTransfer } from '../types.js';
import { validateSettledTransfer } from '../validate.js';

const STATUSES: readonly DeliveryStatus[] = ['pending', 'delivered', 'retrying', 'dead'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isStatus(v: unknown): v is DeliveryStatus {
  return STATUSES.some((s) => s === v);
}

/** Parses one log line into an entry; undefined when the line is not a well-formed state change. */
function parseEntry(raw: unknown): DeliveryEntry | undefined {
  if (!isRecord(raw)) return undefined;
  const { deliveryId, transferId, routeId, status, attempts, at, statusCode, error, nextAttemptAt } = raw;
  if (typeof deliveryId !== 'string' || typeof transferId !== 'string' || typeof routeId !== 'string') return undefined;
  if (!isStatus(status) || typeof attempts !== 'number' || typeof at !== 'string') return undefined;
  return {
    id: deliveryId,
    transferId,
    routeId,
    status,
    attempts,
    at,
    ...(typeof statusCode === 'number' && { statusCode }),
    ...(typeof error === 'string' && { error }),
    ...(typeof nextAttemptAt === 'string' && { nextAttemptAt }),
  };
}

/** Reads a JSONL file; calls `onLine` with each parsed line and `onBad` with the 1-based number of each unreadable one. */
function replay(path: string, onLine: (v: unknown) => boolean, onBad: (line: number) => void): void {
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    try {
      if (!onLine(JSON.parse(line))) onBad(i + 1);
    } catch {
      onBad(i + 1);
    }
  });
}

/** Appends `line` on its own line, first closing a torn last line so the new record is not glued to it. */
function appendLine(path: string, line: string): void {
  const prefix = existsSync(path) && !readFileSync(path, 'utf8').endsWith('\n') && readFileSync(path, 'utf8') !== '' ? '\n' : '';
  appendFileSync(path, `${prefix}${line}\n`);
}

/**
 * Append-only JSONL delivery log: one line per state change, replayed on construction (last line wins per delivery).
 * Entries hold only ids, status, counters, timestamps, the last HTTP status and a short error class. Transfer payloads,
 * needed to resume retries, go to the sibling `<path>.transfers` file. Neither file ever holds headers, URLs or secrets.
 */
export class FileDeliveryLog implements DeliveryLog {
  private readonly entries = new Map<string, DeliveryEntry>();
  private readonly transfers = new Map<string, SettledTransfer>();
  private readonly claims = new Map<string, string>();
  private readonly transfersPath: string;
  private readonly claimsPath: string;

  constructor(
    private readonly path: string,
    opts: { logger?: Logger } = {},
  ) {
    this.transfersPath = `${path}.transfers`;
    this.claimsPath = `${path}.claims`;
    mkdirSync(dirname(path), { recursive: true });
    const warn = (file: string) => (line: number) => {
      opts.logger?.warn('skipped an unreadable delivery log line', { file, line });
    };
    replay(
      path,
      (v) => {
        const entry = parseEntry(v);
        if (entry) this.entries.set(entry.id, entry);
        return entry !== undefined;
      },
      warn('deliveries'),
    );
    replay(
      this.transfersPath,
      (v) => {
        if (!isRecord(v) || typeof v.deliveryId !== 'string') return false;
        this.transfers.set(v.deliveryId, validateSettledTransfer(v.transfer));
        return true;
      },
      warn('transfers'),
    );
    replay(
      this.claimsPath,
      (v) => {
        if (!isRecord(v) || typeof v.anchorTransactionId !== 'string' || typeof v.transferId !== 'string') return false;
        if (!this.claims.has(v.anchorTransactionId)) this.claims.set(v.anchorTransactionId, v.transferId);
        return true;
      },
      warn('claims'),
    );
  }

  get(id: string): DeliveryEntry | undefined {
    return this.entries.get(id);
  }

  list(): DeliveryEntry[] {
    return [...this.entries.values()];
  }

  record(entry: DeliveryEntry): void {
    const { id, transferId, routeId, status, attempts, at, statusCode, error, nextAttemptAt } = entry;
    const line = { deliveryId: id, transferId, routeId, status, attempts, at, statusCode, error, nextAttemptAt };
    appendLine(this.path, JSON.stringify(line));
    this.entries.set(id, { ...entry });
  }

  saveTransfer(id: string, transfer: SettledTransfer): void {
    appendLine(this.transfersPath, JSON.stringify({ deliveryId: id, transfer }));
    this.transfers.set(id, transfer);
  }

  getTransfer(id: string): SettledTransfer | undefined {
    return this.transfers.get(id);
  }

  claimAnchorTransaction(anchorTransactionId: string, transferId: string): boolean {
    const holder = this.claims.get(anchorTransactionId);
    if (holder !== undefined) return holder === transferId;
    appendLine(this.claimsPath, JSON.stringify({ anchorTransactionId, transferId }));
    this.claims.set(anchorTransactionId, transferId);
    return true;
  }
}
