import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRecords, writeRecords } from '../../src/internal/json-record-file.js';
import { ReplayStoreError } from '../../src/errors/index.js';

describe('json record file', () => {
  let dir = '';
  let file = '';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'anchorcctp-records-'));
    file = join(dir, 'records.json');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns one JSON fragment per record, normalising what is on disk', () => {
    writeFileSync(file, '{ "k": { "amount": "007n" } }', 'utf8');
    expect([...loadRecords({}, file)]).toEqual([['k', '{"amount":"7n"}']]);
  });

  it('writes fragments as a JSON object that other owners read back', () => {
    const owner = {};
    writeRecords(owner, file, new Map([['a "quoted" key', '{"n":1}']]));
    expect(readFileSync(file, 'utf8')).toBe('{"a \\"quoted\\" key":{"n":1}}');
    expect(loadRecords({}, file).get('a "quoted" key')).toBe('{"n":1}');
  });

  it('is empty for a missing file and fails closed for a missing parent or a non-object', () => {
    expect(loadRecords({}, file).size).toBe(0);
    expect(() => loadRecords({}, join(dir, 'no', 'records.json'))).toThrow(ReplayStoreError);
    writeFileSync(file, '[]', 'utf8');
    expect(() => loadRecords({}, file)).toThrow('expected a JSON object');
  });
});
