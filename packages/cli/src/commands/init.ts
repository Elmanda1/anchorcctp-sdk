import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  CCTP_DOMAINS,
  getDomainMeta,
  InvalidDomainError,
  MAINNET_FORWARDER,
  TESTNET_FORWARDER,
  TESTNET_USDC_ISSUER,
} from '@anchor-cctp/core-sdk';
import { StrKey } from '@stellar/stellar-sdk';

import { failNotInteger, parseCommandArgs, parseIntegerStrict, type ArgSpec } from '../args.js';

const MAINNET_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

const NETWORKS = [
  { name: 'testnet', issuer: TESTNET_USDC_ISSUER, forwarder: TESTNET_FORWARDER },
  { name: 'mainnet', issuer: MAINNET_USDC_ISSUER, forwarder: MAINNET_FORWARDER },
] as const;

type NetworkName = (typeof NETWORKS)[number]['name'];

type NetworkPair =
  | { ok: true; issuer: string; forwarder: string; network?: NetworkName; assumedTestnetIssuer: boolean }
  | { ok: false; error: string; remediation: string };

/**
 * Picks the issuer and forwarder to publish. USDC burned to another network's
 * forwarder is permanently stuck, so Circle's known addresses must never be mixed.
 */
function resolveNetworkPair(issuer: string | undefined, forwarder: string | undefined): NetworkPair {
  const issuerNet = NETWORKS.find((n) => n.issuer === issuer);
  const forwarderNet = NETWORKS.find((n) => n.forwarder === forwarder);

  if (issuer === undefined) {
    if (forwarder === undefined || forwarderNet) {
      const net = forwarderNet ?? NETWORKS[0];
      return { ok: true, issuer: net.issuer, forwarder: net.forwarder, network: net.name, assumedTestnetIssuer: false };
    }
    return { ok: true, issuer: TESTNET_USDC_ISSUER, forwarder, assumedTestnetIssuer: true };
  }

  if (forwarder === undefined) {
    if (issuerNet) {
      return { ok: true, issuer, forwarder: issuerNet.forwarder, network: issuerNet.name, assumedTestnetIssuer: false };
    }
    return {
      ok: false,
      error: `No known forwarder for usdc-issuer "${issuer}"`,
      remediation: `Pass --forwarder for this issuer's network (testnet: ${TESTNET_FORWARDER}, mainnet: ${MAINNET_FORWARDER}).`,
    };
  }

  if (issuerNet && forwarderNet && issuerNet !== forwarderNet) {
    return {
      ok: false,
      error: `usdc-issuer is on ${issuerNet.name} but forwarder is on ${forwarderNet.name}`,
      remediation: `Use the ${issuerNet.name} forwarder ${issuerNet.forwarder} or omit --forwarder.`,
    };
  }

  const network = issuerNet === forwarderNet ? issuerNet?.name : undefined;
  return { ok: true, issuer, forwarder, network, assumedTestnetIssuer: false };
}

export interface InitOptions {
  domain?: number;
  usdcIssuer?: string;
  forwarder?: string;
  dustCollector?: string;
  output?: string;
  force?: boolean;
}

const INIT_SPEC: ArgSpec = {
  command: 'init',
  positionals: [],
  flags: {
    '--domain': 'value',
    '--usdc-issuer': 'value',
    '--forwarder': 'value',
    '--dust-collector': 'value',
    '--output': 'value',
    '--force': 'boolean',
  },
};

export function runInitCommand(args: string[]): Promise<number> {
  return new Promise<number>((resolve) => {
    resolve(initSync(args));
  });
}

/** Empty string counts as unset (matches the previous `||` behaviour for `--output ''` etc.). */
function orDefault(value: string | undefined, fallback: string): string {
  return value === undefined || value === '' ? fallback : value;
}

function initSync(args: string[]): number {
  const outcome = parseCommandArgs(INIT_SPEC, args);
  if ('exitCode' in outcome) return outcome.exitCode;
  const f = outcome.parsed.flags;
  const options: InitOptions = {};
  if (typeof f['--domain'] === 'string') {
    const d = parseIntegerStrict(f['--domain']);
    if (d === undefined) return failNotInteger('--domain', f['--domain']);
    options.domain = d;
  }
  if (typeof f['--usdc-issuer'] === 'string') options.usdcIssuer = f['--usdc-issuer'];
  if (typeof f['--forwarder'] === 'string') options.forwarder = f['--forwarder'];
  if (typeof f['--dust-collector'] === 'string') options.dustCollector = f['--dust-collector'];
  if (typeof f['--output'] === 'string') options.output = f['--output'];
  if (f['--force']) options.force = true;

  const domainId = options.domain ?? 27;

  try {
    getDomainMeta(domainId);
  } catch (err) {
    if (err instanceof InvalidDomainError) {
      process.stdout.write(JSON.stringify({
        error: err.message,
        code: err.code,
        remediation: err.remediation
      }, null, 2) + '\n');
      process.stderr.write(`[ERROR] ${err.message}\n`);
      return 1;
    }
    throw err;
  }

  const suppliedIssuer = options.usdcIssuer === '' ? undefined : options.usdcIssuer;
  const suppliedForwarder = options.forwarder === '' ? undefined : options.forwarder;
  const outputPath = orDefault(options.output, './stellar.toml');

  // Checksums matter: a mistyped forwarder strands the USDC sent to it
  // Validate StrKey for usdcIssuer
  if (suppliedIssuer !== undefined && !StrKey.isValidEd25519PublicKey(suppliedIssuer)) {
    process.stdout.write(JSON.stringify({
      error: `Invalid usdc-issuer address: "${suppliedIssuer}"`,
      code: 'INVALID_CONFIG',
      remediation: 'Provide a valid Stellar G... public key; a mistyped character fails the checksum.'
    }, null, 2) + '\n');
    process.stderr.write(`[ERROR] Invalid usdc-issuer address\n`);
    return 1;
  }

  // Validate StrKey for forwarder (contract only: an account cannot forward)
  if (suppliedForwarder !== undefined && !StrKey.isValidContract(suppliedForwarder)) {
    process.stdout.write(JSON.stringify({
      error: `Invalid forwarder address: "${suppliedForwarder}"`,
      code: 'INVALID_CONFIG',
      remediation: 'Provide a valid Stellar C... contract ID; a mistyped character fails the checksum.'
    }, null, 2) + '\n');
    process.stderr.write(`[ERROR] Invalid forwarder address\n`);
    return 1;
  }

  // Validate dust collector if provided (optional — omit if not given)
  if (options.dustCollector !== undefined) {
    if (!StrKey.isValidEd25519PublicKey(options.dustCollector)) {
      process.stdout.write(JSON.stringify({
        error: `Invalid dust-collector address: "${options.dustCollector}"`,
        code: 'INVALID_CONFIG',
        remediation: 'Provide a valid Stellar G... public key (a mistyped character fails the checksum) or omit --dust-collector.'
      }, null, 2) + '\n');
      process.stderr.write(`[ERROR] Invalid dust-collector address\n`);
      return 1;
    }
  }

  const pair = resolveNetworkPair(suppliedIssuer, suppliedForwarder);
  if (!pair.ok) {
    process.stdout.write(JSON.stringify({
      error: pair.error,
      code: 'INVALID_CONFIG',
      remediation: pair.remediation
    }, null, 2) + '\n');
    process.stderr.write(`[ERROR] ${pair.error}\n`);
    return 1;
  }
  const { issuer: usdcIssuer, forwarder: forwarderAddress } = pair;

  // Path security: block relative paths with .. segments (traversal)
  const fullPath = resolve(outputPath);
  if (outputPath.includes('..') && !options.force) {
    process.stdout.write(JSON.stringify({
      error: `Output path contains traversal: "${outputPath}"`,
      code: 'PATH_SECURITY',
      remediation: 'Use a safe path or pass --force to override.'
    }, null, 2) + '\n');
    process.stderr.write(`[ERROR] Path traversal blocked\n`);
    return 1;
  }

  // Refuse to overwrite existing file without --force
  if (existsSync(fullPath) && !options.force) {
    process.stdout.write(JSON.stringify({
      error: `File already exists: "${outputPath}". Refusing to overwrite without --force.`,
      code: 'FILE_EXISTS',
      remediation: 'Pass --force to overwrite, or choose a different --output path.'
    }, null, 2) + '\n');
    process.stderr.write(`[ERROR] File exists, use --force to overwrite\n`);
    return 1;
  }

  const supportedDomains = Object.values(CCTP_DOMAINS)
    .map((d) => d.domainId)
    .filter((id) => id !== domainId);

  const lines: string[] = [
    '# Auto-generated CCTP configuration for Stellar Anchor',
    '[[CURRENCIES]]',
    'code = "USDC"',
    `issuer = "${usdcIssuer}"`,
    `cctp_domain = ${String(domainId)}`,
    `cctp_forwarder = "${forwarderAddress}"`,
    '',
    '[CCTP]',
    `CCTP_DOMAIN = ${String(domainId)}`,
    `FORWARDER_ADDRESS = "${forwarderAddress}"`,
    `SUPPORTED_SOURCE_DOMAINS = [${supportedDomains.join(', ')}]`,
    'DUST_HANDLING = "collector_sweep"',
  ];

  if (options.dustCollector) {
    lines.push(`DUST_COLLECTOR_ACCOUNT = "${options.dustCollector}"`);
  }

  lines.push('');

  const configBlock = lines.join('\n');

  try {
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, configBlock, 'utf8');

    const result = {
      success: true,
      configBlock,
      writtenPath: outputPath
    };

    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.stderr.write(`[INFO] stellar.toml CCTP block generated at ${outputPath}\n`);
    if (pair.network) process.stderr.write(`[INFO] Network: ${pair.network}\n`);
    if (pair.assumedTestnetIssuer) {
      process.stderr.write('[WARN] Assumed the testnet USDC issuer for a custom forwarder; pass --usdc-issuer for mainnet.\n');
    }
    // A known issuer with no network means the forwarder is nobody's Circle forwarder.
    const issuerNet = NETWORKS.find((n) => n.issuer === usdcIssuer);
    if (issuerNet && !pair.network) {
      process.stderr.write(
        `[WARN] ${forwarderAddress} is not Circle's ${issuerNet.name} forwarder (${issuerNet.forwarder}); USDC sent to a wrong forwarder is stuck.\n`
      );
    }
    if (domainId !== 27) {
      process.stderr.write(
        `[WARN] Stellar's CCTP domain is 27; this file will advertise domain ${String(domainId)} next to a Stellar forwarder.\n`
      );
    }
    return 0;
  } catch (err: unknown) {
    process.stdout.write(JSON.stringify({
      error: `Failed to write file: ${(err as Error).message}`,
      code: 'WRITE_ERROR',
      remediation: 'Check output directory permissions and path.'
    }, null, 2) + '\n');
    process.stderr.write(`[ERROR] Failed to write file: ${(err as Error).message}\n`);
    return 1;
  }
}
