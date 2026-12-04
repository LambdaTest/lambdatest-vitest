import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import AdmZip from 'adm-zip'
import {
  TUNNEL_CACHE_DIR,
  TUNNEL_DOWNLOAD_URL,
  TUNNEL_START_TIMEOUT_MS,
  TUNNEL_STOP_TIMEOUT_MS,
  TUNNEL_ZIP_PER_PLATFORM,
} from './constants.js'

// One tunnel serves the whole Vitest run, however many browser instances it has.
let tunnelProcess: ChildProcess | undefined
let tunnelInfoPort = 0
let tunnelReady: Promise<void> | undefined

// startTunnel starts the run's tunnel the first time it is called, and resolves once the tunnel is connected.
// It runs the tunnel binary itself, the one @lambdatest/node-tunnel downloads, so a failed start can name its reason
// from the tunnel's log.
export function startTunnel(user: string, accessKey: string, tunnelName: string): Promise<void> {
  tunnelReady ??= (async () => {
    const binaryPath = await tunnelBinary()
    tunnelInfoPort = await new Promise<number>((resolve, reject) => {
      const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo
        server.close(() => resolve(port))
      })
    })
    const logFile = join(tmpdir(), `lambdatest-${tunnelName}.log`)
    const args = ['--user', user, '--key', accessKey, '--tunnelName', tunnelName, '--infoAPIPort', String(tunnelInfoPort), '--controller', 'npm', '--logFile', logFile]
    tunnelProcess = spawn(binaryPath, args, { stdio: 'ignore' })
    process.once('exit', () => tunnelProcess?.kill()) // a run that ends without closing Vitest must not leave the tunnel behind
    for (const deadline = Date.now() + TUNNEL_START_TIMEOUT_MS; Date.now() < deadline; await sleep(1000)) {
      if (tunnelProcess.exitCode !== null) {
        const lastError = (await readFile(logFile, 'utf8').catch(() => '')).split('\n').findLast((line) => line.includes('"level":"error"'))
        const reason = lastError?.match(/"msg":"([^"]*)"/)?.[1] ?? `exit code ${tunnelProcess.exitCode}`
        throw new Error(`the LambdaTest tunnel could not start (${reason}); check LT_USERNAME and LT_ACCESS_KEY, and see ${logFile}`)
      }
      const info = await fetch(`http://127.0.0.1:${tunnelInfoPort}/api/v1.0/info`).then((response) => response.text()).catch(() => '')
      if (info.includes('SUCCESS')) return console.log(`[lambdatest] tunnel ${tunnelName} connected`)
    }
    tunnelProcess.kill()
    throw new Error(`the LambdaTest tunnel did not connect within ${TUNNEL_START_TIMEOUT_MS / 1000} s; see ${logFile}`)
  })()
  return tunnelReady
}

// stopTunnel asks the tunnel to disconnect, so the grid drops it at once, and kills it if it has not exited in time.
export async function stopTunnel(): Promise<void> {
  const runningTunnel = tunnelProcess
  if (!runningTunnel || runningTunnel.exitCode !== null || runningTunnel.signalCode !== null) return
  const exited = new Promise((resolve) => runningTunnel.once('exit', resolve))
  await fetch(`http://127.0.0.1:${tunnelInfoPort}/api/v1.0/stop`, { method: 'DELETE', signal: AbortSignal.timeout(TUNNEL_STOP_TIMEOUT_MS) }).catch(() => {})
  await Promise.race([exited, sleep(TUNNEL_STOP_TIMEOUT_MS)])
  runningTunnel.kill()
}

// tunnelBinary returns LT_TUNNEL_BIN when set, else the cached binary, downloading it on first use.
async function tunnelBinary(): Promise<string> {
  if (process.env.LT_TUNNEL_BIN) return process.env.LT_TUNNEL_BIN
  const cacheDir = join(homedir(), ...TUNNEL_CACHE_DIR)
  const binaryPath = join(cacheDir, process.platform === 'win32' ? 'LT.exe' : 'LT')
  if (existsSync(binaryPath)) return binaryPath
  const zipPath = TUNNEL_ZIP_PER_PLATFORM[process.platform]
  if (!zipPath) throw new Error(`there is no LambdaTest tunnel binary for ${process.platform}; set LT_TUNNEL_BIN to one`)
  const downloadUrl = TUNNEL_DOWNLOAD_URL + zipPath
  try {
    const response = await fetch(downloadUrl)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    await mkdir(cacheDir, { recursive: true })
    new AdmZip(Buffer.from(await response.arrayBuffer())).extractAllTo(cacheDir, true)
  } catch (error) {
    // fetch reports a network failure as "fetch failed", with the reason, such as a DNS or proxy error, in its cause
    const failure = error as Error
    const reason = failure.cause instanceof Error ? failure.cause.message : failure.message
    throw new Error(`could not download the LambdaTest tunnel from ${downloadUrl} (${reason}); download and unzip it yourself, and set LT_TUNNEL_BIN to the LT binary in it`, { cause: error })
  }
  await chmod(binaryPath, 0o755)
  return binaryPath
}
