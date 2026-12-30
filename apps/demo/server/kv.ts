// apps/demo/server/kv.ts
// KV-backed stores for the serverless receive handlers, plus their in-memory twins.
// Framework-free: the handlers depend only on these interfaces, so serve.ts (local,
// in-memory + FileReplayStore) and Vercel (Upstash Redis) swap implementations.
// ponytail: server-only module — never bundled for browser.

import { Networks } from '@stellar/stellar-sdk';
import { Redis } from '@upstash/redis';
import type {
  AnchorCCTP,
  IReplayStoreAdapter,
  SettlementRecord,
  SorobanTransport,
  TransferFee,
} from '@anchor-cctp/core-sdk';
import type { WireHookMetadata } from '@anchor-cctp/relay';
import {
  ReplayStoreError,
  createAnchorCCTPFromEnv,
  encodeSettlementRecord,
  decodeSettlementRecord,
} from '@anchor-cctp/core-sdk';

// ─── Constants ───────────────────────────────────────────────────────────────

/** Intent lifetime. An expired intent must never re-enable a mint — the replay record outlives it. */
export const INTENT_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * Single-flight lock TTL: a crashed invocation cannot wedge a hash forever. Matches the
 * function limit (vercel.json maxDuration) so the lock cannot lapse under a live settle.
 */
export const SETTLE_LOCK_TTL_MS = 300_000;
/** Same rule for a send submit, whose function limit is 60s. */
export const SEND_LOCK_TTL_MS = 60_000;
/** Server-side "did we get Fast?" window; the client renders it, never computes it. */
export const DEFAULT_FAST_WINDOW_MS = 90_000;
/** Iris fee-route cache window. */
export const FEE_CACHE_TTL_MS = 60 * 60 * 1000;
/**
 * Attestation poll budget for the settle path. Attestation is hot by the time the
 * client calls settle, so a tight budget (10 attempts, ~60s worst case) keeps one
 * Hobby invocation far inside its 300s ceiling; beyond it the client keeps polling.
 */
export const SETTLE_MAX_RETRIES = 10;

const BUCKET_WINDOW_MS = 60_000;
const BUCKET_LIMITS = { status: 60, initiate: 20, settle: 5 } as const;

// ─── Types ───────────────────────────────────────────────────────────────────

export type TransferModeName = 'fast' | 'standard';
export type BucketName = keyof typeof BUCKET_LIMITS;

/** KV intent: hash bound to address + amount + mode at first write (first-claimer wins). */
export interface StoredIntent {
  intentId: string;
  burnTxHash: string;
  address: string;
  /** Base-6 USDC amount as a string (bigint-safe in KV). */
  amount: string;
  sourceDomain: number;
  transferMode: TransferModeName;
  /** Base-6 max fee the user approved, as a string. */
  maxFee?: string;
  /** Server clock (ms epoch). `elapsedMs`/`degraded` derive from this, never a client value. */
  createdAt: number;
}

export interface IntentStore {
  put(intent: StoredIntent): Promise<StoredIntent>;
  get(intentId: string, burnTxHash: string): Promise<StoredIntent | null>;
  find(burnTxHash: string, address: string, amount: string): Promise<StoredIntent | null>;
  /** Legacy `createIntentStore` binding: hash+address+amount → intent, without a full record. */
  record(burnTxHash: string, address: string, amount: string): Promise<void>;
  has(burnTxHash: string, address: string, amount: string): Promise<boolean>;
}

/**
 * Outbound (Stellar -> Base) send intent. The server never signs: it stores the plan
 * fields and the hash of the assembled transaction it handed to the wallet, so a
 * submitted envelope can be proven to be that exact transaction plus signatures.
 */
export interface SendIntent {
  intentId: string;
  sourceAccount: string;
  /** Stellar 7-dp amount in stroops, decimal string. */
  amountStroops: string;
  destinationDomain: number;
  /** 0x + 40 hex EVM address as supplied. */
  mintRecipient: string;
  memo?: string;
  /** Base-6 max fee fixed at initiate, decimal string. */
  maxFee: string;
  step: 'approve' | 'burn' | 'attesting';
  /** Signature-independent hash (hex) of the assembled tx awaiting a signature. */
  assembledHash: string;
  burnTxHash?: string;
  createdAt: number;
}

export interface SendIntentStore {
  put(intent: SendIntent): Promise<void>;
  get(intentId: string): Promise<SendIntent | null>;
  findByBurn(burnTxHash: string): Promise<SendIntent | null>;
}

export class MemorySendIntentStore implements SendIntentStore {
  private readonly intents = new Map<string, SendIntent>();
  private readonly clock: () => number;

  constructor(opts: { now?: () => number } = {}) {
    this.clock = opts.now ?? (() => Date.now());
  }

  private live(intent: SendIntent | undefined): SendIntent | null {
    return intent && intent.createdAt + INTENT_TTL_MS > this.clock() ? intent : null;
  }

  put(intent: SendIntent): Promise<void> {
    this.intents.set(intent.intentId, { ...intent });
    return Promise.resolve();
  }

  get(intentId: string): Promise<SendIntent | null> {
    return Promise.resolve(this.live(this.intents.get(intentId)));
  }

  findByBurn(burnTxHash: string): Promise<SendIntent | null> {
    const wanted = burnTxHash.toLowerCase();
    for (const intent of this.intents.values()) {
      if (intent.burnTxHash?.toLowerCase() === wanted) return Promise.resolve(this.live(intent));
    }
    return Promise.resolve(null);
  }
}

export class KvSendIntentStore implements SendIntentStore {
  constructor(private readonly redis: RedisLike) {}

  private ttl(): number {
    return Math.ceil(INTENT_TTL_MS / 1000);
  }

  async put(intent: SendIntent): Promise<void> {
    await this.redis.set(`sendintent:${intent.intentId}`, JSON.stringify(intent), { ex: this.ttl() });
    if (intent.burnTxHash) {
      await this.redis.set(`sendintent:burn:${intent.burnTxHash.toLowerCase()}`, intent.intentId, {
        ex: this.ttl(),
      });
    }
  }

  async get(intentId: string): Promise<SendIntent | null> {
    const raw = await this.redis.get(`sendintent:${intentId}`);
    if (typeof raw !== 'string' || raw.length === 0) return null;
    try {
      const obj = JSON.parse(raw) as SendIntent | null;
      return typeof obj?.intentId === 'string' ? obj : null;
    } catch {
      return null;
    }
  }

  async findByBurn(burnTxHash: string): Promise<SendIntent | null> {
    const id = await this.redis.get(`sendintent:burn:${burnTxHash.toLowerCase()}`);
    return typeof id === 'string' && id.length > 0 ? this.get(id) : null;
  }
}

/** Most recent verified relay deliveries the demo sink keeps. */
export const RELAY_SINK_CAP = 50;

/** The settled transfer as the Relay panel needs it: the raw hook bytes are dropped. */
export interface RelayTransferView {
  transferId: string;
  direction: 'inbound' | 'outbound';
  sourceDomain: number;
  destinationDomain: number;
  sourceTxHash: string;
  settlementTxHash: string;
  /** Smallest unit, decimal string. */
  amount: string;
  recipient: string;
  hook: { metadata?: WireHookMetadata };
  settledAt: string;
}

/** One webhook that passed signature verification and shape validation. */
export interface RelayDelivery {
  webhookId: string;
  /** ISO-8601 UTC. */
  receivedAt: string;
  verified: true;
  transfer: RelayTransferView;
}

export interface RelaySinkStore {
  /** Stores a delivery; false (and no change) when its webhookId is already held. */
  add(delivery: RelayDelivery): Promise<boolean>;
  /** The most recent deliveries, newest first, at most {@link RELAY_SINK_CAP}. */
  list(): Promise<RelayDelivery[]>;
}

export class MemoryRelaySinkStore implements RelaySinkStore {
  private items: RelayDelivery[] = [];

  add(delivery: RelayDelivery): Promise<boolean> {
    if (this.items.some((d) => d.webhookId === delivery.webhookId)) return Promise.resolve(false);
    this.items = [delivery, ...this.items].slice(0, RELAY_SINK_CAP);
    return Promise.resolve(true);
  }

  list(): Promise<RelayDelivery[]> {
    return Promise.resolve([...this.items]);
  }
}

const RELAY_SINK_LIST_KEY = 'relaysink:deliveries';
const RELAY_SINK_SEEN_TTL_S = 24 * 60 * 60;

/** Newest-first Redis list capped with LTRIM; a 24 h SET NX marker per webhook-id dedupes redeliveries. */
export class KvRelaySinkStore implements RelaySinkStore {
  constructor(private readonly redis: RedisLike) {}

  async add(delivery: RelayDelivery): Promise<boolean> {
    const redis = this.redis;
    if (!redis.lpush || !redis.ltrim) throw new Error('KvRelaySinkStore requires an LPUSH/LTRIM-capable client');
    const first = await redis.set(`relaysink:seen:${delivery.webhookId}`, '1', {
      nx: true,
      ex: RELAY_SINK_SEEN_TTL_S,
    });
    if (first === null) return false;
    await redis.lpush(RELAY_SINK_LIST_KEY, JSON.stringify(delivery));
    await redis.ltrim(RELAY_SINK_LIST_KEY, 0, RELAY_SINK_CAP - 1);
    return true;
  }

  async list(): Promise<RelayDelivery[]> {
    if (!this.redis.lrange) throw new Error('KvRelaySinkStore requires an LRANGE-capable client');
    const raw = await this.redis.lrange(RELAY_SINK_LIST_KEY, 0, RELAY_SINK_CAP - 1);
    if (!Array.isArray(raw)) return [];
    const out: RelayDelivery[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      try {
        const parsed = JSON.parse(item) as RelayDelivery | null;
        if (typeof parsed?.webhookId === 'string') out.push(parsed);
      } catch {
        // a malformed entry is skipped, never fatal to the list
      }
    }
    return out;
  }
}

export interface LockStore {
  /** Returns an opaque token, or null when the lock is already held. */
  acquire(key: string, ttlMs: number): Promise<string | null>;
  release(key: string, token: string): Promise<void>;
}

export interface BucketStore {
  /** true = allowed (and consumed). Buckets key on the Vercel-trusted client IP only. */
  consumeIp(bucket: BucketName, ip: string): Promise<boolean>;
  consumeSubject(bucket: BucketName, ip: string, subject: string): Promise<boolean>;
}

export interface FeeCacheEntry {
  fast: TransferFee | null;
  standard: TransferFee | null;
  cachedAtMs: number;
  cachedAt: string;
}

export interface FeeCache {
  get(key: string): Promise<FeeCacheEntry | null>;
  set(key: string, entry: FeeCacheEntry): Promise<void>;
}

/** Minimal Upstash surface the stores need — structural, so tests inject plain doubles. */
export interface RedisLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: string, opts?: { ex?: number; nx?: boolean }): Promise<unknown>;
  incr?(key: string): Promise<number>;
  expire?(key: string, seconds: number): Promise<unknown>;
  del?(key: string): Promise<unknown>;
  lpush?(key: string, ...elements: string[]): Promise<unknown>;
  ltrim?(key: string, start: number, stop: number): Promise<unknown>;
  lrange?(key: string, start: number, stop: number): Promise<unknown>;
}

/**
 * Builds the KV client the stores in this file talk to.
 *
 * Every reader here `JSON.parse`s the exact string it wrote and guards with
 * `typeof raw !== 'string'`. `@upstash/redis` **auto-deserializes JSON on `get`** by
 * default, which hands those guards an already-parsed object: they reject it, the read
 * returns `null`, and a write that succeeded is invisible to every subsequent read
 * (intents, replay records and the fee cache alike). Disabling it makes `get` honour the
 * raw-string contract `RedisLike` declares.
 */
export function createKvClient(url: string, token: string): RedisLike {
  return new Redis({ url, token, automaticDeserialization: false });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function normalizeReplayKey(burnTxHash: string): string {
  return '0x' + burnTxHash.trim().slice(2).toLowerCase();
}

function bindKey(burnTxHash: string, address: string, amount: string): string {
  return `${normalizeReplayKey(burnTxHash)}|${address}|${amount}`;
}

function intentKey(intentId: string): string {
  return `intent:${intentId}`;
}

function legacyBindKey(burnTxHash: string, address: string, amount: string): string {
  return `intent:bind:${bindKey(burnTxHash, address, amount)}`;
}

/**
 * Bigint-safe settlement JSON — the **same** encoder `FileReplayStore` uses in core,
 * re-exported so the Redis and file stores cannot drift apart on how a `settled`
 * receipt is written.
 */
export { encodeSettlementRecord, decodeSettlementRecord };

// ─── In-memory stores (tests + local serve.ts) ───────────────────────────────

export class MemoryIntentStore implements IntentStore {
  private readonly intents = new Map<string, { intent: StoredIntent; expiresAt: number }>();
  private readonly bindings = new Map<string, { intentId: string; expiresAt: number }>();
  private readonly clock: () => number;

  constructor(opts: { now?: () => number } = {}) {
    this.clock = opts.now ?? (() => Date.now());
  }

  private live<T extends { expiresAt: number }>(entry: T | undefined): T | null {
    if (!entry || entry.expiresAt <= this.clock()) return null;
    return entry;
  }

  /**
   * First-claimer wins (spec §9): the `(hash|address|amount)` binding is claimed once.
   * A later initiate for the same tuple must not re-point the binding — otherwise a
   * third party knowing the public burn hash + address + amount could flip
   * `transferMode` or reset `createdAt` and so suppress or fake the status frame's
   * `elapsedMs`/`degraded`.
   */
  put(intent: StoredIntent): Promise<StoredIntent> {
    return new Promise((resolve) => {
      const key = bindKey(intent.burnTxHash, intent.address, intent.amount);
      const claimed = this.live(this.bindings.get(key));
      if (claimed) {
        const winner = this.live(this.intents.get(claimed.intentId));
        if (winner) { resolve(winner.intent); return; }
      }
      const expiresAt = this.clock() + INTENT_TTL_MS;
      this.intents.set(intent.intentId, { intent, expiresAt });
      this.bindings.set(key, { intentId: intent.intentId, expiresAt });
      resolve(intent);
    });
  }

  get(intentId: string, burnTxHash: string): Promise<StoredIntent | null> {
    return new Promise((resolve) => {
      const entry = this.live(this.intents.get(intentId));
      if (!entry) { resolve(null); return; }
      const wanted = normalizeReplayKey(burnTxHash);
      resolve(normalizeReplayKey(entry.intent.burnTxHash) === wanted ? entry.intent : null);
    });
  }

  find(burnTxHash: string, address: string, amount: string): Promise<StoredIntent | null> {
    return new Promise((resolve) => {
      const binding = this.live(this.bindings.get(bindKey(burnTxHash, address, amount)));
      if (!binding) { resolve(null); return; }
      resolve(this.get(binding.intentId, burnTxHash));
    });
  }

  record(burnTxHash: string, address: string, amount: string): Promise<void> {
    return new Promise((resolve) => {
      this.bindings.set(bindKey(burnTxHash, address, amount), {
        intentId: 'int_legacy',
        expiresAt: this.clock() + INTENT_TTL_MS,
      });
      resolve();
    });
  }

  has(burnTxHash: string, address: string, amount: string): Promise<boolean> {
    return new Promise((resolve) => {
      resolve(this.live(this.bindings.get(bindKey(burnTxHash, address, amount))) !== null);
    });
  }

  [Symbol.dispose](): void {
    this.intents.clear();
    this.bindings.clear();
  }
}

/** In-memory replay store. Records are permanent — no TTL, ever. */
export class MemoryReplayStore implements IReplayStoreAdapter {
  private readonly records = new Map<string, SettlementRecord>();

  isProcessed(burnTxHash: string): Promise<boolean> {
    return new Promise((resolve) => { resolve(this.records.has(normalizeReplayKey(burnTxHash))); });
  }

  markProcessed(burnTxHash: string, record: SettlementRecord): Promise<void> {
    return new Promise((resolve) => {
      const key = normalizeReplayKey(burnTxHash);
      this.records.set(key, { ...record, burnTxHash: key });
      resolve();
    });
  }

  getRecord(burnTxHash: string): Promise<SettlementRecord | null> {
    return new Promise((resolve) => { resolve(this.records.get(normalizeReplayKey(burnTxHash)) ?? null); });
  }
}

export class MemoryLock implements LockStore {
  private readonly held = new Map<string, { token: string; expiresAt: number }>();
  private readonly clock: () => number;
  private counter = 0;

  constructor(opts: { now?: () => number } = {}) {
    this.clock = opts.now ?? (() => Date.now());
  }

  acquire(key: string, ttlMs: number): Promise<string | null> {
    return new Promise((resolve) => {
      const now = this.clock();
      const existing = this.held.get(key);
      if (existing && existing.expiresAt > now) { resolve(null); return; }
      const token = `lock_${String(++this.counter)}`;
      this.held.set(key, { token, expiresAt: now + ttlMs });
      resolve(token);
    });
  }

  release(key: string, token: string): Promise<void> {
    return new Promise((resolve) => {
      const existing = this.held.get(key);
      if (existing?.token === token) this.held.delete(key);
      resolve();
    });
  }
}

export class MemoryBuckets implements BucketStore {
  private readonly windows = new Map<string, { count: number; expiresAt: number }>();
  private readonly clock: () => number;
  private readonly limits: Record<BucketName, number>;
  private readonly windowMs: number;

  constructor(
    opts: { now?: () => number; windowMs?: number; limits?: Partial<Record<BucketName, number>> } = {},
  ) {
    this.clock = opts.now ?? (() => Date.now());
    this.windowMs = opts.windowMs ?? BUCKET_WINDOW_MS;
    this.limits = { ...BUCKET_LIMITS, ...(opts.limits ?? {}) };
  }

  private hit(key: string, limit: number): boolean {
    const now = this.clock();
    const window = this.windows.get(key);
    if (!window || window.expiresAt <= now) {
      this.windows.set(key, { count: 1, expiresAt: now + this.windowMs });
      return limit >= 1;
    }
    window.count++;
    return window.count <= limit;
  }

  consumeIp(bucket: BucketName, ip: string): Promise<boolean> {
    return new Promise((resolve) => { resolve(this.hit(`rl:${bucket}:ip:${ip}`, this.limits[bucket])); });
  }

  consumeSubject(bucket: BucketName, ip: string, subject: string): Promise<boolean> {
    return new Promise((resolve) => { resolve(this.hit(`rl:${bucket}:ip:${ip}:${subject}`, this.limits[bucket])); });
  }

  [Symbol.dispose](): void {
    this.windows.clear();
  }
}

export class MemoryFeeCache implements FeeCache {
  private readonly entries = new Map<string, { entry: FeeCacheEntry; expiresAt: number }>();
  private readonly clock: () => number;
  private readonly ttlMs: number;

  constructor(opts: { now?: () => number; ttlMs?: number } = {}) {
    this.clock = opts.now ?? (() => Date.now());
    this.ttlMs = opts.ttlMs ?? FEE_CACHE_TTL_MS;
  }

  get(key: string): Promise<FeeCacheEntry | null> {
    return new Promise((resolve) => {
      const stored = this.entries.get(key);
      resolve(!stored || stored.expiresAt <= this.clock() ? null : stored.entry);
    });
  }

  set(key: string, entry: FeeCacheEntry): Promise<void> {
    return new Promise((resolve) => {
      this.entries.set(key, { entry, expiresAt: this.clock() + this.ttlMs });
      resolve();
    });
  }

  [Symbol.dispose](): void {
    this.entries.clear();
  }
}

// ─── Upstash-backed stores ───────────────────────────────────────────────────

/** KV intent store over Upstash REST. Intents (and their bindings) carry a 24h TTL. */
export class KvIntentStore implements IntentStore {
  private readonly clock: () => number;

  constructor(
    private readonly redis: RedisLike,
    opts: { now?: () => number } = {},
  ) {
    this.clock = opts.now ?? (() => Date.now());
  }

  private ttlSeconds(): number {
    return Math.ceil(INTENT_TTL_MS / 1000);
  }

  private parse(raw: unknown): StoredIntent | null {
    if (typeof raw !== 'string' || raw.length === 0) return null;
    try {
      const obj = JSON.parse(raw) as StoredIntent | null;
      if (typeof obj?.intentId !== 'string' || typeof obj.burnTxHash !== 'string') return null;
      if (obj.createdAt + INTENT_TTL_MS <= this.clock()) return null;
      return obj;
    } catch {
      return null;
    }
  }

  /**
   * First-claimer wins (spec §9). The binding is written with `SET … NX` so two
   * concurrent initiates for the same `(hash|address|amount)` cannot both claim it;
   * the loser returns the winner's intent instead of re-pointing the key. Without NX
   * a second initiate could flip `transferMode` / reset `createdAt` and thereby
   * suppress or fake the status frame's `elapsedMs`/`degraded`.
   */
  async put(intent: StoredIntent): Promise<StoredIntent> {
    const ex = this.ttlSeconds();
    const bound = await this.redis.set(
      legacyBindKey(intent.burnTxHash, intent.address, intent.amount),
      intent.intentId,
      { ex, nx: true },
    );
    if (bound === null) {
      const winner = await this.find(intent.burnTxHash, intent.address, intent.amount);
      if (winner) return winner;
    }
    await this.redis.set(intentKey(intent.intentId), JSON.stringify(intent), { ex });
    return intent;
  }

  async get(intentId: string, burnTxHash: string): Promise<StoredIntent | null> {
    const intent = this.parse(await this.redis.get(intentKey(intentId)));
    if (!intent) return null;
    return normalizeReplayKey(intent.burnTxHash) === normalizeReplayKey(burnTxHash) ? intent : null;
  }

  async find(burnTxHash: string, address: string, amount: string): Promise<StoredIntent | null> {
    const raw = await this.redis.get(legacyBindKey(burnTxHash, address, amount));
    if (typeof raw !== 'string' || raw.length === 0) return null;
    return this.get(raw, burnTxHash);
  }

  async record(burnTxHash: string, address: string, amount: string): Promise<void> {
    await this.redis.set(legacyBindKey(burnTxHash, address, amount), 'int_legacy', {
      ex: this.ttlSeconds(),
    });
  }

  async has(burnTxHash: string, address: string, amount: string): Promise<boolean> {
    const raw = await this.redis.get(legacyBindKey(burnTxHash, address, amount));
    return typeof raw === 'string' && raw.length > 0;
  }
}

/**
 * Replay store over Upstash REST. Records are written **without** a TTL: an intent
 * expiring at 24h must never re-enable a mint for a hash that already settled.
 */
export class RedisReplayStore implements IReplayStoreAdapter {
  constructor(private readonly redis: RedisLike) {}

  private key(burnTxHash: string): string {
    return `replay:${normalizeReplayKey(burnTxHash)}`;
  }

  async isProcessed(burnTxHash: string): Promise<boolean> {
    return (await this.redis.get(this.key(burnTxHash))) !== null;
  }

  async markProcessed(burnTxHash: string, record: SettlementRecord): Promise<void> {
    // No TTL option on purpose — permanent.
    await this.redis.set(
      this.key(burnTxHash),
      encodeSettlementRecord({ ...record, burnTxHash: normalizeReplayKey(burnTxHash) }),
    );
  }

  async getRecord(burnTxHash: string): Promise<SettlementRecord | null> {
    const raw = await this.redis.get(this.key(burnTxHash));
    if (raw === null || raw === undefined) return null;
    // Only an absent key means unprocessed: anything unreadable could be a settled mint.
    let record: Partial<SettlementRecord> | null = null;
    try {
      if (typeof raw === 'string') record = decodeSettlementRecord(raw);
    } catch {
      // reported below, without the parser message, which quotes the record
    }
    if (typeof record?.txHash !== 'string') {
      throw new ReplayStoreError(this.key(burnTxHash), 'unreadable record');
    }
    return record as SettlementRecord;
  }
}

/** Single-flight settle lock over Upstash REST (SET NX EX). The caller supplies the TTL. */
export class RedisLock implements LockStore {
  constructor(
    private readonly redis: RedisLike,
    _ttlSeconds = Math.ceil(SETTLE_LOCK_TTL_MS / 1000),
  ) {}

  async acquire(key: string, ttlMs: number): Promise<string | null> {
    // CSPRNG only: a guessable token would let a caller release someone else's lock.
    const token = globalThis.crypto.randomUUID();
    const res = await this.redis.set(`lock:${key}`, token, {
      nx: true,
      ex: Math.max(1, Math.ceil(ttlMs / 1000)),
    });
    return res === 'OK' ? token : null;
  }

  async release(key: string, token: string): Promise<void> {
    const held = await this.redis.get(`lock:${key}`);
    if (held === token && this.redis.del) await this.redis.del(`lock:${key}`);
  }
}

/** Distributed rate buckets over Upstash REST (INCR + EXPIRE on first hit). */
export class RedisBuckets implements BucketStore {
  private readonly limits: Record<BucketName, number>;
  private readonly windowSeconds: number;

  constructor(
    private readonly redis: RedisLike,
    opts: { windowMs?: number; limits?: Partial<Record<BucketName, number>> } = {},
  ) {
    this.windowSeconds = Math.ceil((opts.windowMs ?? BUCKET_WINDOW_MS) / 1000);
    this.limits = { ...BUCKET_LIMITS, ...(opts.limits ?? {}) };
  }

  private async hit(key: string, limit: number): Promise<boolean> {
    if (!this.redis.incr) throw new Error('RedisBuckets requires an INCR-capable client');
    const count = await this.redis.incr(key);
    if (count === 1 && this.redis.expire) await this.redis.expire(key, this.windowSeconds);
    return count <= limit;
  }

  async consumeIp(bucket: BucketName, ip: string): Promise<boolean> {
    return this.hit(`rl:${bucket}:ip:${ip}`, this.limits[bucket]);
  }

  async consumeSubject(bucket: BucketName, ip: string, subject: string): Promise<boolean> {
    return this.hit(`rl:${bucket}:ip:${ip}:${subject}`, this.limits[bucket]);
  }
}

export class RedisFeeCache implements FeeCache {
  constructor(
    private readonly redis: RedisLike,
    private readonly ttlSeconds = Math.ceil(FEE_CACHE_TTL_MS / 1000),
  ) {}

  async get(key: string): Promise<FeeCacheEntry | null> {
    const raw = await this.redis.get(`fee:${key}`);
    if (typeof raw !== 'string' || raw.length === 0) return null;
    try {
      const parsed = JSON.parse(raw) as FeeCacheEntry | null;
      if (typeof parsed?.cachedAtMs !== 'number' || typeof parsed.cachedAt !== 'string') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async set(key: string, entry: FeeCacheEntry): Promise<void> {
    await this.redis.set(`fee:${key}`, JSON.stringify(entry), { ex: this.ttlSeconds });
  }
}

// ─── Cold-start env enforcement ──────────────────────────────────────────────

/**
 * SDF publishes no mainnet Soroban RPC under `*.stellar.org`: the testnet name
 * resolves, the mainnet one returns NXDOMAIN. Stellar's RPC-providers page names
 * `https://mainnet.sorobanrpc.com` as the publicly accessible mainnet endpoint, so
 * without it this allowlist can never be satisfied on mainnet at all. Third-party
 * hosts are admitted by **exact name only** — no suffix wildcard, so a lookalike
 * domain (`mainnet.sorobanrpc.com.evil.example`) cannot slip through.
 */
const PINNED_RPC_HOSTS: ReadonlySet<string> = new Set(['mainnet.sorobanrpc.com']);

const STELLAR_HOST_OK = (host: string): boolean =>
  host.endsWith('.stellar.org') || host === 'localhost' || PINNED_RPC_HOSTS.has(host);

function requireHttpsUrl(
  name: string,
  value: string | undefined,
  allowlist: (host: string) => boolean,
): string {
  if (!value) throw new Error(`${name} is required. Set it to an https URL.`);
  if (!value.startsWith("https://")) throw new Error(`${name} must be https, got "${value}".`);
  let host: string;
  try {
    host = new URL(value).hostname;
  } catch {
    throw new Error(`${name} is not a valid URL: "${value}".`);
  }
  if (!allowlist(host)) {
    throw new Error(
      `${name} host "${host}" is not in the allowlist (*.stellar.org, localhost, or a pinned public RPC host).`,
    );
  }
  return value;
}

/**
 * Iris base URL must be explicit **and** network-consistent. A missing
 * `CIRCLE_ATTESTATION_BASE_URL` used to fall back to mainnet Iris and 404 testnet
 * hashes through all 60 poll retries (~14 min burn) — never default across networks.
 */
function requireAttestationUrl(value: string | undefined, network: 'testnet' | 'mainnet'): string {
  if (!value) {
    throw new Error(
      'CIRCLE_ATTESTATION_BASE_URL is required — there is no cross-network default. ' +
        'testnet → https://iris-api-sandbox.circle.com, mainnet → https://iris-api.circle.com.',
    );
  }
  if (!value.startsWith("https://")) {
    throw new Error(`CIRCLE_ATTESTATION_BASE_URL must be https, got "${value}".`);
  }
  let host: string;
  try {
    host = new URL(value).hostname;
  } catch {
    throw new Error(`CIRCLE_ATTESTATION_BASE_URL is not a valid URL: "${value}".`);
  }
  if (network === 'mainnet') {
    if (!host.startsWith('iris-api.')) {
      throw new Error(
        `CIRCLE_ATTESTATION_BASE_URL host "${host}" is not a mainnet iris-api host for STELLAR_NETWORK=mainnet.`,
      );
    }
  } else if (!host.startsWith('iris-api-sandbox.')) {
    throw new Error(
      `CIRCLE_ATTESTATION_BASE_URL host "${host}" must be an iris-api-sandbox host when STELLAR_NETWORK=testnet.`,
    );
  }
  return value;
}

export interface ColdStartEnv {
  network: 'testnet' | 'mainnet';
  horizonUrl: string;
  sorobanRpcUrl: string;
  attestationBaseUrl: string;
}

/**
 * Validates the real-mode env at cold start: network, https + host allowlist for
 * RPC/Horizon, and an explicit network-consistent Iris base. Throws before serving.
 */
export function assertColdStartEnv(env: Record<string, string | undefined>): ColdStartEnv {
  const raw = env.STELLAR_NETWORK ?? 'testnet';
  if (raw !== 'testnet' && raw !== 'mainnet') {
    throw new Error('STELLAR_NETWORK must be "testnet" or "mainnet".');
  }
  const network: 'testnet' | 'mainnet' = raw;
  return {
    network,
    horizonUrl: requireHttpsUrl('HORIZON_URL', env.HORIZON_URL, STELLAR_HOST_OK),
    sorobanRpcUrl: requireHttpsUrl('SOROBAN_RPC_URL', env.SOROBAN_RPC_URL, STELLAR_HOST_OK),
    attestationBaseUrl: requireAttestationUrl(env.CIRCLE_ATTESTATION_BASE_URL, network),
  };
}

// ─── Composition root ────────────────────────────────────────────────────────

// The `rpc.Server` → `SorobanTransport` adapter lives in core (`createSorobanTransport`,
// passphrase-threaded, no testnet default) — R9 wires it into `createAnchorCCTPFromEnv`
// together with the Horizon trustline provider, so the settle path reuses that instance.

/** Everything the serverless handlers need, built from the real-mode env. */
export interface EnvDeps {
  intents: IntentStore;
  replay: IReplayStoreAdapter;
  locks: LockStore;
  buckets: BucketStore;
  feeCache: FeeCache;
  sendIntents: SendIntentStore;
  relaySink: RelaySinkStore;
  cctp: AnchorCCTP;
  attestationBaseUrl: string;
  settleTransport: {
    sponsorAccount: string;
    rpc: SorobanTransport;
    readSequence: () => Promise<string>;
    networkPassphrase: string;
  };
  maxMintBase6?: bigint;
  allowedOrigins?: string[];
  fastWindowMs?: number;
}

/** `getAccountSequence` is optional on the transport; the settle path requires it. */
function readsAccountSequence(
  transport: SorobanTransport,
): transport is SorobanTransport & Required<Pick<SorobanTransport, 'getAccountSequence'>> {
  return transport.getAccountSequence !== undefined;
}

/**
 * Builds the serverless deps from env. Refuses to build without KV credentials
 * (`KV_REST_API_URL`/`KV_REST_API_TOKEN`, Upstash via the Vercel Marketplace) or
 * without a sponsor secret — both are cold-start requirements in real mode.
 */
export function depsFromEnv(env: Record<string, string | undefined>): EnvDeps {
  const cold = assertColdStartEnv(env);

  const url = env.KV_REST_API_URL;
  const token = env.KV_REST_API_TOKEN;
  if (!url || !token) {
    throw new Error(
      'KV_REST_API_URL and KV_REST_API_TOKEN are required (Upstash Redis via the Vercel Marketplace).',
    );
  }

  // ATTESTATION budget: a settle must not outlive the function cap, so the
  // attestation poll is capped at SETTLE_MAX_RETRIES (exhaustion → NOT_READY).
  const { client, destinationAddress, keypair, sorobanTransport } = createAnchorCCTPFromEnv(env, {
    maxRetries: SETTLE_MAX_RETRIES,
  });
  if (!keypair) {
    throw new Error('STELLAR_SECRET is required in real mode (SIM_MODE=false).');
  }
  // R9: the same passphrase-threaded transport the client mints with — no testnet default.
  if (!sorobanTransport) {
    throw new Error('SOROBAN_RPC_URL is required in real mode (no Soroban transport to mint with).');
  }

  if (!readsAccountSequence(sorobanTransport)) {
    throw new Error('The Soroban transport must implement getAccountSequence (sponsor sequence reads).');
  }

  const redis = createKvClient(url, token);
  const networkPassphrase =
    cold.network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;

  // R9: the client carries the trustline provider, the Soroban transport and the
  // sponsor; `readSequence` is the one thing core cannot know — the sponsor's real
  // account sequence must come from chain at settle time (never "0").
  const sponsor = destinationAddress;

  const origins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  // VERCEL_URL is the per-deployment hostname — it changes on every deploy and is
  // never the domain the site is served from, so an allowlist built from it alone
  // 403s the production browser. VERCEL_PROJECT_PRODUCTION_URL is the stable one.
  if (env.VERCEL_URL) origins.push(`https://${env.VERCEL_URL}`);
  if (env.VERCEL_PROJECT_PRODUCTION_URL) {
    origins.push(`https://${env.VERCEL_PROJECT_PRODUCTION_URL}`);
  }

  return {
    intents: new KvIntentStore(redis),
    replay: new RedisReplayStore(redis),
    locks: new RedisLock(redis),
    buckets: new RedisBuckets(redis),
    feeCache: new RedisFeeCache(redis),
    sendIntents: new KvSendIntentStore(redis),
    relaySink: new KvRelaySinkStore(redis),
    cctp: client,
    attestationBaseUrl: cold.attestationBaseUrl,
    settleTransport: {
      sponsorAccount: sponsor,
      rpc: sorobanTransport,
      readSequence: async () => sorobanTransport.getAccountSequence(sponsor),
      networkPassphrase,
    },
    ...(env.MAX_MINT_AMOUNT_USDC ? { maxMintBase6: BigInt(env.MAX_MINT_AMOUNT_USDC) } : {}),
    ...(origins.length > 0 ? { allowedOrigins: origins } : {}),
    ...(env.FAST_WINDOW_MS ? { fastWindowMs: Number(env.FAST_WINDOW_MS) } : {}),
  };
}
