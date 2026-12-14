// HTTP tests against the real demo server: esbuild-bundles server/serve.ts, spawns it in
// SIM_MODE on a free port, and drives it with fetch (request-body handling, error shapes).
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
      srv.close(() => { res(port); })
    })
  })
}

describe('demo server HTTP: POST body handling', () => {
  let child: ChildProcess | undefined
  let tmp = ''
  let base = ''

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'anchorcctp-http-'))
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
    base = `http://localhost:${String(port)}`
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

  const post = (route: string, body: string) =>
    fetch(`${base}/api/receive/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body,
      signal: AbortSignal.timeout(3000),
    })

  async function expectInvalidJson(res: Response) {
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { code: string; remediation: string } }
    expect(body.error.code).toBe('INVALID_JSON')
    expect(body.error.remediation).toMatch(/valid JSON/)
  }

  it('POST non-JSON body to /api/receive/settle gets a 400', async () => {
    await expectInvalidJson(await post('settle', 'not json'))
  })

  it('POST non-JSON body to /api/receive/initiate gets a 400', async () => {
    await expectInvalidJson(await post('initiate', 'not json'))
  })

  it('POST non-JSON body to the legacy /api/receive:initiate gets a 400 INVALID_JSON', async () => {
    const res = await fetch(`${base}/api/receive:initiate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body: 'not json',
      signal: AbortSignal.timeout(3000),
    })
    await expectInvalidJson(res)
  })

  it('POST empty body gets a 400 INVALID_JSON', async () => {
    await expectInvalidJson(await post('settle', ''))
  })

  it('POST body over the 4096-byte cap still gets 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await post('settle', JSON.stringify({ pad: 'x'.repeat(5000) }))
    expect(res.status).toBe(413)
    const body = (await res.json()) as { error: { code: string } }
    expect(body.error.code).toBe('PAYLOAD_TOO_LARGE')
  })

  it('POST valid JSON {} to /api/receive/settle still gets a JSON response', async () => {
    const res = await post('settle', '{}')
    expect(res.status).toBeGreaterThan(0)
    expect(res.status).not.toBe(0)
    await expect(res.json()).resolves.toBeTypeOf('object')
  })
})
