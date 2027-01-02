import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before } from 'node:test';
import { build } from 'esbuild';
import puppeteer, { type Browser, type Page } from 'puppeteer';
import tailwindcss from '@tailwindcss/vite';
import { createServer, type ViteDevServer } from 'vite';

type FixturePage = Page & {
  openFixture: (route: string, width: number) => Promise<FixturePage>;
  reloadFixture: () => Promise<void>;
};

export function batch8Browser({
  inlineVazirmatn = false,
  entryPoint = 'scripts/fixtures/catalog/composed.provider.tsx',
  extraStyles = [] as string[],
  extraImages = [] as string[],
  motion = undefined as 'reduce' | 'no-preference' | undefined,
  secureOrigin = false,
  paidSellerPlans = false,
} = {}) {
  let browser: Browser;
  let server: ViteDevServer;
  let cacheDir: string;
  const origin = 'http://batch8.test';
  let html: string;
  let javascript: string;
  let styles: string;
  let editorialBanner: Buffer;
  let images: Map<string, Buffer>;
  const editorialPath = '/static/uploads/banners/selersho-editorial-digital-v1.webp';
  const bundledEditorialPath = '/storefront/campaigns/selersho-editorial-digital-v1.webp';
  before(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), 'batch8-vite-'));
    const bundle = await build({
      entryPoints: [entryPoint],
      write: false,
      bundle: true,
      platform: 'browser',
      format: 'iife',
      jsx: 'automatic',
      loader: { '.css': 'empty' },
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({
        VITE_USE_MOCK: 'false', VITE_SHOW_PAID_SELLER_PLANS: String(paidSellerPlans),
      }) },
    });
    server = await createServer({
      configFile: false,
      plugins: [tailwindcss()],
      esbuild: { jsx: 'automatic' },
      cacheDir,
      logLevel: 'error',
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    });
    javascript = bundle.outputFiles[0].text;
    html = await readFile('scripts/fixtures/catalog/composed.html', 'utf8');
    const stylesheets = ['/src/index.css', '/src/panels.css', '/src/components/storefront/templates/fashion.css', ...extraStyles];
    const compiled = await Promise.all(stylesheets.map(path => server.transformRequest(`${path}?direct`)));
    styles = compiled.map((style, index) => {
      if (!style) throw new Error(`Missing compiled fixture stylesheet ${stylesheets[index]}`);
      return style.code;
    }).join('\n');
    editorialBanner = await readFile('public/storefront/campaigns/selersho-editorial-digital-v1.webp');
    images = new Map(await Promise.all(['hero.webp', 'knitwear.webp', 'categories.webp'].map(async file =>
      [`/templates/fashion/${file}`, await readFile(`public/templates/fashion/${file}`)] as const)));
    for (const id of ['hero','mobile','glasses','travel','look','about']) {
      const path = '/templates/modern/' + id + '.webp';
      images.set(path, await readFile(join('public',path)));
    }
    for (const id of ['hero','mobile','headset','keyboard','about','login']) {
      const path = '/templates/tech/' + id + '.webp';
      images.set(path, await readFile(join('public',path)));
    }
    images.set('/static/uploads/stores/fixture-upload.webp', images.get('/templates/fashion/hero.webp')!);
    for (const path of extraImages) images.set(path, await readFile(join('public', path)));
    if (inlineVazirmatn) {
      // Geometry tests need the app font; the hermetic browser aborts asset requests.
      const sources = new Set(styles.match(/(?:[^"'()\s]*\/)?Vazirmatn(?:-NL)?(?:\[wght\]|%5Bwght%5D)\.woff2/gi));
      if (!sources.size) throw new Error('Missing Vazirmatn asset references in compiled fixture styles');
      for (const source of sources) {
        const file = decodeURIComponent(source.split('/').at(-1)!);
        const variant = file.startsWith('Vazirmatn-NL') ? 'misc/Non-Latin' : '';
        const font = await readFile(join('node_modules/vazirmatn', variant, 'fonts/webfonts', file));
        styles = styles.replaceAll(source, `data:font/woff2;base64,${font.toString('base64')}`);
      }
    }
    browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH,
      pipe: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--no-proxy-server', '--disable-dev-shm-usage',
        ...(secureOrigin ? [`--unsafely-treat-insecure-origin-as-secure=${origin}`] : [])],
    });
  });
  after(async () => {
    await browser?.close();
    await server?.close();
    if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  });
  return async (route: string, width: number, run: (page: FixturePage) => Promise<void>) => {
    const context = await browser.createBrowserContext();
    const openPage = async (targetRoute: string, targetWidth: number): Promise<FixturePage> => {
      const page = await context.newPage();
      await page.setViewport({ width: targetWidth, height: 760 });
      if (motion) {
        // Autoplay depends on both the active tab and the OS preference.
        await page.bringToFront();
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: motion }]);
      }
      page.setDefaultTimeout(30000);
      page.on('pageerror', error => process.stderr.write(`Browser fixture error: ${String(error)}\n`));
      await page.setRequestInterception(true);
      page.on('request', request => {
        const url = new URL(request.url());
        if (request.isNavigationRequest() && url.origin === origin && url.pathname === '/fixture') {
          void request.respond({ status: 200, contentType: 'text/html', body: html });
        } else if (url.origin === origin && [editorialPath, bundledEditorialPath].includes(url.pathname)) {
          void request.respond({ status: 200, contentType: 'image/webp', body: editorialBanner });
        } else if (url.origin === origin && images.has(url.pathname)) {
          void request.respond({ status: 200, contentType: url.pathname.endsWith('.avif') ? 'image/avif' : 'image/webp', body: images.get(url.pathname) });
        } else if (url.protocol === 'data:') {
          void request.continue();
        } else {
          void request.abort();
        }
      });
      const fixtureUrl = `${origin}/fixture?route=${encodeURIComponent(targetRoute)}`;
      const injectFixture = async () => {
        await page.addStyleTag({ content: styles });
        await page.addScriptTag({ content: javascript });
      };
      await page.goto(fixtureUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await injectFixture();
      return Object.assign(page, {
        openFixture: openPage,
        reloadFixture: async () => {
          // The bundle replaces the document URL with the app route on mount.
          await page.evaluate(url => history.replaceState(null, '', url), fixtureUrl);
          await page.reload({ waitUntil: 'domcontentloaded' });
          await injectFixture();
        },
      });
    };
    try {
      await run(await openPage(route, width));
    } finally {
      await context.close();
    }
  };
}

export const waitText = (page: Page, text: string) =>
  page.waitForFunction(value => document.body.innerText.includes(value), {}, text);

export async function clickText(page: Page, text: string, selector = 'button') {
  await page.waitForFunction((value, query) =>
    [...document.querySelectorAll<HTMLElement>(query)].some(element => element.innerText.trim() === value),
  {}, text, selector);
  await page.evaluate((value, query) =>
    [...document.querySelectorAll<HTMLElement>(query)].find(element => element.innerText.trim() === value)?.click(),
  text, selector);
}

export async function fillInput(page: Page, selector: string, value: string) {
  await page.waitForSelector(selector, { visible: true });
  await page.$eval(selector, (node, text) => {
    const input = node as HTMLInputElement;
    input.focus();
    const prototype = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setValue = Object.getOwnPropertyDescriptor(prototype, 'value')!.set!;
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}
