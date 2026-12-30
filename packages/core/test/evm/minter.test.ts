import { parseAbi } from 'viem';
import { createEvmMinter } from '../../src/evm/minter.js';
import { DestinationMintError, InvalidConfigError } from '../../src/errors/index.js';
import {
  EVM_TESTNET_MESSAGE_TRANSMITTER_V2,
  EVM_MAINNET_MESSAGE_TRANSMITTER_V2,
} from '../../src/send/addresses.js';

// Minimal canonical CCTP v2 frame (376 bytes) with the given destinationDomain (offset 8).
function msgFor(domain: number): string {
  const buf = Buffer.alloc(376);
  buf.writeUInt32BE(1, 0);
  buf.writeUInt32BE(27, 4);
  buf.writeUInt32BE(domain, 8);
  return `0x${buf.toString('hex')}`;
}
// Base (domain 6) is the destination of every message sent to chain 84532 / 8453.
const DEST_DOMAIN = 6;
const MSG = msgFor(DEST_DOMAIN);
const ATT = '0xddeeff00';
const TX: `0x${string}` = `0x${"ab".repeat(32)}`;

function fakes(over: { simulate?: () => Promise<{ request: unknown }>; write?: () => Promise<`0x${string}`>; status?: string } = {}) {
  const request = { sentinel: true };
  const publicClient = {
    simulateContract: jest.fn(over.simulate ?? (async () => ({ request }))),
    waitForTransactionReceipt: jest.fn(async () => ({ status: over.status ?? 'success' })),
  };
  const walletClient = { writeContract: jest.fn(over.write ?? (async () => TX)) };
  return { publicClient, walletClient, request };
}

describe('createEvmMinter', () => {
  test('rejects an unknown chainId at construction without touching clients', () => {
    const f = fakes();
    expect(() => createEvmMinter({ ...f, chainId: 999999 })).toThrow(InvalidConfigError);
    expect(f.publicClient.simulateContract).not.toHaveBeenCalled();
  });

  test('refuses a message for another destination domain before any client call', async () => {
    const f = fakes();
    const wrong = msgFor(3);
    const err = await createEvmMinter({ ...f, chainId: 84532 }).mint(wrong, ATT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DestinationMintError);
    expect((err as DestinationMintError).destinationDomain).toBe(3);
    expect((err as Error).message).toContain('6');
    expect((err as Error).message).not.toContain(wrong);
    expect(f.publicClient.simulateContract).not.toHaveBeenCalled();
    expect(f.walletClient.writeContract).not.toHaveBeenCalled();
  });

  test('rejects a message that is not even-length 0x hex without calling clients', async () => {
    const f = fakes();
    const m = createEvmMinter({ ...f, chainId: 84532 });
    await expect(m.mint('0xabc', ATT)).rejects.toBeInstanceOf(DestinationMintError);
    await expect(m.mint(MSG, '')).rejects.toBeInstanceOf(DestinationMintError);
    await expect(m.mint('0x', ATT)).rejects.toBeInstanceOf(DestinationMintError);
    expect(f.publicClient.simulateContract).not.toHaveBeenCalled();
  });

  test('simulates, writes and awaits the receipt on the testnet transmitter', async () => {
    const f = fakes();
    const res = await createEvmMinter({ ...f, chainId: 84532 }).mint(MSG, ATT);
    expect(res).toEqual({ txHash: TX });
    expect(f.publicClient.simulateContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: EVM_TESTNET_MESSAGE_TRANSMITTER_V2,
        functionName: 'receiveMessage',
        args: [MSG, ATT],
      })
    );
    expect(f.walletClient.writeContract).toHaveBeenCalledWith(f.request);
    expect(f.publicClient.waitForTransactionReceipt).toHaveBeenCalledWith(expect.objectContaining({ hash: TX }));
  });

  test('uses the mainnet transmitter for a mainnet chainId', async () => {
    const f = fakes();
    await createEvmMinter({ ...f, chainId: 8453 }).mint(MSG, ATT);
    expect(f.publicClient.simulateContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: EVM_MAINNET_MESSAGE_TRANSMITTER_V2 })
    );
  });

  test('treats a used nonce as already minted', async () => {
    const f = fakes({
      simulate: async () => {
        throw new Error('The contract function "receiveMessage" reverted with the following reason:\nNonce already used');
      },
    });
    const res = await createEvmMinter({ ...f, chainId: 84532 }).mint(MSG, ATT);
    expect(res).toEqual({ txHash: '', alreadyMinted: true });
    expect(f.walletClient.writeContract).not.toHaveBeenCalled();
  });

  test('wraps other simulate errors without leaking message or attestation', async () => {
    const f = fakes({ simulate: async () => { throw new Error('boom'); } });
    const err = await createEvmMinter({ ...f, chainId: 84532 }).mint(MSG, ATT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DestinationMintError);
    expect((err as Error).message).not.toContain(MSG);
    expect((err as Error).message).not.toContain(ATT);
    expect((err as Error).cause).toBeInstanceOf(Error);
  });

  test('wraps write errors', async () => {
    const f = fakes({ write: async () => { throw new Error('rejected'); } });
    await expect(createEvmMinter({ ...f, chainId: 84532 }).mint(MSG, ATT)).rejects.toBeInstanceOf(DestinationMintError);
  });

  test('throws when the receipt reverted', async () => {
    const f = fakes({ status: 'reverted' });
    await expect(createEvmMinter({ ...f, chainId: 84532 }).mint(MSG, ATT)).rejects.toBeInstanceOf(DestinationMintError);
  });

  test('wraps a receipt wait failure', async () => {
    const f = fakes();
    f.publicClient.waitForTransactionReceipt.mockRejectedValueOnce(new Error('timeout'));
    await expect(createEvmMinter({ ...f, chainId: 84532 }).mint(MSG, ATT)).rejects.toBeInstanceOf(DestinationMintError);
  });

  test('reports the attested destination domain when the receipt reverted', async () => {
    const f = fakes({ status: 'reverted' });
    const err = await createEvmMinter({ ...f, chainId: 84532 }).mint(MSG, ATT).catch((e: unknown) => e);
    expect((err as DestinationMintError).destinationDomain).toBe(DEST_DOMAIN);
  });

  test('rejects a hex payload that is not a CCTP v2 message with domain -1', async () => {
    const f = fakes();
    const err = await createEvmMinter({ ...f, chainId: 84532 }).mint('0xaabbcc', ATT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DestinationMintError);
    expect((err as DestinationMintError).destinationDomain).toBe(-1);
    expect((err as DestinationMintError).reason).toBe('message is not a CCTP v2 message');
    expect(f.publicClient.simulateContract).not.toHaveBeenCalled();
  });
});

test('passes the parseAbi form of receiveMessage to simulateContract', async () => {
  const f = fakes();
  await createEvmMinter({ ...f, chainId: 84532 }).mint(MSG, ATT);
  expect(f.publicClient.simulateContract).toHaveBeenCalledWith(
    expect.objectContaining({
      abi: parseAbi(['function receiveMessage(bytes message, bytes attestation) returns (bool success)']),
    })
  );
});
