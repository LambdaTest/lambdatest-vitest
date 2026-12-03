import { PlaywrightBrowserProvider } from '@vitest/browser-playwright'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { lambdatest } from '../src/index.js'
import { LambdaTestStatusReporter } from '../src/status-reporter.js'

// The parts of Vitest's TestProject the two Vitest providers and the package touch.
function fakeProject(browser: string) {
  const vitest = { reporters: [] as unknown[], closeHandlers: [] as unknown[], config: { teardownTimeout: 0 }, onClose(handler: unknown) { this.closeHandlers.push(handler) } }
  return { name: '', config: { root: '/work/my-app', browser: { name: browser } }, browser: { registerCommand() {} }, vitest } as any
}

function playwrightCapabilities(provider: any) {
  const wsEndpoint: string = provider.options.connectOptions.wsEndpoint
  return { endpoint: wsEndpoint.split('?')[0], ...JSON.parse(decodeURIComponent(wsEndpoint.split('capabilities=')[1])) }
}

beforeEach(() => {
  vi.stubEnv('LT_USERNAME', 'user')
  vi.stubEnv('LT_ACCESS_KEY', 'key')
})
afterEach(() => vi.unstubAllEnvs())

test('the Playwright route maps the browser, fills LT:Options from the defaults and adds the reporter once', () => {
  const project = fakeProject('firefox')
  const provider: any = lambdatest().providerFactory(project)
  lambdatest().providerFactory(project)

  const capabilities = playwrightCapabilities(provider)
  expect(capabilities.endpoint).toBe('wss://cdp.lambdatest.com/playwright')
  expect(capabilities.browserName).toBe('pw-firefox')
  expect(capabilities.browserVersion).toBe('latest')
  expect(capabilities['LT:Options']).toMatchObject({
    platform: 'Windows 11', build: 'my-app', name: 'firefox', user: 'user', accessKey: 'key', tunnel: true, plugin: 'node_js-vitest',
    tunnelName: expect.stringMatching(/^vitest-/), playwrightClientVersion: expect.stringMatching(/^\d+\.\d+\.\d+/),
  })
  expect(project.config.browser.connectTimeout).toBe(300_000)
  expect(project.config.browser.headless).toBe(true)
  expect(project.vitest.reporters).toEqual([expect.any(LambdaTestStatusReporter)])
  expect(project.vitest.closeHandlers).toHaveLength(1)
})

test('options override the defaults, and a given tunnel is used as is', () => {
  const project = fakeProject('chromium')
  project.config.browser.connectTimeout = 90_000
  const provider: any = lambdatest({
    platform: 'macOS Tahoe', browserVersion: '150', browserName: 'MicrosoftEdge', build: 'nightly', name: 'smoke', tunnelName: 'my-tunnel', ltOptions: { video: false },
  }).providerFactory(project)

  const capabilities = playwrightCapabilities(provider)
  expect(capabilities.endpoint).toBe('wss://cdp.lambdatest.com/playwright')
  expect(capabilities).toMatchObject({ browserName: 'MicrosoftEdge', browserVersion: '150' })
  expect(capabilities['LT:Options']).toMatchObject({ platform: 'macOS Tahoe', build: 'nightly', name: 'smoke', tunnelName: 'my-tunnel', video: false })
  expect(project.config.browser.connectTimeout).toBe(90_000)
})

test('the test page is opened by a name that goes through the tunnel, for Safari and WebKit', async () => {
  const openPage = vi.spyOn(PlaywrightBrowserProvider.prototype, 'openPage').mockResolvedValue()
  const provider = lambdatest({ tunnelName: 'my-tunnel' }).providerFactory(fakeProject('webkit'))

  await provider.openPage('session', 'http://127.0.0.1:23315/__vitest_test__/?sessionId=session', { parallel: false })

  expect(openPage).toHaveBeenCalledWith('session', 'http://localhost.lambdatest.com:23315/__vitest_test__/?sessionId=session', { parallel: false })
})

test('the browser server lets the localhost alias through the host check of Vite', async () => {
  const contribution: any = await lambdatest().serverFactory()
  const browserConfig: any = await contribution.config({ test: {} }, { isPackageExists: () => false })

  expect(browserConfig.server.allowedHosts).toEqual(['localhost.lambdatest.com'])
})

test('the Selenium route points WebdriverIO at the hub', () => {
  const project = fakeProject('safari')
  const provider: any = lambdatest({ via: 'selenium', platform: 'macOS Tahoe' }).providerFactory(project)

  expect(provider.name).toBe('webdriverio')
  expect(project.config.browser.headless).toBeUndefined()
  expect(provider.options).toMatchObject({ hostname: 'hub.lambdatest.com', port: 443, protocol: 'https', path: '/wd/hub', user: 'user', key: 'key' })
  expect(provider.options.capabilities['LT:Options']).toMatchObject({ platformName: 'macOS Tahoe', build: 'my-app', name: 'safari', tunnel: true, idleTimeout: 600 })
})

test('a run without credentials fails with what to set', () => {
  vi.stubEnv('LT_ACCESS_KEY', '')
  expect(() => lambdatest().providerFactory(fakeProject('chromium'))).toThrow('set LT_USERNAME and LT_ACCESS_KEY')
})

test('each session is marked from its own tests right before its browser closes', async () => {
  const evaluate = vi.fn()
  const executeScript = vi.fn()
  const vitest: any = { logger: { log() {}, warn() {} } }
  const playwrightProject = { name: 'chromium' }
  const seleniumProject = { name: 'safari' }
  const playwrightProvider = { name: 'playwright', browser: {}, pages: new Map([['session', { evaluate }]]) }
  const seleniumProvider = { name: 'webdriverio', browser: { executeScript } }
  const closedProvider = { name: 'playwright', browser: null }
  const testModule = (project: unknown, states: string[]) => ({ project, children: { allTests: () => states.map((state) => ({ result: () => ({ state }) })) } })
  const reporter = new LambdaTestStatusReporter(vitest)

  reporter.onTestRunStart()
  reporter.onTestModuleEnd(testModule(playwrightProject, ['passed', 'failed', 'passed']) as any)
  reporter.onTestModuleEnd(testModule(seleniumProject, ['passed', 'skipped']) as any)
  reporter.onTestRunEnd([], [])
  await reporter.markSession(playwrightProject as any, playwrightProvider)
  await reporter.markSession(seleniumProject as any, seleniumProvider)
  await reporter.markSession({ name: 'webkit' } as any, closedProvider)

  expect(evaluate).toHaveBeenCalledWith(expect.any(Function), 'lambdatest_action: {"action":"setTestStatus","arguments":{"status":"failed","remark":"2 passed, 1 failed"}}')
  expect(executeScript).toHaveBeenCalledWith('lambda-hook: {"action":"setTestStatus","arguments":{"status":"passed","remark":"1 passed, 0 failed"}}', [])

  reporter.onTestRunEnd([], [new Error('unhandled')])
  await reporter.markSession(seleniumProject as any, seleniumProvider)
  expect(executeScript).toHaveBeenLastCalledWith('lambda-hook: {"action":"setTestStatus","arguments":{"status":"failed","remark":"1 passed, 0 failed"}}', [])
})
