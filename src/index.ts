import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { basename } from 'node:path'
import { playwright } from '@vitest/browser-playwright'
import type { BrowserProvider, BrowserProviderOption, TestProject } from 'vitest/node'
import {
  DEFAULT_BROWSER_VERSION,
  DEFAULT_PLATFORM,
  FRAMEWORK_PLUGIN,
  GRID_CONNECT_TIMEOUT_MS,
  GRID_ENDPOINTS,
  LOCALHOST_ALIAS,
  LOOPBACK_HOSTNAMES,
  PLAYWRIGHT_BROWSER_NAMES,
  SELENIUM_IDLE_TIMEOUT_S,
} from './constants.js'
import { LambdaTestStatusReporter } from './status-reporter.js'
import { startTunnel, stopTunnel } from './tunnel.js'
import type { LambdaTestOptions } from './types.js'

export type { LambdaTestOptions } from './types.js'

// The WebdriverIO provider is optional, so it is loaded only when a config asks for the Selenium route.
const require = createRequire(import.meta.url)
const runTunnelName = `vitest-${randomUUID().slice(0, 8)}`
const runReporters = new WeakMap<object, LambdaTestStatusReporter>()

// Vitest's browser server, which both of its providers share, with the tunnel's name for localhost allowed by Vite's
// host check. One function for every lambdatest() call, as Vitest requires all instances of a project to share it.
const vitestServerFactory: (...args: unknown[]) => Promise<any> = playwright().serverFactory
async function serverFactory(...args: any[]) {
  // Vitest 4 hands the project in and builds the server from its options; Vitest 5 asks the contribution's config()
  const vitest4Project = args[0]?.project
  if (vitest4Project) vitest4Project.options = { ...vitest4Project.options, server: { ...vitest4Project.options?.server, allowedHosts: [LOCALHOST_ALIAS] } }
  const contribution = await vitestServerFactory(...args)
  if (typeof contribution.config !== 'function') return contribution
  const config = contribution.config.bind(contribution) // a class instance, so it is changed in place, not spread
  contribution.config = async (...configArgs: unknown[]) => {
    const browserConfig = await config(...configArgs)
    return { ...browserConfig, server: { ...browserConfig.server, allowedHosts: [LOCALHOST_ALIAS] } }
  }
  return contribution
}

/**
 * Runs Vitest browser mode on LambdaTest: use `lambdatest()` where the config had `playwright()`. Credentials come
 * from LT_USERNAME and LT_ACCESS_KEY. The package starts a tunnel for the run, so the cloud browser can load the
 * test page Vitest serves on this machine, and marks each session passed or failed before its browser closes.
 */
export function lambdatest(options: LambdaTestOptions = {}): BrowserProviderOption {
  const viaSelenium = options.via === 'selenium'
  // Vitest checks each instance's browser against the provider's own list, so the option keeps Vitest's provider fields.
  // connectOptions also stops Playwright's prewarm from launching a local browser.
  const vitestProvider: BrowserProviderOption = viaSelenium
    ? require('@vitest/browser-webdriverio').webdriverio()
    : playwright({ connectOptions: { wsEndpoint: '' } })
  return {
    ...vitestProvider,
    serverFactory,
    providerFactory(project: TestProject) {
      const user = process.env.LT_USERNAME
      const accessKey = process.env.LT_ACCESS_KEY
      if (!user || !accessKey) throw new Error('@lambdatest/vitest: set LT_USERNAME and LT_ACCESS_KEY')
      const vitestBrowser = project.config.browser.name
      const platform = options.platform ?? DEFAULT_PLATFORM
      const browserVersion = options.browserVersion ?? DEFAULT_BROWSER_VERSION
      const ltOptions = {
        build: options.build ?? basename(project.config.root),
        name: options.name ?? (project.name || vitestBrowser),
        tunnel: true,
        tunnelName: options.tunnelName ?? runTunnelName,
        plugin: FRAMEWORK_PLUGIN,
        ...options.ltOptions,
      }

      let provider: BrowserProvider
      if (viaSelenium) {
        provider = require('@vitest/browser-webdriverio').webdriverio({
          hostname: GRID_ENDPOINTS.seleniumHost, port: 443, protocol: 'https', path: '/wd/hub', user, key: accessKey,
          connectionRetryTimeout: GRID_CONNECT_TIMEOUT_MS,
          capabilities: { browserVersion, 'LT:Options': { platformName: platform, w3c: true, idleTimeout: SELENIUM_IDLE_TIMEOUT_S, ...ltOptions } },
        }).providerFactory(project)
      } else {
        const capabilities = {
          browserName: options.browserName ?? PLAYWRIGHT_BROWSER_NAMES[vitestBrowser] ?? vitestBrowser,
          browserVersion,
          'LT:Options': { platform, user, accessKey, playwrightClientVersion: require('playwright/package.json').version, ...ltOptions },
        }
        const wsEndpoint = `${GRID_ENDPOINTS.playwright}?capabilities=${encodeURIComponent(JSON.stringify(capabilities))}`
        provider = playwright({ connectOptions: { wsEndpoint, timeout: GRID_CONNECT_TIMEOUT_MS } }).providerFactory(project)
      }

      // A session waits in the grid's queue while the account's parallel sessions are all busy, longer than Vitest's own 60 s
      project.config.browser.connectTimeout ??= GRID_CONNECT_TIMEOUT_MS
      // The browser shows on LambdaTest either way. Headless lets Vitest close a finished browser to free a parallel
      // session for the next one, and run test files side by side in one session. On the Selenium route it would also
      // make the cloud browser headless, so it stays as configured there.
      if (!viaSelenium) project.config.browser.headless = true
      let reporter = runReporters.get(project.vitest)
      if (!reporter) {
        reporter = new LambdaTestStatusReporter(project.vitest)
        runReporters.set(project.vitest, reporter)
        // Vitest reads its reporter list live, so the user's config needs no reporters line
        ;(project.vitest as unknown as { reporters: unknown[] }).reporters.push(reporter)
        project.vitest.onClose(stopTunnel)
      }
      const statusReporter = reporter
      const close = provider.close.bind(provider)
      provider.close = async (...args) => {
        await statusReporter.markSession(project, provider)
        return close(...args)
      }
      const openPage = provider.openPage.bind(provider)
      provider.openPage = async (sessionId, url, openOptions) => {
        if (!options.tunnelName) await startTunnel(user, accessKey, runTunnelName)
        const pageUrl = new URL(url)
        if (LOOPBACK_HOSTNAMES.includes(pageUrl.hostname)) pageUrl.hostname = LOCALHOST_ALIAS
        return openPage(sessionId, pageUrl.toString(), openOptions)
      }
      return provider
    },
  }
}
