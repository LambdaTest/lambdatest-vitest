export interface LambdaTestOptions {
  /**
   * Which LambdaTest grid runs the browser. `playwright` (the default) uses the Playwright endpoint through Vitest's
   * Playwright provider; `selenium` uses the Selenium hub through Vitest's WebdriverIO provider, for Safari and older
   * browsers, and needs `@vitest/browser-webdriverio` installed.
   */
  via?: 'playwright' | 'selenium'
  /** The operating system, such as `Windows 11` or `macOS Tahoe`. Default `Windows 11`. */
  platform?: string
  /** Default `latest`. */
  browserVersion?: string
  /** The LambdaTest browser when it differs from the Vitest instance's, such as `MicrosoftEdge` for a `chromium` instance. */
  browserName?: string
  /** Default: the project's folder name. */
  build?: string
  /** The session name. Default: the Vitest project name, or the browser. */
  name?: string
  /** A tunnel you already run. Without it, the package starts one for the run and stops it at the end. */
  tunnelName?: string
  /** Any other `LT:Options` capability, such as `video`, `console`, `network` or `resolution`. */
  ltOptions?: Record<string, unknown>
}
