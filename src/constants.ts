// The LambdaTest grid endpoints.
export const GRID_ENDPOINTS = { playwright: 'wss://cdp.lambdatest.com/playwright', seleniumHost: 'hub.lambdatest.com' }

// Vitest's Playwright browser names, as the LambdaTest Playwright endpoint calls them.
export const PLAYWRIGHT_BROWSER_NAMES: Record<string, string> = { chromium: 'Chrome', firefox: 'pw-firefox', webkit: 'pw-webkit' }

// Tags each session as a Vitest run, for the dashboard and analytics.
export const FRAMEWORK_PLUGIN = 'node_js-vitest'

// A public name for 127.0.0.1. Safari and WebKit send loopback addresses straight to the cloud machine, bypassing the
// tunnel, so the test page is opened by this name instead, which goes through the tunnel to this machine.
export const LOCALHOST_ALIAS = 'localhost.lambdatest.com'
export const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]']

export const DEFAULT_PLATFORM = 'Windows 11'
export const DEFAULT_BROWSER_VERSION = 'latest'
// How long a session may wait in the grid's queue before the connection gives up.
export const GRID_CONNECT_TIMEOUT_MS = 300_000
// How long the hub keeps a Selenium session that gets no commands, as a browser that has finished its tests stays open
// until Vitest closes it, while the run's other browsers finish. The hub's default is 120 s.
export const SELENIUM_IDLE_TIMEOUT_S = 600

// The tunnel binary, from the same place @lambdatest/node-tunnel downloads it, and cached where that package caches it.
export const TUNNEL_DOWNLOAD_URL = 'https://downloads.lambdatest.com/tunnel/v3/'
export const TUNNEL_ZIP_PER_PLATFORM: Record<string, string> = {
  darwin: 'mac/64bit/LT_Mac.zip',
  linux: 'linux/64bit/LT_Linux.zip',
  win32: 'windows/64bit/LT_Windows.zip',
}
export const TUNNEL_CACHE_DIR = ['.lambdatest', 'v3']
export const TUNNEL_START_TIMEOUT_MS = 60_000
export const TUNNEL_STOP_TIMEOUT_MS = 5_000
