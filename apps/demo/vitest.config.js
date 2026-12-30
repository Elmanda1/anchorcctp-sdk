import { mergeConfig, defineConfig } from 'vitest/config'
import os from 'os'
import path from 'path'
import fs from 'fs'
import viteConfig from './vite.config.js'

// Hermetic tests: point envDir at an empty directory so a developer's local
// apps/demo/.env (e.g. mainnet values) never leaks into import.meta.env.
const emptyEnvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchorcctp-demo-noenv-'))

export default mergeConfig(
  viteConfig,
  defineConfig({
    envDir: emptyEnvDir,
    test: {
      server: {
        // Externalised dependencies bypass the react -> preact aliases and `dedupe`, which would
        // put two runtimes in one tree.
        deps: { inline: [/@phosphor-icons\/react/, /framer-motion/, /node_modules\/preact/] },
      },
    },
  }),
)
