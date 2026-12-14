// Expected-failure tests pinning known bugs. See docs/KNOWN-BUGS.md.
// `it.fails` passes while the bug exists; once fixed, convert to a plain `it`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildSync } from 'esbuild'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const demoRoot = resolve(__dirname, '..')

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer()
    srv.once('error', rej)
    srv.listen(0, () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => res(port))
    })
  })
}

describe('known bugs: demo server (expected failures)', () => {
  let child: ChildProcess | undefined
  let tmp = ''
  let base = ''

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'anchorcctp-kb5-'))
    const outfile = join(tmp, 'serve.cjs')
    buildSync({
      entryPoints: [join(demoRoot, 'server/serve.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile,
      logLevel: 'silent',
    })
    const port = await freePort()
    base = `http://localhost:${port}`
    child = spawn(process.execPath, [outfile], {
      cwd: demoRoot,
      env: { ...process.env, SIM_MODE: 'true', PORT: String(port) },
      stdio: 'ignore',
    })
    const deadline = Date.now() + 10_000
    for (;;) {
      try {
        const res = await fetch(`${base}/api/config`, { signal: AbortSignal.timeout(1000) })
        if (res.status > 0) break
      } catch {
        if (Date.now() > deadline) throw new Error('demo server did not start within 10s')
        await new Promise((r) => setTimeout(r, 200))
      }
    }
  }, 20_000)

  afterAll(() => {
    if (child?.pid) {
      try {
        process.kill(child.pid)
      } catch {
        // already exited
      }
    }
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })

  it.fails('KB-5 POST non-JSON body to /api/receive/settle gets a 400', async () => {
    const res = await fetch(`${base}/api/receive/settle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body: 'not json',
      signal: AbortSignal.timeout(3000),
    })
    expect(res.status).toBe(400)
  })
})
