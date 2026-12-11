import { createRequire } from 'node:module';
import { preview } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

/** Exercise the built dist in a fresh browser context with external traffic blocked. */
export async function runOfflineBrowser(check) {
  const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
    );
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await check(page);
    if (errors.length) throw new Error('Uncaught browser errors: ' + errors.join('\n'));
  } finally {
    try {
      await browser?.close();
    } finally {
      await server.close();
    }
  }
}
