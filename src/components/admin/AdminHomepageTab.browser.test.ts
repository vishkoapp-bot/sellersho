import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';
import type { HomepageSection } from '../../services/homepageApi';

test('homepage changes persist and update the public feed', { timeout: 60000 }, async () => {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'homepage-store', setup(builder) {
      builder.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
        contents: `import { toPersianDigits } from './src/utils/formatters';
        export const activeStoreSlugOf = () => null; export const useStore = () => ({
          toPersianDigits,
          categories: [], products: [], openStorefront: () => {},
          stores: ['فروشگاه یک', 'فروشگاه دو', 'فروشگاه سه'].map((name, index) => ({ id: String(index), slug: 'store-' + index, ownerType: 'dropshipper', status: 'active', name })),
        });`,
        resolveDir: process.cwd(),
      }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { AdminHomepageTab } from './src/components/admin/AdminNewTabs';
      import { HomeFeedSections } from './src/components/HomeFeedSections';
      import { HeroSlider } from './src/components/HeroSlider';
      import { tokenStore } from './src/services/apiClient';
      tokenStore.setToken('synthetic');
      createRoot(document.getElementById('root')).render(location.pathname === '/admin' ? <AdminHomepageTab /> : <><HeroSlider /><HomeFeedSections /></>);
    ` },
  });
  const sections: HomepageSection[] = [
    { id: 'promo', sectionType: 'promo_banner', title: 'پیشنهاد جشنواره', isActive: true, sortOrder: 10, config: { index: 1 } },
    { id: 'stores', sectionType: 'store_carousel', title: 'فروشندگان', isActive: true, sortOrder: 20, config: { unknownLegacy: true } },
    { id: 'retired', sectionType: 'trust_features', title: 'نشان‌های اعتماد', isActive: true, sortOrder: 30, config: {} },
    { id: 'tiles', sectionType: 'tile_grid', title: 'کاشی‌های منتخب', isActive: true, sortOrder: 40, config: { offset: 1, layout: 'double' } },
    { id: 'slider', sectionType: 'secondary_slider', title: 'اسلایدر پیشنهادهای منتخب', isActive: true, sortOrder: 50, config: { limit: 1 } },
  ];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    response.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/v1/admin/homepage-sections') response.end(JSON.stringify({ sections }));
    else if (url.pathname === '/api/v1/homepage-sections') response.end(JSON.stringify({ sections: sections.filter(section => section.isActive) }));
    else if (url.pathname === '/api/v1/categories') response.end('[]');
    else if (url.pathname === '/api/v1/banners') response.end(JSON.stringify({ banners: [
      { id: 'hero', position: 'hero', title: 'بنر اصلی ثابت', imageUrl: '/static/uploads/banners/selersho-editorial-central-selection-v1.webp', sortOrder: 0, isActive: true },
      ...Object.entries({ promo: ['بنر فصل اول', 'بنر فصل دوم'], tile: ['تصویر الف', 'تصویر ب', 'تصویر پ', 'تصویر ت'], secondary: ['اسلاید یک', 'اسلاید دو'] })
        .flatMap(([position, titles]) => titles.map((title, index) => ({ id: position + index, position, title,
          subtitle: 'پیشنهاد محدود', linkUrl: '/shop', sortOrder: index, isActive: true }))),
    ] }));
    else if (url.pathname.startsWith('/storefront/')) {
      response.setHeader('Content-Type', 'image/svg+xml');
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="green"/></svg>');
    }
    else if (url.pathname.startsWith('/api/v1/admin/homepage-sections/') && request.method === 'PUT') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const patch = JSON.parse(body);
      if (url.pathname.endsWith('/reorder')) patch.order.forEach((id: string, index: number) => {
        sections.find(section => section.id === id)!.sortOrder = (index + 1) * 10;
      });
      else Object.assign(sections.find(section => url.pathname.endsWith('/' + section.id))!, patch);
      response.end('{"success":true}');
    } else if (url.pathname === '/' || url.pathname === '/admin') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><html lang="fa" dir="rtl"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script>' + bundle.outputFiles[0].text + '</script></html>');
    } else {
      response.statusCode = 404;
      response.end('{}');
    }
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
      page.setDefaultTimeout(5000);
      await page.setViewport({ width: 360, height: 720 });
      await page.goto(origin + '/admin');
      await page.locator('button[aria-label="ویرایش فروشندگان"]').click();
      await page.locator('input[name="title"]').fill('فروشگاه منتخب');
      await page.locator('input[name="limit"]').fill('1');
      await page.locator('input[name="offset"]').fill('1');
      await page.click('button[type="submit"]');
      await page.waitForFunction(() => document.body.innerText.includes('تغییرات ذخیره شد'));
      await page.locator('button[aria-label="بالا بردن فروشگاه منتخب"]').click();
      await page.waitForFunction(() => document.body.innerText.includes('ترتیب بخش‌ها ذخیره شد'));
      assert.deepEqual(sections[1].config, { unknownLegacy: true, limit: 1, offset: 1 });

      await page.goto(origin + '/');
      await page.waitForFunction(() => ['بنر اصلی ثابت', 'بنر فصل دوم', 'تصویر پ', 'اسلاید یک'].every(title => document.body.innerText.includes(title)));
      assert.deepEqual(await page.$$eval('h2', headings => headings.map(heading => heading.textContent)), ['بنر اصلی ثابت', 'فروشگاه منتخب', 'پیشنهاد جشنواره', 'کاشی‌های منتخب', 'اسلایدر پیشنهادهای منتخب']);
      assert.match(await page.$eval('body', body => body.innerText), /فروشگاه دو/);
      assert.match(await page.$eval('#tile-tiles', tiles => (tiles as HTMLElement).innerText), /تصویر ب/);
      assert.doesNotMatch(await page.$eval('body', body => body.innerText), /فروشگاه یک|فروشگاه سه|بنر فصل اول|نشان‌های اعتماد|تصویر الف|تصویر ت|اسلاید دو/);
      assert.equal(await page.$('[data-testid="slider-banner"] button'), null);

      await page.goto(origin + '/admin');
      await page.locator('button[aria-label="ویرایش فروشگاه منتخب"]').click();
      await page.click('input[name="isActive"]');
      await page.click('button[type="submit"]');
      await page.waitForFunction(() => document.body.innerText.includes('تغییرات ذخیره شد'));
      await page.goto(origin + '/');
      await page.waitForFunction(() => document.body.innerText.includes('بنر فصل دوم'));
      assert.doesNotMatch(await page.$eval('body', body => body.innerText), /فروشگاه منتخب/);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
