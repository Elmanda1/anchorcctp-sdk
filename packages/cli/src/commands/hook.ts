import {
  AnchorCCTPError,
  decodeHookData,
  encodeHookData,
  type DecodedHookData,
  type HookMetadata,
  type Memo,
} from '@anchor-cctp/core-sdk';
import { parseCommandArgs, type ArgSpec } from '../args.js';

const ENCODE_SPEC: ArgSpec = {
  command: 'hook encode',
  positionals: [],
  flags: {
    '--forward-recipient': 'value',
    '--memo': 'value',
    '--memo-id': 'value',
    '--memo-hash': 'value',
    '--anchor-tx-id': 'value',
    '--route-id': 'value',
    '--opaque': 'value',
  },
};
const DECODE_SPEC: ArgSpec = { command: 'hook decode', positionals: ['hex'], requiredPositionals: ['hex'], flags: {} };

class ArgsError extends Error {}

function emitError(error: string, code: string, remediation: string): number {
  process.stdout.write(JSON.stringify({ error, code, remediation }, null, 2) + '\n');
  process.stderr.write(`[ERROR] ${error}\n`);
  return 1;
}

function hexToBytes(flag: string, raw: string): Uint8Array {
  const h = raw.startsWith('0x') || raw.startsWith('0X') ? raw.slice(2) : raw;
  if (h.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(h)) throw new ArgsError(`${flag} must be hex bytes, got "${raw}".`);
  return new Uint8Array(Buffer.from(h, 'hex'));
}

const hex = (b: Uint8Array): string => '0x' + Buffer.from(b).toString('hex');

function memoJson(memo: Memo): unknown {
  if (memo.type === 'text') return { type: 'text', value: memo.value };
  if (memo.type === 'id') return { type: 'id', value: memo.value.toString() };
  return { type: 'hash', value: hex(memo.value) };
}

function encode(argv: string[]): number {
  const outcome = parseCommandArgs(ENCODE_SPEC, argv);
  if ('exitCode' in outcome) return outcome.exitCode;
  const f = outcome.parsed.flags as Record<string, string>;
  const memoFlags = ['--memo', '--memo-id', '--memo-hash'].filter((k) => f[k] !== undefined);
  if (memoFlags.length > 1) {
    return emitError(
      `Use at most one of --memo, --memo-id, --memo-hash (got ${memoFlags.join(', ')}).`,
      'INVALID_ARGS',
      'Pass a single memo flag to anchor-cctp hook encode.'
    );
  }
  const metadata: HookMetadata = {};
  if (f['--memo'] !== undefined) metadata.memo = { type: 'text', value: f['--memo'] };
  if (f['--memo-id'] !== undefined) {
    if (!/^\d+$/.test(f['--memo-id'])) throw new ArgsError(`--memo-id must be a decimal integer, got "${f['--memo-id']}".`);
    metadata.memo = { type: 'id', value: BigInt(f['--memo-id']) };
  }
  if (f['--memo-hash'] !== undefined) metadata.memo = { type: 'hash', value: hexToBytes('--memo-hash', f['--memo-hash']) };
  if (f['--anchor-tx-id'] !== undefined) metadata.anchorTransactionId = f['--anchor-tx-id'];
  if (f['--route-id'] !== undefined) metadata.routeId = f['--route-id'];
  if (f['--opaque'] !== undefined) metadata.opaque = hexToBytes('--opaque', f['--opaque']);
  const input: Parameters<typeof encodeHookData>[0] = {};
  if (f['--forward-recipient'] !== undefined) input.forwardRecipient = f['--forward-recipient'];
  if (Object.keys(metadata).length > 0) input.metadata = metadata;
  process.stdout.write(JSON.stringify({ hookData: encodeHookData(input) }, null, 2) + '\n');
  return 0;
}

/** Render decoded hookData as the JSON shape printed by `hook decode` (and embedded in `verify`). */
export function hookDataToJson(d: DecodedHookData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (d.forwardRecipient !== undefined) out.forwardRecipient = d.forwardRecipient;
  if (d.metadata !== undefined) {
    const m: Record<string, unknown> = {};
    if (d.metadata.memo) m.memo = memoJson(d.metadata.memo);
    if (d.metadata.anchorTransactionId !== undefined) m.anchorTransactionId = d.metadata.anchorTransactionId;
    if (d.metadata.routeId !== undefined) m.routeId = d.metadata.routeId;
    if (d.metadata.opaque) m.opaque = hex(d.metadata.opaque);
    out.metadata = m;
  }
  out.unknownEntries = d.unknownEntries.map((e) => ({ type: e.type, bytes: hex(e.bytes) }));
  out.raw = d.raw;
  return out;
}

function decode(argv: string[]): number {
  const outcome = parseCommandArgs(DECODE_SPEC, argv);
  if ('exitCode' in outcome) return outcome.exitCode;
  const input = outcome.parsed.positionals[0];
  if (input === undefined) throw new ArgsError('Missing <hex> argument for hook decode.');
  const out = hookDataToJson(decodeHookData(input));
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  return 0;
}

function hookSync(args: string[]): number {
  const [sub, ...rest] = args;
  try {
    if (sub === 'encode') return encode(rest);
    if (sub === 'decode') return decode(rest);
    if (sub === '--help' || sub === '-h') {
      process.stderr.write('Usage: anchor-cctp hook <encode|decode> [options]\n');
      return 0;
    }
    return emitError(
      sub === undefined ? 'Missing hook subcommand.' : `Unknown hook subcommand "${sub}".`,
      'INVALID_ARGS',
      'Usage: anchor-cctp hook encode|decode. See anchor-cctp hook encode --help.'
    );
  } catch (err: unknown) {
    if (err instanceof AnchorCCTPError) return emitError(err.message, err.code, err.remediation);
    if (err instanceof ArgsError) {
      return emitError(err.message, 'INVALID_ARGS', 'Usage: anchor-cctp hook encode|decode. See anchor-cctp hook encode --help.');
    }
    throw err;
  }
}

/** Build (`encode`) or inspect (`decode`) CCTP hookData with AnchorCCTP metadata. */
export function runHookCommand(args: string[] = []): Promise<number> {
  return new Promise<number>((resolve) => {
    resolve(hookSync(args));
  });
}
