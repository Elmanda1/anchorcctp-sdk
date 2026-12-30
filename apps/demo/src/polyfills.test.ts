import { describe, expect, it } from 'vitest';
import { ensureBuffer } from './polyfills';

describe('ensureBuffer', () => {
  it('installs a working Buffer when the runtime has none', async () => {
    const scope: { Buffer?: typeof Buffer } = {};
    await ensureBuffer(scope);
    expect(scope.Buffer?.from('ab').toString('hex')).toBe('6162');
  });

  it('leaves an existing Buffer alone', async () => {
    const existing = { marker: true };
    const scope = { Buffer: existing };
    await ensureBuffer(scope);
    expect(scope.Buffer).toBe(existing);
  });
});
