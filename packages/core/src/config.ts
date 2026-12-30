import {
  AttestationClient,
  IRIS_MAINNET,
  IRIS_SANDBOX,
  resolveAttestationBaseUrl,
} from './attestation/index.js';
import { ReplayStore } from './replay/index.js';
import {
  createEventEmitter,
  EventKey,
  EventHandler,
  AnchorCCTPEventEmitter,
} from './events/index.js';
import { createLogger, Logger } from './logger/index.js';
import { receive, ReceiveParams, ReceiveResult, ReceiveContext } from './receive.js';
import { SignerCallback, SorobanTransport, resolveForwarder } from './forwarder/index.js';
import { InvalidConfigError } from './errors/index.js';
import { TrustlineProvider } from './trustline/index.js';

export interface TrustlineConfig {
  allowCreation: boolean;
  spendCapXlm?: number;
}

export interface AnchorCCTPConfig {
  attestationBaseUrl?: string;
  attestationTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  maxRetries?: number;
  /** Consecutive 404s before giving up. Unlimited by default, because Iris answers 404 until a burn is indexed. */
  max404Retries?: number;
  /** Aborts attestation polling for every receive() of this client. */
  signal?: AbortSignal;
  dustCollectorAddress?: string;
  signer?: SignerCallback;
  trustline?: TrustlineConfig;
  logger?: Logger | ((msg: string) => void);
  replayStore?: ReplayStore;
  network?: 'testnet' | 'mainnet';
  forwarderContractId?: string;
  /** O15/B2: Sponsor G... account used as the mint transaction source. */
  sponsorAccount?: string;
  /**
   * B3/B4: Soroban transport used to simulate, assemble, send and confirm the mint.
   * Real `rpc.Server` is adapted at the call site; there is no silent default.
   */
  sorobanTransport?: SorobanTransport;
  usdcIssuer?: string;
  /**
   * B5: Horizon-backed trustline provider (inspect + optional create). This is the
   * production path wired to `ctx.defaultTrustlineProvider`; `_test` is a test-only
   * fallback and is rejected when `NODE_ENV=production` (N1).
   */
  trustlineProvider?: TrustlineProvider;
  _test?: Record<string, unknown>;
}

export interface AnchorCCTP {
  receive(params: ReceiveParams): Promise<ReceiveResult>;
  on<K extends EventKey>(event: K, handler: EventHandler<K>): this;
  once<K extends EventKey>(event: K, handler: EventHandler<K>): this;
  off<K extends EventKey>(event: K, handler: EventHandler<K>): this;
}

function isLogger(obj: unknown): obj is Logger {
  if (typeof obj !== 'object' || obj === null) return false;
  const o = obj as Record<string, unknown>;
  return typeof o.info === 'function' && typeof o.warn === 'function' && typeof o.error === 'function' && typeof o.debug === 'function';
}

/**
 * Factory creating an AnchorCCTP SDK client.
 */
export function createAnchorCCTP(config: AnchorCCTPConfig): AnchorCCTP {
  // N1: _test overrides forbidden in production
  if (process.env.NODE_ENV === 'production' && config._test) {
    throw new InvalidConfigError('_test overrides forbidden in production');
  }

  let logger: Logger;
  if (isLogger(config.logger)) {
    logger = config.logger;
  } else if (typeof config.logger === 'function') {
    const sink = config.logger;
    logger = createLogger('anchor-cctp', (msg) => {
      sink(msg);
    });
  } else {
    logger = createLogger('anchor-cctp');
  }

  const attestationBaseUrl = config.attestationBaseUrl ?? resolveAttestationBaseUrl(config.network);
  if (config.network === 'testnet' && attestationBaseUrl === IRIS_MAINNET) {
    throw new InvalidConfigError('testnet must not poll the mainnet Iris host.');
  }
  if (config.network === 'mainnet' && attestationBaseUrl === IRIS_SANDBOX) {
    throw new InvalidConfigError('mainnet must not poll the sandbox Iris host.');
  }

  const attestationClient = new AttestationClient({
    baseUrl: attestationBaseUrl,
    network: config.network,
    fetchImpl: config.fetchImpl ?? (config._test?.fetchImpl as typeof fetch),
    pollIntervalMs: config.pollIntervalMs,
    maxRetries: config.maxRetries,
    timeoutMs: config.attestationTimeoutMs,
    max404Retries: config.max404Retries,
    signal: config.signal,
    logger,
  });

  const replayStore = config.replayStore ?? new ReplayStore();
  const emitter: AnchorCCTPEventEmitter = createEventEmitter(logger.warn.bind(logger));

  const defaultForwarderContractId = config.forwarderContractId ?? (config.network ? resolveForwarder(config.network) : undefined);

  const trustline = config.trustline ? Object.freeze({ ...config.trustline }) : undefined;

  const ctx: ReceiveContext = {
    attestationClient,
    replayStore,
    emitter,
    logger,
    defaultSigner: config.signer,
    defaultDustCollector: config.dustCollectorAddress,
    defaultTrustline: trustline,
    defaultForwarderContractId,
    defaultSponsorAccount: config.sponsorAccount,
    defaultRpc: config.sorobanTransport,
    defaultUsdcIssuer: config.usdcIssuer,
    defaultTrustlineProvider: config.trustlineProvider,
    network: config.network,
    _test: config._test,
  };

  const client: AnchorCCTP = {
    async receive(params: ReceiveParams): Promise<ReceiveResult> {
      return receive(params, ctx);
    },
    on<K extends EventKey>(event: K, handler: EventHandler<K>) {
      emitter.on(event, handler);
      return client;
    },
    once<K extends EventKey>(event: K, handler: EventHandler<K>) {
      emitter.once(event, handler);
      return client;
    },
    off<K extends EventKey>(event: K, handler: EventHandler<K>) {
      emitter.off(event, handler);
      return client;
    },
  };

  return client;
}
