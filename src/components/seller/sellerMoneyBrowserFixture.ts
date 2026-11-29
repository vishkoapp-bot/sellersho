import { after, before } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import puppeteer, { type Browser, type Page } from 'puppeteer';

let browser: Promise<Browser> | undefined;

export function sellerMoneyBrowserFixture(view: 'overview' | 'wallet' | 'analytics' | 'subscription', mock = false) {
  let httpServer: Server;
  let url: string;
  before(async () => {
    const [html, result] = await Promise.all([
      readFile('scripts/fixtures/seller-money/index.html', 'utf8'),
      build({
        entryPoints: ['scripts/fixtures/seller-money/provider.tsx'],
        platform: 'browser',
        format: 'esm',
        bundle: true,
        write: false,
        jsx: 'automatic',
        define: { 'import.meta.env.VITE_USE_MOCK': JSON.stringify(String(mock)) },
        plugins: [{
          name: 'seller-money-fixture-store',
          setup(builder) {
            builder.onResolve({ filter: /^\.\.\/\.\.\/context\/StoreContext$/ }, () => ({
              path: resolve('scripts/fixtures/seller-money/storeContext.ts'),
            }));
          },
        }],
      }),
    ]);
    const script = result.outputFiles[0].text;
    httpServer = createHttpServer((request, response) => {
      const path = request.url?.split('?')[0];
      if (path === '/scripts/fixtures/seller-money/index.html') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } else if (path === '/scripts/fixtures/seller-money/provider.tsx') {
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(script);
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(0, '127.0.0.1', resolve);
    });
    const address = httpServer.address();
    if (!address || typeof address === 'string') throw new Error('Fixture server has no TCP address');
    url = `http://127.0.0.1:${address.port}/scripts/fixtures/seller-money/index.html?view=${view}`;
  });
  after(async () => {
    const current = browser;
    browser = undefined;
    await Promise.all([
      current?.then(instance => instance.close(), () => undefined),
      httpServer?.listening ? new Promise<void>(resolve => {
        httpServer.close(() => resolve());
        httpServer.closeAllConnections();
      }) : undefined,
    ]);
  });

  return async (options: string, run: (page: Page) => Promise<void>) => {
    browser ??= puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
      executablePath: process.env.CHROME_PATH || undefined,
    });
    const context = await (await browser).createBrowserContext();
    try {
      const page = await context.newPage();
      await page.goto(url + options, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!(window as any).sellerMoney);
      await run(page);
    } finally {
      await context.close();
    }
  };
}
