// Expected-failure tests pinning known bugs. See docs/KNOWN-BUGS.md.
// Each asserts the CORRECT behavior. When a bug is fixed the test passes, the
// `.failing` wrapper turns red, and the fixer must convert it to a plain `test`.
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from './helpers.js';

describe('known bugs (expected failures)', () => {
  test.failing('KB-2 unknown command exits non-zero', async () => {
    const { code } = await runCli(['bogus']);
    expect(code).not.toBe(0);
  });

  test.failing('KB-3 init --help does not write stellar.toml', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'anchorcctp-kb3-'));
    try {
      await runCli(['init', '--help'], {}, { cwd: dir });
      expect(existsSync(join(dir, 'stellar.toml'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.failing('KB-4 verify without attestation base URL prints a JSON error on stdout', async () => {
    const { stdout } = await runCli(['verify', '0x' + 'ab'.repeat(32)], {
      CIRCLE_ATTESTATION_BASE_URL: '',
    });
    expect(() => JSON.parse(stdout)).not.toThrow();
    expect(JSON.parse(stdout)).toHaveProperty('code');
  });
});
