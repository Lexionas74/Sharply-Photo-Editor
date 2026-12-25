import { readFile } from 'node:fs/promises'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { after, before, describe } from 'node:test'

// A page in a real browser that can load the app's modules straight from src/,
// for code that a test can't run without one. This needs Playwright, which
// isn't one of this project's packages, so without it those tests are skipped.
const playwright = (() => {
  try {
    return createRequire(import.meta.url)('playwright')
  } catch {
    return undefined
  }
})()

const HTML = `<!doctype html>
<script type="importmap">{ "imports": { "@tauri-apps/api/core": "/node_modules/@tauri-apps/api/core.js" } }</script>`

const serve = async (route: any) => {
  const path = new URL(route.request().url()).pathname
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: HTML })
  const isPackage = path.startsWith('/node_modules/')
  const file = isPackage ? path : `/src${path.replace(/\.ts$/, '')}.ts`
  const source = await readFile(new URL(`..${file}`, import.meta.url), 'utf8').catch(() => undefined)
  if (!source) return route.fulfill({ status: 404 })
  return route.fulfill({ contentType: 'text/javascript', body: isPackage ? source : stripTypeScriptTypes(source) })
}

// `prepare` runs once in the page. `tests` gets a function that runs others
// there: they can't see anything in the test file, only their one argument.
export function describeInBrowser(name: string, prepare: () => Promise<void>, tests: (run: <Input, Result>(code: (input: Input) => Result | Promise<Result>, input?: Input) => Promise<Result>) => void) {
  describe(name, { skip: playwright ? false : 'Playwright is not installed' }, () => {
    let browser: any
    let page: any
    before(async () => {
      browser = await playwright.chromium.launch()
      const context = await browser.newContext()
      await context.route('http://sharply.test/**', serve)
      page = await context.newPage()
      await page.goto('http://sharply.test/')
      await page.evaluate(prepare)
    })
    after(() => browser?.close())
    tests((code, input) => page.evaluate(code, input))
  })
}
