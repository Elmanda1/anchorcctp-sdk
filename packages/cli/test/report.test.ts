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
});
