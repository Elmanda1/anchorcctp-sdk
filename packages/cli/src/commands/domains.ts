import { CCTP_DOMAINS } from '@anchor-cctp/core-sdk';
import { parseCommandArgs, type ArgSpec } from '../args.js';

const DOMAINS_SPEC: ArgSpec = { command: 'domains', positionals: [], flags: {} };

export function runDomainsCommand(args: string[] = []): Promise<number> {
  return new Promise<number>((resolve) => {
    resolve(domainsSync(args));
  });
}

function domainsSync(args: string[]): number {
  const outcome = parseCommandArgs(DOMAINS_SPEC, args);
  if ('exitCode' in outcome) return outcome.exitCode;
  const domainsList = Object.values(CCTP_DOMAINS);
  process.stdout.write(JSON.stringify(domainsList, null, 2) + '\n');
  return 0;
}
