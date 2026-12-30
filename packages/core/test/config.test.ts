import { createAnchorCCTP, AnchorCCTPConfig } from '../src/config.js';
import { AttestationTimeoutError, InvalidConfigError } from '../src/errors/index.js';

describe('AnchorCCTP Configuration & Factory', () => {
  it('createAnchorCCTP returns object with receive(), on(), once(), and off()', () => {
    const sdk = createAnchorCCTP({ network: 'testnet', 
      signer: async (x) => x,
      dustCollectorAddress: 'G'.repeat(56),
    });
    expect(typeof sdk.receive).toBe('function');
    expect(typeof sdk.on).toBe('function');
    expect(typeof sdk.once).toBe('function');
    expect(typeof sdk.off).toBe('function');
  });

  it('proxies events to underlying event emitter', () => {
    const sdk = createAnchorCCTP({ network: 'testnet', 
      signer: async (x) => x,
    });

    // Test that on/once/off return sdk instance for chaining
    expect(sdk.on('onError', () => {})).toBe(sdk);
    expect(sdk.once('onError', () => {})).toBe(sdk);
    expect(sdk.off('onError', () => {})).toBe(sdk);
  });

  it('createAnchorCCTP passes max404Retries and signal to the attestation client', async () => {
    const notFound = async () => ({ ok: false, status: 404, json: async () => ({}) }) as unknown as Response;
    const params = {
      sourceDomain: 0,
      burnTxHash: '0x' + 'ab'.repeat(32),
      destinationAddress: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
      amount: 1000000n,
    };
    const base = { network: 'testnet' as const, pollIntervalMs: 0, maxRetries: 5, logger: () => {} };

    const limitedFetch = jest.fn(notFound);
    const limited = createAnchorCCTP({ ...base, fetchImpl: limitedFetch, max404Retries: 2 });
    await expect(limited.receive(params)).rejects.toMatchObject({ status: 404 });
    expect(limitedFetch).toHaveBeenCalledTimes(2);

    const controller = new AbortController();
    const abortedFetch = jest.fn(async () => {
      controller.abort();
      return notFound();
    });
    const aborted = createAnchorCCTP({ ...base, fetchImpl: abortedFetch, signal: controller.signal });
    await expect(aborted.receive(params)).rejects.toBeInstanceOf(AttestationTimeoutError);
    expect(abortedFetch).toHaveBeenCalledTimes(1);
  });

  it('supports custom Logger instance and function sink in createAnchorCCTP', () => {
    const customLogger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };
    const sdk1 = createAnchorCCTP({ network: 'testnet',  logger: customLogger });
    expect(sdk1).toBeDefined();

    const logs: string[] = [];
    const sdk2 = createAnchorCCTP({ network: 'testnet',  logger: (s) => logs.push(s) });
    expect(sdk2).toBeDefined();
  });

  it('N1: _test overrides forbidden in production', () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() =>
        createAnchorCCTP({ network: 'testnet',  _test: { fake: true } } as any)
      ).toThrow(InvalidConfigError);
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it('B5: trustlineProvider is accepted as a first-class config key', () => {
    const provider = {
      hasTrustline: async () => true,
      createTrustline: async (xdr: string) => xdr,
    };
    const sdk = createAnchorCCTP({ network: 'testnet', 
      signer: async (x) => x,
      trustlineProvider: provider,
    } satisfies AnchorCCTPConfig);
    expect(sdk).toBeDefined();
  });

  it('B5: trustlineProvider is allowed in production (unlike _test)', () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const sdk = createAnchorCCTP({ network: 'testnet', 
        signer: async (x) => x,
        trustlineProvider: {
          hasTrustline: async () => true,
          createTrustline: async (xdr: string) => xdr,
        },
      } satisfies AnchorCCTPConfig);
      expect(sdk).toBeDefined();
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it('N1: _test allowed outside production', () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      const sdk = createAnchorCCTP({ network: 'testnet',  _test: { fake: true } } as any);
      expect(sdk).toBeDefined();
    } finally {
      process.env.NODE_ENV = original;
    }
  });
});

