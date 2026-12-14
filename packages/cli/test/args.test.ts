import { parseCommandArgs, parsePositiveInt, parseIntegerStrict, type ArgSpec } from '../src/args.js';

const SPEC: ArgSpec = { command: 'demo', positionals: ['thing'], flags: { '--name': 'value', '--on': 'boolean' } };

describe('parseCommandArgs', () => {
  let out: string;
  let err: string;
  beforeEach(() => {
    out = '';
    err = '';
    jest.spyOn(process.stdout, 'write').mockImplementation((c) => ((out += String(c)), true));
    jest.spyOn(process.stderr, 'write').mockImplementation((c) => ((err += String(c)), true));
  });
  afterEach(() => jest.restoreAllMocks());

  test('parses flags and positionals', () => {
    expect(parseCommandArgs(SPEC, ['x', '--name', 'v', '--on'])).toEqual({
      parsed: { flags: { '--name': 'v', '--on': true }, positionals: ['x'] },
    });
  });

  test('last repeated flag wins', () => {
    const r = parseCommandArgs(SPEC, ['--name', 'a', '--name', 'b']);
    expect(r).toEqual({ parsed: { flags: { '--name': 'b' }, positionals: [] } });
  });

  test('a lone dash is a positional and negative-looking values are consumed as values', () => {
    expect(parseCommandArgs(SPEC, ['-', '--name', '-5'])).toEqual({
      parsed: { flags: { '--name': '-5' }, positionals: ['-'] },
    });
  });

  test.each([['--help'], ['-h']])('%s prints usage to stderr and exits 0 without stdout', (flag) => {
    expect(parseCommandArgs(SPEC, ['--bogus', flag])).toEqual({ exitCode: 0 });
    expect(out).toBe('');
    expect(err).toContain('Usage: anchor-cctp demo');
    expect(err).toContain('--name <value>');
    expect(err).toContain('--on');
  });

  test('command without flags lists only help', () => {
    parseCommandArgs({ command: 'bare', positionals: [], flags: {} }, ['-h']);
    expect(err).toContain('Usage: anchor-cctp bare\n');
    expect(err).not.toContain('Options:\n  --name');
  });

  test('unknown option', () => {
    expect(parseCommandArgs(SPEC, ['--nope'])).toEqual({ exitCode: 1 });
    expect(JSON.parse(out)).toMatchObject({ code: 'UNKNOWN_OPTION', error: 'Unknown option "--nope" for demo.' });
  });

  test('inherited object keys are not accepted flags', () => {
    expect(parseCommandArgs(SPEC, ['--constructor'])).toEqual({ exitCode: 1 });
    expect(JSON.parse(out).code).toBe('UNKNOWN_OPTION');
  });

  test('missing option value', () => {
    expect(parseCommandArgs(SPEC, ['--name'])).toEqual({ exitCode: 1 });
    expect(JSON.parse(out).code).toBe('MISSING_OPTION_VALUE');
  });

  test('unexpected extra positional', () => {
    expect(parseCommandArgs(SPEC, ['a', 'b'])).toEqual({ exitCode: 1 });
    expect(JSON.parse(out)).toMatchObject({ code: 'UNEXPECTED_ARGUMENT' });
  });
  test('a value flag followed by another flag is a missing value', () => {
    expect(parseCommandArgs(SPEC, ['--name', '--on'])).toEqual({ exitCode: 1 });
    expect(JSON.parse(out)).toMatchObject({ code: 'MISSING_OPTION_VALUE' });
  });

  test('a negative number after a value flag is still a value', () => {
    expect(parseCommandArgs(SPEC, ['--name', '-5'])).toEqual({
      parsed: { flags: { '--name': '-5' }, positionals: [] },
    });
  });

  test('required positionals render as <name> in usage', () => {
    const spec: ArgSpec = { command: 'demo', positionals: ['thing'], requiredPositionals: ['thing'], flags: {} };
    parseCommandArgs(spec, ['--help']);
    expect(err).toContain('demo <thing>');
  });
});

describe('parsePositiveInt', () => {
  test.each([['1', 1], ['30', 30], ['007', 7]])('accepts %s', (raw, n) => {
    expect(parsePositiveInt(raw)).toBe(n);
  });
  test.each(['0', '-5', '1.5', 'abc', '', ' ', '1e3', '5x', '+3', '99999999999999999999'])('rejects %j', (raw) => {
    expect(parsePositiveInt(raw)).toBeUndefined();
  });
});

describe('parseIntegerStrict', () => {
  test.each([['6', 6], ['0', 0], ['-1', -1]])('accepts %s', (raw, n) => {
    expect(parseIntegerStrict(raw)).toBe(n);
  });
  test.each(['abc', '1.5', '', '6abc', '0x1'])('rejects %j', (raw) => {
    expect(parseIntegerStrict(raw)).toBeUndefined();
  });
});
