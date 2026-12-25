import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

test('admin limits, uploaded banner preview and an internal category destination work together', { timeout: 90000 }, async () => {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { AdminSiteContentTab } from './src/components/admin/AdminSiteContentTab';
      import { AdminBannersTab } from './src/components/admin/AdminBannersTab';
      import { tokenStore } from './src/services/apiClient';
      tokenStore.setToken('fixture-admin');
      createRoot(document.getElementById('root')).render(location.pathname === '/admin' ? <AdminSiteContentTab /> : <AdminBannersTab />);
    ` },
  });
  const imagePath = '/static/uploads/banners/uploaded-1.webp';
  const file = resolve('public/storefront/campaigns/selersho-editorial-style-v1.webp');
  const bytes = await readFile(file);
  const changes: Record<string, string>[] = [];
  const banners: Record<string, unknown>[] = [];
  let uploaded = false;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path === '/admin' || path === '/banners') {
      res.setHeader('content-type', 'text/html;charset=utf-8');
      res.end('<!doctype html><html dir="rtl" lang="fa"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>' + bundle.outputFiles[0].text + '</script></html>');
      return;
    }
    if (path === imagePath) {
      res.setHeader('content-type', 'image/webp');
      res.end(bytes);
      return;
    }
    if (path.startsWith('/api/v1/admin/') && req.headers.authorization !== 'Bearer fixture-admin') {
      res.statusCode = 401;
      res.end('{}');
      return;
    }
    res.setHeader('content-type', 'application/json');
    const data: Buffer[] = [];
    for await (const chunk of req) data.push(chunk);
    const body = Buffer.concat(data);
    if (path === '/api/v1/admin/site-content' && req.method === 'PATCH') {
      changes.push(JSON.parse(body.toString()).content);
      res.end('{"success":true}');
    } else if (path === '/api/v1/admin/site-content' || path === '/api/v1/site-content') {
      res.end(JSON.stringify({ content: Object.assign({}, ...changes) }));
    } else if (path === '/api/v1/admin/static-pages') {
      res.end('{"pages":[]}');
    } else if (path === '/api/v1/admin/banners/upload-image') {
      uploaded = !!req.headers['content-type']?.startsWith('multipart/form-data;') && body.includes('name="image"') && body.includes(bytes);
      res.end(JSON.stringify({ success: uploaded, imageUrl: uploaded ? imagePath : '' }));
    } else if (path === '/api/v1/admin/banners' && req.method === 'POST') {
      banners.push({ id: 'b-1', ...JSON.parse(body.toString()) });
      res.end('{"success":true,"id":"b-1"}');
    } else if (path === '/api/v1/admin/banners') {
      res.end(JSON.stringify({ banners }));
    } else if (path === '/api/v1/categories') {
      res.end(JSON.stringify([{ id: 'c', slug: 'books', title: 'کتاب' }]));
    } else {
      res.end('{}');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  try {
    const browser = await puppeteer.launch({
      headless: true, args: ['--no-sandbox', '--explicitly-allowed-ports=' + address.port],
      ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}),
    });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(12000);
      await page.setViewport({ width: 375, height: 812 });
      await page.goto(origin + '/admin');
      const limit = '[name="storefrontLimits.bannerTitle"]';
      await page.waitForSelector(limit);
      assert.equal(await page.$eval(limit, field => (field as HTMLInputElement).value), '60');
      const saveLimits = 'form[aria-label="محدودیت متن ویترین‌ها"] button[type="submit"]';
      await page.locator(limit).fill('201');
      assert.ok(await page.$eval(saveLimits, b => (b as HTMLButtonElement).disabled));
      await page.locator(limit).fill('3');
      await page.click(saveLimits);
      await page.waitForFunction(() => document.body.innerText.includes('محدودیت‌ها ذخیره شد'));
      assert.deepEqual(changes, [{ 'storefrontLimits.bannerTitle': '3' }]);
      await page.goto(origin + '/banners');
      await page.locator('button::-p-text(بنر جدید)').click();
      await page.waitForSelector('dialog[open]');
      assert.equal(await page.$('dialog input[type="url"]'), null);
      const input = (await page.$('dialog input[type="file"]'))!;
      await input.uploadFile(file);
      await page.waitForFunction(() => (document.querySelector('dialog img') as HTMLImageElement)?.naturalWidth > 0);
      assert.equal(uploaded, true);
      const title = 'dialog [name="bannerTitle"]';
      await page.locator(title).fill('کتاب');
      await page.click('dialog button[type="submit"]');
      await page.waitForSelector('dialog [role="alert"]');
      assert.equal(banners.length, 0);
      await page.locator(title).fill('نو');
      await page.select('dialog select:has(option[value="category"])', 'category');
      await page.waitForSelector('dialog option[value="books"]');
      await page.select('dialog select:has(option[value="books"])', 'books');
      await page.click('dialog button[type="submit"]');
      await page.waitForSelector('dialog[open]', { hidden: true });
      assert.equal(banners.length, 1);
      assert.equal(banners[0]?.imageUrl, imagePath);
      assert.equal(banners[0]?.linkUrl, '/?category=books');
      assert.equal(banners[0]?.title, 'نو');
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
