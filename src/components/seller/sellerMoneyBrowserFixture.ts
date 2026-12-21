import { after, before } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import puppeteer, { type Browser, type Page } from 'puppeteer';

let browser: Promise<Browser> | undefined;

// Chromium rejects a small set of historically unsafe ports (for example
// 1720/H.323).  Asking the OS for an ephemeral port can legitimately return
// one of them, which turns an otherwise healthy browser test into a false
// failure.  Retry the ephemeral allocation instead of hard-coding a port
// that could collide with another parallel test process.
const chromiumUnsafePorts = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69,
  77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119,
  123, 135, 139, 143, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530,
  531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 993, 995, 2049, 3659,
  4045, 6000, 6665, 6666, 6667, 6668, 6669, 6697, 10080,
]);

async function listenOnBrowserSafePort(server: Server): Promise<number> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (address && typeof address !== 'string' && !chromiumUnsafePorts.has(address.port)) return address.port;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  throw new Error('Could not allocate a browser-safe fixture port');
}

export function sellerMoneyBrowserFixture(view: 'overview' | 'wallet' | 'analytics' | 'subscription', mock = false, { paidSellerPlans = false } = {}) {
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
        define: { 'import.meta.env': JSON.stringify({
          VITE_USE_MOCK: String(mock), VITE_SHOW_PAID_SELLER_PLANS: String(paidSellerPlans),
        }) },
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
    const port = await listenOnBrowserSafePort(httpServer);
    url = `http://127.0.0.1:${port}/scripts/fixtures/seller-money/index.html?view=${view}`;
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
