import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

test('site content saves actual footer fields and page changes without touching stored legacy settings', { timeout: 60000 }, async () => {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'site-content-store', setup(builder) {
      builder.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
        contents: `export const useStore = () => ({ toPersianDigits: String, staticPageKey: location.pathname.slice(1), openStaticPage: () => {}, setActiveView: () => {} });`,
      }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { AdminSiteContentTab } from './src/components/admin/AdminSiteContentTab';
      import { Footer } from './src/components/Footer';
      import { StaticPageView } from './src/components/views/StaticPageView';
      import { tokenStore } from './src/services/apiClient';
      tokenStore.setToken('fixture-admin');
      createRoot(document.getElementById('root')).render(location.pathname === '/admin' ? <AdminSiteContentTab /> : <>{location.pathname !== '/' && <StaticPageView onBack={() => {}} />}<Footer /></>);
    ` },
  });
  const footer: Record<string, string> = { about_text: 'معرفی فعلی', email: 'old@example.com', phone: '021-9100-8080' };
  const storedLegacy = [{ icon: 'Truck', title: 'ویژگی قدیمی' }];
  const pages = [
    { key: 'about', title: 'درباره ما', content: 'متن فعلی', sortOrder: 10, isActive: true },
    { key: 'faq', title: 'پرسش‌ها', content: '[{"q":"پرسش قبلی","a":"پاسخ قبلی"}]', sortOrder: 20, isActive: true },
  ];
  const writes: Array<{ path: string; payload: any }> = [];
  const server = createServer(async (request, response) => {
    const path = new URL(request.url || '/', 'http://localhost').pathname;
    if (['/', '/admin', '/about', '/faq'].includes(path)) {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><html lang="fa" dir="rtl"><div id="root"></div><script>' + bundle.outputFiles[0].text + '</script></html>');
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    if (request.method === 'PATCH' && path.startsWith('/api/v1/admin/')) {
      let body = '';
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      if (request.headers.authorization !== 'Bearer fixture-admin') {
        response.statusCode = 401;
        response.end('{}');
        return;
      }
      writes.push({ path, payload });
      if (path === '/api/v1/admin/site-content') {
        for (const [key, value] of Object.entries(payload.content as Record<string, string>)) footer[key.replace(/^footer\./, '')] = value;
      } else {
        Object.assign(pages.find(page => path.endsWith('/' + page.key))!, payload);
      }
      response.end('{"success":true}');
    } else if (path === '/api/v1/admin/site-content') response.end(JSON.stringify({ content: { footer, trust_features: storedLegacy } }));
    else if (path === '/api/v1/site-content') response.end(JSON.stringify({ content: Object.fromEntries(Object.entries(footer).map(([key, value]) => [`footer.${key}`, value])) }));
    else if (path === '/api/v1/admin/static-pages') response.end(JSON.stringify({ pages }));
    else if (path === '/api/v1/static-pages') response.end(JSON.stringify({ pages: pages.filter(page => page.isActive) }));
    else response.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    const browser = await puppeteer.launch({
      headless: true, args: ['--no-sandbox', `--explicitly-allowed-ports=${address.port}`],
      ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}),
    });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(7000);
      await page.goto(origin + '/admin');
      await page.locator('[name="footer.about_text"]').fill('معرفی ویرایش‌شده');
      await page.locator('[name="footer.email"]').fill('new@example.com');
      await page.locator('[name="footer.phone"]').fill('۰۲۱ - ۹۱۰۰ ۱۲۳۴');
      await page.click('form[aria-label="پایین صفحهٔ سایت اصلی"] button[type="submit"]');
      await page.waitForFunction(() => document.body.innerText.includes('پایین صفحه ذخیره شد'));
      assert.deepEqual(writes[0].payload, { content: {
        'footer.about_text': 'معرفی ویرایش‌شده', 'footer.email': 'new@example.com', 'footer.phone': '۰۲۱ - ۹۱۰۰ ۱۲۳۴',
      } });

      await page.click('details[data-page="about"] summary');
      await page.locator('details[data-page="about"] [name="title"]').fill('درباره فروشگاه تازه');
      await page.locator('details[data-page="about"] [name="content"]').fill('متن تازه درباره ما');
      await page.click('details[data-page="about"] button[type="submit"]');
      await page.waitForFunction(() => document.querySelector('details[data-page="about"] [role="status"]')?.textContent?.includes('صفحه ذخیره شد'));
      assert.deepEqual(writes[1], { path: '/api/v1/admin/static-pages/about', payload: { title: 'درباره فروشگاه تازه', content: 'متن تازه درباره ما' } });

      await page.locator('details[data-page="faq"] summary').click();
      await page.locator('details[data-page="faq"] [name="question-0"]').fill('پرسش تازه');
      await page.click('details[data-page="faq"] button[type="submit"]');
      await page.waitForFunction(() => document.querySelector('details[data-page="faq"]')?.textContent?.includes('صفحه ذخیره شد'));
      assert.deepEqual(JSON.parse(writes[2].payload.content), [{ q: 'پرسش تازه', a: 'پاسخ قبلی' }]);

      await page.goto(origin + '/about');
      await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('متن تازه درباره ما'));
      assert.equal(await page.$eval('main h1', heading => heading.textContent), 'درباره فروشگاه تازه');
      await page.waitForSelector('footer a[href="mailto:new@example.com"]');
      assert.ok(await page.$('footer a[href="tel:+982191001234"]'));
      assert.match(await page.$eval('footer', footer => footer.textContent || ''), /معرفی ویرایش‌شده/);

      await page.goto(origin + '/faq');
      await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('پرسش تازه'));
      assert.match(await page.$eval('main', main => main.innerText), /پرسش تازه/);

      await page.goto(origin + '/admin');
      await page.click('details[data-page="about"] summary');
      await page.click('details[data-page="about"] [name="isActive"]');
      await page.click('details[data-page="about"] button[type="submit"]');
      await page.waitForFunction(() => document.querySelector('details[data-page="about"] summary')?.textContent?.includes('غیرفعال'));
      assert.deepEqual(writes[3].payload, { isActive: false });

      await page.goto(origin + '/about');
      await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('این صفحه در حال حاضر منتشر نشده است'));
      await page.waitForSelector('footer a[href="/about"]', { hidden: true });
      assert.doesNotMatch(await page.$eval('main', main => main.innerText), /متن تازه درباره ما/);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
