import { reportFatal } from '../src/report.js';

describe('reportFatal', () => {
  afterEach(() => jest.restoreAllMocks());

  test.each([
    [new Error('boom'), 'boom'],
    ['plain', 'plain'],
  ])('emits INTERNAL_ERROR JSON on stdout, text on stderr, returns 1', (thrown, msg) => {
    let out = '';
    let err = '';
    jest.spyOn(process.stdout, 'write').mockImplementation((c) => ((out += String(c)), true));
    jest.spyOn(process.stderr, 'write').mockImplementation((c) => ((err += String(c)), true));
    expect(reportFatal(thrown)).toBe(1);
    expect(JSON.parse(out)).toMatchObject({ error: msg, code: 'INTERNAL_ERROR' });
    expect(JSON.parse(out).remediation).toContain('report');
    expect(err).toBe(`Fatal error: ${msg}\n`);
  });

  test('redacts URLs embedded in the message on stdout and stderr', () => {
    let out = '';
    let err = '';
    jest.spyOn(process.stdout, 'write').mockImplementation((c) => ((out += String(c)), true));
    jest.spyOn(process.stderr, 'write').mockImplementation((c) => ((err += String(c)), true));
    reportFatal(new Error('request to https://rpc.example/v2/SECRETKEY123?k=SECRETKEY123 failed'));
    expect(out + err).not.toContain('SECRETKEY123');
    expect(JSON.parse(out).error).toBe('request to https://rpc.example failed');
  });
});
