import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { TUNNEL_DOWNLOAD_URL, TUNNEL_ZIP_PER_PLATFORM } from '../src/constants.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

test.each([
  ['the network fails', () => Promise.reject(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND downloads.lambdatest.com') })), 'getaddrinfo ENOTFOUND downloads.lambdatest.com'],
  ['the server refuses it', () => Promise.resolve(new Response('', { status: 403 })), 'HTTP 403'],
])('a failed tunnel download names its URL, the reason and LT_TUNNEL_BIN when %s', async (_, download, reason) => {
  vi.stubEnv('LT_TUNNEL_BIN', '')
  vi.stubEnv('HOME', join(tmpdir(), 'lambdatest-vitest-test-home')) // no cached tunnel there, so the package downloads it
  vi.stubGlobal('fetch', vi.fn(download))
  vi.resetModules() // the tunnel start is kept for the whole run, so each case takes a fresh module
  const { startTunnel } = await import('../src/tunnel.js')

  const error: Error = await startTunnel('user', 'key', 'vitest-test').catch((failure) => failure)

  expect(error.message).toContain(TUNNEL_DOWNLOAD_URL + TUNNEL_ZIP_PER_PLATFORM[process.platform])
  expect(error.message).toContain(`(${reason})`)
  expect(error.message).toContain('set LT_TUNNEL_BIN')
})
