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
        contents: `import { toPersianDigits, formatPrice } from './src/utils/formatters';
        export const activeStoreSlugOf = () => null; export const useStore = () => ({
          toPersianDigits, formatPrice,
          categories: [], products: [], cart: [], openStorefront: () => {},
          stores: [],
          publicStores: ['فروشگاه یک', 'فروشگاه دو', 'فروشگاه سه'].map((name, index) => ({ id: String(index), slug: 'store-' + index, ownerType: 'dropshipper', status: 'active', name })),
        });`,
        resolveDir: process.cwd(),
      }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { AdminHomepageTab } from './src/components/admin/AdminNewTabs';
      import { HomeFeedSections } from './src/components/HomeFeedSections';
      import { HomepagePreviewFeed } from './src/components/HomepagePreviewFeed';
      import { HeroSlider } from './src/components/HeroSlider';
      import { ToastProvider } from './src/context/ToastContext';
      import { tokenStore } from './src/services/apiClient';
      tokenStore.setToken('synthetic');
      createRoot(document.getElementById('root')).render(<ToastProvider>{location.pathname === '/admin' ? <AdminHomepageTab /> : <><HeroSlider />{location.search.includes('homepagePreview') ? <HomepagePreviewFeed /> : <HomeFeedSections />}</>}</ToastProvider>);
    ` },
  });
  const sections: HomepageSection[] = [
    { id: 'promo', sectionType: 'promo_banner', title: 'پیشنهاد جشنواره', isActive: true, sortOrder: 10, config: { index: 1 } },
    { id: 'stores', sectionType: 'store_carousel', title: 'فروشندگان', isActive: true, sortOrder: 20, config: { unknownLegacy: true } },
    { id: 'retired', sectionType: 'trust_features', title: 'نشان‌های اعتماد', isActive: true, sortOrder: 30, config: {} },
    { id: 'tiles', sectionType: 'tile_grid', title: 'کاشی‌های منتخب', isActive: true, sortOrder: 40, config: { offset: 1, layout: 'double' } },
    { id: 'slider', sectionType: 'secondary_slider', title: 'اسلایدر پیشنهادهای منتخب', isActive: true, sortOrder: 50, config: { limit: 1 } },
  ];
  const productChoices = ['کالای نمونهٔ اول', 'کالای نمونهٔ دوم', 'کالای انتخاب‌نشده'].map((title, index) => ({
    id: `sample-${index + 1}`, title, slug: `sample-${index + 1}`, originalPrice: 100000, price: 90000, stock: 4,
    category: 'test', isOriginal: true, image: '/storefront/test-product.svg',
  }));
  let writes = 0;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    response.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/v1/admin/homepage-sections' && request.method === 'POST') {
      writes++;
      let body = '';
      for await (const chunk of request) body += chunk;
      const id = 'created-products';
      sections.push({ ...JSON.parse(body), id });
      response.writeHead(201).end(JSON.stringify({ id }));
    }
    else if (url.pathname === '/api/v1/admin/homepage-sections') response.end(JSON.stringify({ sections }));
    else if (url.pathname === '/api/v1/homepage-sections') response.end(JSON.stringify({ sections: sections.filter(section => section.isActive) }));
    else if (url.pathname === '/api/v1/categories') response.end('[]');
    else if (url.pathname === '/api/v1/products/') {
      const ids = url.searchParams.getAll('id');
      response.end(JSON.stringify({ items: productChoices.filter(product => !ids.length || ids.includes(product.id)), nextCursor: null }));
    }
    else if (url.pathname === '/api/v1/admin/stores') response.end(JSON.stringify({ items: [
      { id: '0', name: 'فروشگاه یک' }, { id: '1', name: 'فروشگاه دو' }, { id: '2', name: 'فروشگاه سه' },
    ] }));
    else if (url.pathname === '/api/v1/banners' || url.pathname === '/api/v1/admin/banners') response.end(JSON.stringify({ banners: [
      { id: 'hero', position: 'hero', title: 'بنر اصلی ثابت', imageUrl: '/static/uploads/banners/selersho-editorial-central-selection-v1.webp',
        linkUrl: '/?shop=1&utm_source=homepage-test', sortOrder: 0, isActive: true },
      ...Object.entries({ promo: ['بنر فصل اول', 'بنر فصل دوم'], tile: ['تصویر الف', 'تصویر ب', 'تصویر پ', 'تصویر ت'], secondary: ['اسلاید یک', 'اسلاید دو'] })
        .flatMap(([position, titles]) => titles.map((title, index) => ({ id: position + index, position, title,
          subtitle: 'پیشنهاد محدود', linkUrl: '/?category=home-' + index,
          imageUrl: '/storefront/test-' + position + '-' + index + '.svg', sortOrder: index, isActive: true }))),
      { id: 'missing-destination', position: 'tile', title: 'کاشی بدون مقصد', imageUrl: '/storefront/no-link.svg', sortOrder: 0, isActive: true },
    ] }));
    else if (url.pathname.startsWith('/storefront/')) {
      response.setHeader('Content-Type', 'image/svg+xml');
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="green"/></svg>');
    }
    else if (url.pathname.startsWith('/api/v1/admin/homepage-sections/') && request.method === 'PUT') {
      writes++;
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
      const reviewChange = async () => {
        await page.click('button[type="submit"]');
        await page.waitForSelector('dialog[open]');
      };
      const confirmChange = async (message: string) => {
        await page.locator('dialog[open] button::-p-text(تأیید و اعمال)').click();
        await page.waitForFunction(text => document.body.innerText.includes(text), {}, message);
      };
      await page.locator('button::-p-text(پیش‌نمایش صفحه)').click();
      const firstPreview = await (await page.waitForSelector('iframe'))!.contentFrame();
      await firstPreview.waitForSelector('#home-slot-stores');
      await page.locator('button[aria-label="ویرایش فروشندگان"]').click();
      await page.locator('input[name="title"]').fill('فروشگاه منتخب');
      await page.locator('input[name="limit"]').fill('1');
      await page.locator('input[name="offset"]').fill('1');
      await firstPreview.waitForFunction(() => document.querySelector('#home-slot-stores h2')?.textContent === 'فروشگاه منتخب');
      await reviewChange();
      assert.equal(writes, 0);
      assert.equal(sections[1].title, 'فروشندگان');
      await page.locator('dialog[open] button::-p-text(بازگشت)').click();
      assert.equal(await page.$eval('input[name="title"]', input => (input as HTMLInputElement).value), 'فروشگاه منتخب');
      assert.equal(writes, 0);
      await reviewChange();
      await confirmChange('تغییرات بخش منتشر شد');
      await page.locator('button[aria-label="بالا بردن فروشگاه منتخب"]').click();
      await page.waitForSelector('dialog[open]');
      await firstPreview.waitForFunction(() => document.querySelector('.homepage-section-slot')?.id === 'home-slot-stores');
      assert.equal(writes, 1);
      assert.equal(sections[0].sortOrder, 10);
      await page.locator('dialog[open] button::-p-text(بازگشت)').click();
      await firstPreview.waitForFunction(() => document.querySelector('.homepage-section-slot')?.id === 'home-slot-promo');
      await page.locator('button[aria-label="بالا بردن فروشگاه منتخب"]').click();
      await confirmChange('ترتیب بخش‌ها منتشر شد');
      assert.deepEqual(sections[1].config, { unknownLegacy: true, limit: 1, offset: 1 });

      await page.goto(origin + '/');
      await page.waitForFunction(() => ['بنر اصلی ثابت', 'بنر فصل دوم', 'تصویر پ', 'اسلاید یک'].every(title => document.body.innerText.includes(title)));
      assert.deepEqual(await page.$$eval('h2', headings => headings.map(heading => heading.textContent)), ['بنر اصلی ثابت', 'فروشگاه منتخب', 'پیشنهاد جشنواره', 'کاشی‌های منتخب', 'اسلایدر پیشنهادهای منتخب']);
      assert.match(await page.$eval('body', body => body.innerText), /فروشگاه دو/);
      assert.match(await page.$eval('#tile-tiles', tiles => (tiles as HTMLElement).innerText), /تصویر ب/);
      assert.doesNotMatch(await page.$eval('body', body => body.innerText), /فروشگاه یک|فروشگاه سه|بنر فصل اول|نشان‌های اعتماد|تصویر الف|تصویر ت|اسلاید دو|کاشی بدون مقصد/);
      assert.equal(await page.$('[data-testid="slider-banner"] button'), null);

      await page.goto(origin + '/admin');
      await page.locator('button[aria-label="ویرایش فروشگاه منتخب"]').click();
      await page.click('input[name="isActive"]');
      await reviewChange();
      assert.ok(sections[1].isActive);
      await confirmChange('بخش به‌صورت پنهان ذخیره شد');
      await page.goto(origin + '/');
      await page.waitForFunction(() => document.body.innerText.includes('بنر فصل دوم'));
      assert.doesNotMatch(await page.$eval('body', body => body.innerText), /فروشگاه منتخب/);

      await page.goto(origin + '/admin');
      await page.locator('button::-p-text(پیش‌نمایش صفحه)').click();
      const iframe = await page.waitForSelector('iframe[title="پیش‌نمایش فروشگاه سلرشو"]');
      const frame = await iframe!.contentFrame();
      await frame.waitForFunction(() => innerWidth === 390 && document.body.innerText.includes('بنر فصل دوم'));
      await page.locator('button::-p-text(دسکتاپ)').click();
      await frame.waitForFunction(() => innerWidth === 1120);
      await page.locator('button::-p-text(افزودن بخش)').click();
      await page.locator('input[name="title"]').fill('پیشنهادهای دستی');
      await page.select('select[name="selectionMode"]', 'manual');
      await page.select('select[name="surface"]', 'tinted');
      await page.locator('button[aria-label="افزودن کالای نمونهٔ اول به بخش"]').click();
      await page.locator('button[aria-label="افزودن کالای نمونهٔ دوم به بخش"]').click();
      await page.locator('button[aria-label="بالا بردن کالای نمونهٔ دوم"]').click();
      await frame.waitForFunction(() => {
        const text = document.getElementById('home-slot-homepage-new')?.innerText ?? '';
        return text.includes('پیشنهادهای دستی') && text.indexOf('کالای نمونهٔ دوم') < text.indexOf('کالای نمونهٔ اول') && text.includes('کالای نمونهٔ دوم');
      });
      assert.ok(!sections.some(section => section.title === 'پیشنهادهای دستی'), 'drafts must never be saved through the preview');
      await reviewChange();
      assert.ok(!sections.some(section => section.title === 'پیشنهادهای دستی'));
      await confirmChange('تغییرات بخش منتشر شد');
      assert.deepEqual(sections.find(section => section.id === 'created-products')?.config, { surface: 'tinted', productIds: ['sample-2', 'sample-1'] });
      await page.goto(origin + '/');
      await page.waitForFunction(() => document.getElementById('home-slot-created-products')?.innerText.includes('کالای نمونهٔ دوم'));
      const published = await page.$eval('#home-slot-created-products', section => section.textContent ?? '');
      assert.ok(published.indexOf('کالای نمونهٔ دوم') < published.indexOf('کالای نمونهٔ اول'));
      assert.doesNotMatch(published, /کالای انتخاب‌نشده/);

      await page.goto(origin + '/admin');
      await page.locator('button[aria-label="ویرایش پیشنهاد جشنواره"]').click();
      await page.select('select[name="selectionMode"]', 'manual');
      await page.select('select[name="bannerLayout"]', 'wide');
      await page.locator('button[aria-label="افزودن بنر فصل اول به بخش"]').click();
      await reviewChange();
      await confirmChange('تغییرات بخش منتشر شد');
      await page.locator('button[aria-label="ویرایش فروشگاه منتخب"]').click();
      await page.select('select[name="selectionMode"]', 'manual');
      await page.select('select[name="storeLayout"]', 'rail');
      await page.click('input[name="isActive"]');
      await page.locator('button[aria-label="افزودن فروشگاه سه به بخش"]').click();
      await reviewChange();
      await confirmChange('تغییرات بخش منتشر شد');
      await page.goto(origin + '/');
      await page.waitForFunction(() => document.querySelector('#home-slot-promo [data-layout="wide"]')?.textContent?.includes('بنر فصل اول') &&
        document.querySelector('#home-slot-stores [data-layout="rail"]')?.textContent?.includes('فروشگاه سه'));
      assert.doesNotMatch(await page.$eval('#home-slot-stores', section => section.textContent ?? ''), /فروشگاه یک|فروشگاه دو/);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
