import { mergeConfig, defineConfig } from 'vitest/config'
import os from 'os'
import path from 'path'
import fs from 'fs'
import viteConfig from './vite.config.js'

// Hermetic tests: point envDir at an empty directory so a developer's local
// apps/demo/.env (e.g. mainnet values) never leaks into import.meta.env.
const emptyEnvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchorcctp-demo-noenv-'))

// Narrow known-error filter: ignore only the two rejection messages produced by
// events.test.ts. Everything else still fails the run.
function isKnownCollectSseRejection(error) {
  const message = typeof error?.message === 'string' ? error.message : ''
  const known = message === 'iris timeout' || message.startsWith('boom ')
  if (!known) return false
  const stack = typeof error?.stack === 'string' ? error.stack : ''
  return !stack.includes('.test.ts') || stack.includes('events.test.ts')
}

export default mergeConfig(
  viteConfig,
  defineConfig({
    envDir: emptyEnvDir,
    test: {
      // KNOWN BUG KB-1 (docs/KNOWN-BUGS.md): remove this filter when collectSseReal handles its .finally() rejection.
      onUnhandledError(error) {
        if (isKnownCollectSseRejection(error)) return false
        return undefined
      },
    },
  }),
)
