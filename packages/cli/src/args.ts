export interface ArgSpec {
  /** Command name, used in messages. */
  command: string;
  /** Positional placeholder names, e.g. ['txHash']. Empty when none are accepted. */
  positionals: string[];
  /** Subset of positionals shown as required (<name>) in usage. */
  requiredPositionals?: string[];
  /** Accepted flags: 'boolean' takes no value, 'value' consumes the next argument. */
  flags: Record<string, 'boolean' | 'value'>;
}

export interface ParsedArgs {
  flags: Record<string, string | true>;
  positionals: string[];
}

export type ParseOutcome = { parsed: ParsedArgs } | { exitCode: number };

function usageText(spec: ArgSpec): string {
  const pos = spec.positionals.map((p) => (spec.requiredPositionals?.includes(p) ? ` <${p}>` : ` [${p}]`)).join('');
  const flags = Object.entries(spec.flags).map(([name, kind]) => `  ${name}${kind === 'value' ? ' <value>' : ''}`);
  return [
    `Usage: anchor-cctp ${spec.command}${pos}${flags.length ? ' [options]' : ''}`,
    ...(flags.length ? ['Options:', ...flags] : []),
    '  --help, -h',
    '',
  ].join('\n');
}

function fail(error: string, code: string, remediation: string, stderrLine: string): ParseOutcome {
  process.stdout.write(JSON.stringify({ error, code, remediation }, null, 2) + '\n');
  process.stderr.write(`[ERROR] ${stderrLine}\n`);
  return { exitCode: 1 };
}

/**
 * Strictly parse a command's arguments. Prints help (exit 0) or a JSON error
 * (exit 1) itself and returns the exit code; otherwise returns parsed args.
 * Repeated flags: the last occurrence wins.
 */
export function parseCommandArgs(spec: ArgSpec, argv: string[]): ParseOutcome {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stderr.write(usageText(spec));
    return { exitCode: 0 };
  }

  const flags: Record<string, string | true> = {};
  const positionals: string[] = [];
  const help = `Run anchor-cctp ${spec.command} --help for supported options.`;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg.startsWith('-') && arg.length > 1) {
      const kind = Object.prototype.hasOwnProperty.call(spec.flags, arg) ? spec.flags[arg] : undefined;
      if (kind === undefined) {
        return fail(`Unknown option "${arg}" for ${spec.command}.`, 'UNKNOWN_OPTION', help, `Unknown option ${arg}`);
      }
      if (kind === 'boolean') {
        flags[arg] = true;
      } else {
        if (i + 1 >= argv.length) {
          return fail(`Option "${arg}" for ${spec.command} requires a value.`, 'MISSING_OPTION_VALUE', help, `Missing value for ${arg}`);
        }
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
          return fail(`Option "${arg}" for ${spec.command} requires a value.`, 'MISSING_OPTION_VALUE', help, `Missing value for ${arg}`);
        }
        flags[arg] = next;
        i++;
      }
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length > spec.positionals.length) {
    const extra = positionals[spec.positionals.length] ?? '';
    return fail(`Unexpected argument "${extra}" for ${spec.command}.`, 'UNEXPECTED_ARGUMENT', help, `Unexpected argument ${extra}`);
  }

  return { parsed: { flags, positionals } };
}

/** Parse a strictly positive safe integer ("5"); returns undefined for 0, negatives, decimals, junk. */
export function parsePositiveInt(raw: string): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 ? n : undefined;
}

/** Parse a whole integer ("6", "-1"); returns undefined when the text is not purely an integer. */
export function parseIntegerStrict(raw: string): number | undefined {
  if (!/^-?\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : undefined;
}

/** Emit the shared "must be an integer" INVALID_DOMAIN failure. Returns exit code 1. */
export function failNotInteger(flag: string, raw: string): number {
  process.stdout.write(
    JSON.stringify(
      {
        error: `${flag} must be an integer, got "${raw}".`,
        code: 'INVALID_DOMAIN',
        remediation: `Pass an integer CCTP domain ID for ${flag} (e.g. 0 for Ethereum, 6 for Base, 27 for Stellar).`,
      },
      null,
      2
    ) + '\n'
  );
  process.stderr.write(`[ERROR] ${flag} must be an integer, got "${raw}"\n`);
  return 1;
}
