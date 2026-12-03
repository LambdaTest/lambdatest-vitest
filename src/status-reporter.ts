import type { Reporter, TestModule, TestProject, Vitest } from 'vitest/node'

// Collects the run's results, so each browser's LambdaTest session can be marked passed or failed, with an
// "N passed, M failed" remark, right before Vitest closes that browser: at the end of the run, or earlier when Vitest
// closes a finished browser to free a slot for the next one. Without it, the dashboard shows every session as completed.
export class LambdaTestStatusReporter implements Reporter {
  private finishedModules: TestModule[] = []
  private hadUnhandledErrors = false

  constructor(private readonly vitest: Vitest) {}

  onTestRunStart() {
    this.finishedModules = []
    this.hadUnhandledErrors = false
  }

  onTestModuleEnd(testModule: TestModule) {
    this.finishedModules.push(testModule)
  }

  onTestRunEnd(_testModules: ReadonlyArray<TestModule>, unhandledErrors: ReadonlyArray<unknown>) {
    this.hadUnhandledErrors = unhandledErrors.length > 0
  }

  // markSession takes the provider, as Vitest detaches it from the project before closing it.
  async markSession(project: TestProject, provider: any) {
    if (!provider.browser) return // this browser never opened, or is closed and marked already
    const tests = this.finishedModules.filter((testModule) => testModule.project === project).flatMap((testModule) => [...testModule.children.allTests()])
    const passed = tests.filter((test) => test.result().state === 'passed').length
    const failed = tests.filter((test) => test.result().state === 'failed').length
    const status = failed > 0 || this.hadUnhandledErrors ? 'failed' : 'passed'
    const remark = `${passed} passed, ${failed} failed`
    const setTestStatus = JSON.stringify({ action: 'setTestStatus', arguments: { status, remark } })
    try {
      if (provider.name === 'webdriverio') {
        // WebDriver classic, which the hub reads; WebdriverIO 9's execute() goes over BiDi, which the hub doesn't read
        await provider.browser.executeScript(`lambda-hook: ${setTestStatus}`, [])
      } else {
        const page = [...provider.pages.values()][0] ?? (await provider.browser.newPage())
        await page.evaluate(() => {}, `lambdatest_action: ${setTestStatus}`)
      }
      this.vitest.logger.log(`[lambdatest] ${project.name}: session marked ${status} (${remark})`)
    } catch (error) {
      this.vitest.logger.warn(`[lambdatest] ${project.name}: could not mark the session ${status}: ${error}`)
    }
  }
}
