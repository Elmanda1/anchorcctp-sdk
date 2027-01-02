import * as nodeFs from 'node:fs';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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

  it('sees a same-length record written by another instance', () => {
    const a = {};
    const b = {};
    writeRecords(a, file, new Map([['k', '{"n":1}']]));
    expect(loadRecords(a, file).get('k')).toBe('{"n":1}');

    writeRecords(b, file, new Map([['k', '{"n":2}']]));
    expect(loadRecords(a, file).get('k')).toBe('{"n":2}');
  });

  it('sees an in-place rewrite that keeps size and mtime', async () => {
    const owner = {};
    // A whole-second mtime, so it can be restored exactly.
    const mtime = 1_700_000_000;
    writeFileSync(file, '{"k":{"n":1}}', 'utf8');
    utimesSync(file, mtime, mtime);
    expect(loadRecords(owner, file).get('k')).toBe('{"n":1}');

    // Outlast a coarse filesystem clock, so ctime can move.
    await new Promise((resolve) => setTimeout(resolve, 20));
    writeFileSync(file, '{"k":{"n":2}}', 'utf8');
    utimesSync(file, mtime, mtime);
    expect(loadRecords(owner, file).get('k')).toBe('{"n":2}');
  });

  it('does not cache a file that changed while it was read', () => {
    const owner = {};
    writeFileSync(file, '{"k":{"n":1}}', 'utf8');
    const proc = process as unknown as { getBuiltinModule: (name: string) => unknown };
    const real = proc.getBuiltinModule.bind(proc);
    const racingFs = {
      ...nodeFs,
      readFileSync: (fd: number, encoding: 'utf8'): string => {
        const content = readFileSync(fd, encoding);
        writeFileSync(file, '{"k":{"n":22}}', 'utf8');
        return content;
      },
    };
    const spy = jest
      .spyOn(proc, 'getBuiltinModule')
      .mockImplementation((name) => (name === 'node:fs' ? racingFs : real(name)));
    try {
      expect(loadRecords(owner, file).get('k')).toBe('{"n":1}');
    } finally {
      spy.mockRestore();
    }
    expect(loadRecords(owner, file).get('k')).toBe('{"n":22}');
  });

  it('closes the temp file descriptor before rename on win32 so NTFS does not throw EPERM', () => {
    const events: string[] = [];
    const fakeFd = 999;
    const proc = process as unknown as {
      platform: string;
      getBuiltinModule: (name: string) => unknown;
    };
    const origPlatform = proc.platform;
    const real = proc.getBuiltinModule.bind(proc);
    const orderedFs = {
      ...nodeFs,
      openSync: (p: nodeFs.PathLike, flags: nodeFs.OpenMode, mode?: nodeFs.Mode): number => {
        if (String(p).endsWith('.tmp')) {
          events.push('open-tmp');
          return fakeFd;
        }
        return nodeFs.openSync(p, flags, mode);
      },
      writeFileSync: (fdOrPath: number | nodeFs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView) => {
        if (fdOrPath === fakeFd) {
          events.push('write-tmp');
          return;
        }
        nodeFs.writeFileSync(fdOrPath, data);
      },
      fsyncSync: (fd: number) => {
        if (fd === fakeFd) {
          events.push('fsync-tmp');
          return;
        }
        nodeFs.fsyncSync(fd);
      },
      fstatSync: ((fd: number, opts?: nodeFs.StatSyncOptions) => {
        if (fd === fakeFd) {
          return { dev: 1n, ino: 2n, size: 11n, mtimeNs: 3n, ctimeNs: 4n } as nodeFs.BigIntStats;
        }
        return nodeFs.fstatSync(fd, opts);
      }) as typeof nodeFs.fstatSync,
      closeSync: (fd: number) => {
        if (fd === fakeFd) {
          events.push('close-tmp');
          return;
        }
        nodeFs.closeSync(fd);
      },
      renameSync: () => {
        events.push('rename-tmp');
      },
    };
    Object.defineProperty(proc, 'platform', { value: 'win32', configurable: true });
    const spy = jest
      .spyOn(proc, 'getBuiltinModule')
      .mockImplementation((name) => (name === 'node:fs' ? orderedFs : real(name)));
    try {
      writeRecords({}, file, new Map([['k', '{"n":1}']]));
    } finally {
      spy.mockRestore();
      Object.defineProperty(proc, 'platform', { value: origPlatform, configurable: true });
    }
    expect(events.indexOf('close-tmp')).toBeGreaterThan(-1);
    expect(events.indexOf('close-tmp')).toBeLessThan(events.indexOf('rename-tmp'));
  });
});
