import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'esbuild';
import puppeteer, { type Page } from 'puppeteer';
import { build as buildStyles } from 'vite';

// Batch 4a, D2: AdminCatalogTab refreshProposals dedupe + stale-while-
// revalidate + honest timeout failure. The tab is rendered live in a
// headless browser against a local HTTP server that counts proposals
// requests and controls when they resolve, so the dedupe / in-flight
// guard is exercised through the real apiRequest (15 s timeout included)
// instead of a mocked never-resolving apiRequest (which proves nothing).

const ROW = {
  id: 'prop-1', title: 'کالای تست', supplierId: 'sup-1',
  supplierName: 'تأمین‌کننده تست', supplierBaseCost: 1000,
  status: 'pending', barcode: '123', category: 'test',
};

async function waitFor(fn: () => boolean | Promise<boolean>, timeoutMs = 30000, stepMs = 100) {
  const start = Date.now();
  for (;;) {
    if (await fn()) return;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

function buildCatalog() {
  return build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{
      name: 'fixtures', setup(b) {
        b.onResolve({ filter: /(?:^|\/)StoreContext$/ }, () => ({ path: 'store', namespace: 'fixture' }));
        b.onResolve({ filter: /(?:^|\/)ToastContext$/ }, () => ({ path: 'toast', namespace: 'fixture' }));
        b.onResolve({ filter: /(?:^|\/)AuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        b.onResolve({ filter: /(?:^|\/)ProductContext$/ }, () => ({ path: 'products', namespace: 'fixture' }));
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, (a) => ({
          loader: 'js',
          contents: a.path === 'store'
            ? `export const useStore=()=>({products:[],proposedProducts:[],approveAndMergeProduct:async()=>{},rejectProposedProduct:()=>{},toggleProductOriginality:()=>{},formatPrice:String,toPersianDigits:String,setActiveView:()=>{}});`
            : a.path === 'toast'
              ? `export const useToast=()=>({success:()=>{},warning:()=>{},error:()=>{}});`
              : a.path === 'auth'
                ? `export const useAuth=()=>({authToken:'test-token'});`
                : `export const useProducts=()=>({fetchProducts:async()=>{}});`,
        }));
      },
    }],
    stdin: {
      loader: 'tsx', resolveDir: process.cwd(),
      contents: `import React from'react';import{createRoot}from'react-dom/client';import{AdminCatalogTab}from'./src/components/admin/AdminCatalogTab';createRoot(document.getElementById('root')).render(<AdminCatalogTab/>);`,
    },
  });
}

test('originality waits for an exact PATCH acknowledgement, survives reload and can be restored', async () => {
  const bundle = await buildCatalog();
  const product = { id: 'p-123', title: 'کالای آزمون اصالت', isOriginal: true };
  const writes: unknown[] = [];
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/v1/admin/products/active-catalog') return res.end(JSON.stringify([product]));
    if (req.url === '/api/v1/admin/products/proposals') return res.end('[]');
    if (req.url === '/api/v1/admin/products/p-123/originality' && req.method === 'PATCH') {
      let body = '';
      for await (const part of req) body += part;
      const input = JSON.parse(body);
      writes.push(input);
      if (writes.length === 1) { res.statusCode = 503; return res.end('{}'); }
      if (writes.length === 2) return res.end(JSON.stringify({ success: true, ...product }));
      product.isOriginal = input.isOriginal;
      return res.end(JSON.stringify({ success: true, ...product }));
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<div id="root"></div><script>' + bundle.outputFiles[0].text + '</script>');
  });
  const browser = await puppeteer.launch({ args: ['--no-sandbox'], ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : process.platform === 'win32' ? { channel: 'chrome' as const } : {}) });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); assert.ok(address && typeof address === 'object');
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${address.port}`);
    const toggle = 'article button::-p-text(تغییر اصالت)';
    const confirm = 'dialog button::-p-text(تأیید تغییر)';
    await page.waitForSelector(toggle);
    await page.click(toggle);
    for (let attempt = 1; attempt <= 2; attempt++) {
      await page.click(confirm);
      await waitFor(() => writes.length === attempt);
      await page.waitForSelector('dialog [role=alert]');
      assert.doesNotMatch(await page.$eval('article', el => el.textContent ?? ''), /غیر اصل/);
    }
    await page.click(confirm);
    await page.waitForSelector('dialog', { hidden: true });
    await page.reload();
    await page.waitForSelector(toggle);
    assert.match(await page.$eval('article', el => el.textContent ?? ''), /غیر اصل/);
    await page.click(toggle);
    await page.click(confirm);
    await page.waitForSelector('dialog', { hidden: true });
    await page.reload();
    await page.waitForSelector(toggle);
    assert.doesNotMatch(await page.$eval('article', el => el.textContent ?? ''), /غیر اصل/);
    assert.deepEqual(writes, [false, false, false, true].map(isOriginal => ({ isOriginal })));
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});

test('D2 dedupe, stale-while-revalidate, focus debounce and timeout error', { timeout: 120000 }, async () => {
  const bundle = await buildCatalog();
  let mode: 'hold' | 'rows' | 'empty' | 'error500' | 'slow' = 'hold';
  let proposalRequests = 0;
  const held: Array<import('node:http').ServerResponse> = [];
  const respond = (res: import('node:http').ServerResponse, m: typeof mode) => {
    try {
      if (m === 'rows') { res.setHeader('Content-Type', 'application/json'); res.statusCode = 200; res.end(JSON.stringify([ROW])); }
      else if (m === 'empty') { res.setHeader('Content-Type', 'application/json'); res.statusCode = 200; res.end('[]'); }
      else if (m === 'error500') { res.setHeader('Content-Type', 'application/json'); res.statusCode = 500; res.end(JSON.stringify({ error: 'boom' })); }
      else { res.setHeader('Content-Type', 'application/json'); res.statusCode = 200; res.end('[]'); }
    } catch { /* client aborted (timeout path) — nothing to do */ }
  };
  const server = createServer((req, res) => {
    if (req.url === '/api/v1/admin/products/active-catalog') {
      res.setHeader('Content-Type', 'application/json');
      res.end('[]');
      return;
    }
    if (req.url === '/api/v1/admin/products/proposals') {
      proposalRequests++;
      if (mode === 'hold') { held.push(res); return; }
      if (mode === 'slow') { setTimeout(() => respond(res, 'empty'), 16000); return; }
      respond(res, mode);
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<div id="root"></div><script>' + bundle.outputFiles[0].text + '</script>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', `--explicitly-allowed-ports=${address.port}`],
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : process.platform === 'win32' ? { channel: 'chrome' as const } : {}),
  }).catch(async error => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    throw error;
  });
  const text = async (page: Page) => await page.$eval('#root', (e) => e.textContent || '');
  const clickRefresh = async (page: Page) => {
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.includes('به‌روزرسانی صف بازبینی'))!;
      b.click();
    });
  };
  try {
    const page = await browser.newPage();
    const url = `http://127.0.0.1:${address.port}`;

    // --- dedupe: mount fetch in flight; focus storm + a focus after the
    // 10 s debounce window must not start a second request (the second
    // focus reaches refreshProposals only because the debounce passed, so
    // the in-flight guard is what blocks it).
    await page.goto(url);
    await waitFor(() => proposalRequests >= 1);
    assert.equal(proposalRequests, 1);
    await page.waitForFunction(() => document.getElementById('root')?.textContent?.includes('در حال دریافت درخواست‌ها…'));
    await page.evaluate(() => { for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('focus')); });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(proposalRequests, 1, 'focus storm within 10 s must not refetch');
    await new Promise((r) => setTimeout(r, 11000));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(proposalRequests, 1, 'background refresh must skip while a fetch is in flight');

    // --- release the mount fetch: the row renders, spinner clears.
    mode = 'rows';
    held.splice(0).forEach((res) => respond(res, 'rows'));
    await page.waitForFunction(() => document.getElementById('root')?.textContent?.includes('کالای تست'));
    assert.doesNotMatch(await text(page), /در حال دریافت درخواست‌ها…/);

    // --- stale-while-revalidate: a refresh with rows already loaded keeps
    // the row visible and shows only the small inline indicator.
    mode = 'hold';
    await clickRefresh(page);
    await waitFor(() => proposalRequests >= 2);
    assert.equal(proposalRequests, 2);
    const during = await text(page);
    assert.match(during, /کالای تست/, 'background refresh must keep the last good list visible');
    assert.match(during, /در حال به‌روزرسانی…/);
    assert.doesNotMatch(during, /در حال دریافت درخواست‌ها…/);
    mode = 'rows';
    held.splice(0).forEach((res) => respond(res, 'rows'));
    await page.waitForFunction(() => !(document.getElementById('root')?.textContent?.includes('در حال به‌روزرسانی…')));
    assert.match(await text(page), /کالای تست/);

    // --- timeout: the real 15 s apiRequest timeout must land in the error
    // box with the elapsed time, and the refresh button must be enabled again.
    mode = 'slow';
    await page.reload();
    await waitFor(() => proposalRequests >= 3);
    await page.waitForFunction(() => document.querySelector('[role="alert"]'), { timeout: 30000 });
    const errText = await text(page);
    assert.match(errText, /بارگذاری صف بازبینی ناموفق بود/);
    assert.match(errText, /ثانیه/, 'timeout error must carry the elapsed time');
    const disabled = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.includes('به‌روزرسانی صف بازبینی'))!;
      return (b as HTMLButtonElement).disabled;
    });
    assert.equal(disabled, false, 'refresh button must not stay disabled without a visible error');

    // --- empty state, then a 500 lands in the same error box.
    mode = 'empty';
    await page.reload();
    await page.waitForFunction(() => document.getElementById('root')?.textContent?.includes('درخواستی با این فیلترها وجود ندارد.'));
    mode = 'error500';
    await page.reload();
    await page.waitForFunction(() => document.querySelector('[role="alert"]'));
    const immediateError = await text(page);
    assert.match(immediateError, /بارگذاری صف بازبینی ناموفق بود/);
    assert.doesNotMatch(immediateError, /ثانیه/, 'a server response should not appear as a timeout');
  } finally {
    held.splice(0).forEach((res) => { try { res.end('[]'); } catch { /* ignore */ } });
    await browser.close();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('mobile catalog review approves pending fields in bulk and requires a current publication warehouse', { timeout: 120000 }, async () => {
  const [bundle, styles] = await Promise.all([
    buildCatalog(),
    buildStyles({ configFile: false, plugins: [tailwindcss()], logLevel: 'silent', build: { write: false, rollupOptions: { input: 'scripts/fixtures/panels.css' } } }),
  ]);
  const outputs = (Array.isArray(styles) ? styles : [styles]).flatMap(result => 'output' in result ? result.output : []);
  const css = outputs.find(output => output.type === 'asset' && output.fileName.endsWith('.css'));
  assert.ok(css && css.type === 'asset');
  const secondRow = { ...ROW, id: 'prop-2', title: 'کالای دوم', supplierId: 'sup-2', supplierName: 'شرکت کیان‌تجارت' };
  const activeCatalog = [
    ...Array.from({ length: 11 }, (_, i) => ({ id: 'active-' + i, title: 'کالای منتشرشده ' + i, supplierName: 'تأمین‌کننده دیگر' })),
    { id: 'active-match', title: 'محصول منتشرشده هدف', supplierId: 'sup-2', supplierName: 'شرکت تأمین کیان‌تجارت' },
    { id: 'central-match', title: 'کالای واردشدهٔ مرکزی', category: 'کالای دیجیتال', image: '/fixture-image.png' },
  ];
  let rows = [ROW, secondRow];
  const initialFields = [
    { field_key: '/title', decision: 'pending', reason: '', value_hash: 'title-hash', value: ROW.title },
    { field_key: '/description', decision: 'pending', reason: '', value_hash: 'corrected-description-hash', value: 'توضیحات اصلاح‌شده دربارهٔ مشخصات محصول و شیوهٔ استفاده از آن. '.repeat(12) },
    { field_key: '/barcode', decision: 'approved', reason: '', value_hash: 'barcode-hash', value: ROW.barcode },
    { field_key: '/imageUrl', decision: 'pending', reason: '', value_hash: 'image-hash', value: '/static/uploads/products/test.webp' },
    { field_key: '/imageUrls/0', decision: 'pending', reason: '', value_hash: 'gallery-hash', value: '/static/uploads/products/test-gallery.webp' },
  ];
  let fields = initialFields;
  let history: { field_key: string; action: string }[] = [];
  const revisedGallery = { ...initialFields[4], value: '/static/uploads/products/revised-gallery.webp', value_hash: 'revised-gallery-hash' };
  let publicationWarehouses = [
    { id: 'warehouse-1', name: 'انبار غرب', cityName: 'تهران' },
    { id: 'warehouse-2', name: 'انبار شرق', cityName: 'کرج' },
    { id: 'warehouse-3', name: 'انبار جنوب', cityName: 'قم' },
  ];
  const decisions: Array<{ id: string; status: string; rejectionReason?: string; supplierWarehouseId?: string }> = [];
  const fieldSaves: unknown[] = [];
  const warehouseError = 'انبار مبدأ تغییر کرده است.';
  let rejectAttempts = 0;
  let rejectResponse: import('node:http').ServerResponse | undefined;
  const server = createServer(async (req, res) => {
    const path = req.url ?? '';
    res.setHeader('Content-Type', 'application/json');
    if (path === '/api/v1/admin/products/proposals') return res.end(JSON.stringify(rows));
    if (path === '/api/v1/admin/products/active-catalog') return res.end(JSON.stringify(activeCatalog));
    if (path.startsWith('/api/v1/admin/product-field-reviews/')) {
      const proposal = rows.find(row => path.endsWith(`/${row.id}`));
      if (req.method === 'PUT') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const parsed = JSON.parse(body);
        fieldSaves.push(parsed);
        if (fieldSaves.length === 1) {
          fields = fields.map(field => field.field_key === revisedGallery.field_key ? revisedGallery : field);
          return res.writeHead(400).end(JSON.stringify({ error: 'field changed; reload review' }));
        }
        fields = fields.map(field => parsed.fields.find((updated: typeof field) => updated.field_key === field.field_key) ?? field);
      }
      return res.end(JSON.stringify(proposal?.id === ROW.id
        ? { proposal, fields, publicationWarehouseRequired: true, publicationWarehouses, history }
        : { proposal, fields: [], history: [] }));
    }
    const decision = path.match(/^\/api\/v1\/admin\/approvals\/([^/]+)\/review$/);
    if (decision && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const parsed = JSON.parse(body);
      if (parsed.status === 'rejected' && ++rejectAttempts === 1) {
        rejectResponse = res;
        return;
      }
      if (parsed.supplierWarehouseId === 'warehouse-1') {
        publicationWarehouses = publicationWarehouses.filter(warehouse => warehouse.id !== 'warehouse-1');
        return res.writeHead(409).end(JSON.stringify({ code: 'publication_warehouse_unavailable', error: warehouseError }));
      }
      decisions.push({ id: decision[1], ...parsed });
      const productId = parsed.status === 'approved' ? 'published-accurate' : undefined;
      if (productId) {
        activeCatalog.unshift(
          { id: 'published-same-title', title: ROW.title, supplierId: 'sup-2', supplierName: 'تأمین‌کننده هم‌نام کالا' },
          { id: productId, title: ROW.title, supplierId: ROW.supplierId, supplierName: ROW.supplierName },
        );
      }
      rows = rows.map(row => row.id === decision[1] ? { ...row, status: parsed.status, product_id: productId } : row);
      return res.end(JSON.stringify({ success: true, id: decision[1], status: parsed.status, productId }));
    }
    if (path.startsWith('/api/')) return res.end('[]');
    if (path === '/fixture-image.png') {
      res.setHeader('Content-Type', 'image/png');
      return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5x8AAAAASUVORK5CYII=', 'base64'));
    }
    if (path === '/catalog.css') {
      res.setHeader('Content-Type', 'text/css');
      return res.end(css.source);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(`<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/catalog.css"><div id="root"></div><script>${bundle.outputFiles[0].text}</script>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', `--explicitly-allowed-ports=${address.port}`],
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : process.platform === 'win32' ? { channel: 'chrome' as const } : {}),
  }).catch(async error => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    throw error;
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 320, height: 568, isMobile: true, hasTouch: true });
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.waitForFunction(() => document.getElementById('root')?.textContent?.includes('کالای تست'));
    const active = '[aria-labelledby="admin-active-catalog"]';
    await page.waitForFunction(selector => document.querySelectorAll(selector + ' article').length === 10, {}, active);
    await page.type('input[aria-label="جستجوی کاتالوگ فعال"]', 'تامين كيان تجارت');
    await page.waitForFunction(selector => {
      const articles = document.querySelectorAll(selector + ' article');
      return articles.length === 1 && articles[0].textContent?.includes('محصول منتشرشده هدف') &&
        articles[0].textContent.includes('شرکت تأمین کیان‌تجارت');
    }, {}, active);
    const catalogSearch = 'input[aria-label="جستجوی کاتالوگ فعال"]';
    await page.$eval(catalogSearch, input => (input as HTMLInputElement).select());
    await page.type(catalogSearch, 'فروشگاه مرکزی');
    await page.waitForFunction(selector => {
      const articles = document.querySelectorAll(selector + ' article');
      return articles.length === 1 && articles[0].textContent?.includes('کالای واردشدهٔ مرکزی') &&
        articles[0].textContent.includes('فروشگاه مرکزی سلرشو');
    }, {}, active);
    const quality = active + ' input[type="checkbox"]';
    await page.tap(quality);
    await page.waitForFunction(selector => document.querySelectorAll(selector + ' article').length === 0, {}, active);
    await page.tap(quality);
    await page.$eval(catalogSearch, input => (input as HTMLInputElement).select());
    await page.type(catalogSearch, 'تامين كيان تجارت');
    await page.waitForFunction(selector => document.querySelector(selector + ' article')?.textContent?.includes('تصویر ندارد'), {}, active);
    assert.ok(await page.$('button[aria-label="بازبینی کالای تست"]'), 'a proposal should have one explicit review button');
    assert.equal(await page.$$eval('article button', buttons => buttons.filter(button => button.closest('article')?.textContent?.includes('کالای تست')).length), 1);
    const search = 'input[aria-label="جستجوی صف بازبینی"]';
    await page.type(search, 'كيان تجارت');
    await page.waitForFunction(() => !!document.querySelector('button[aria-label="بازبینی کالای دوم"]') &&
      !document.querySelector('button[aria-label="بازبینی کالای تست"]'));
    await page.$eval(search, input => (input as HTMLInputElement).select());
    await page.type(search, '123');
    await page.select('select[aria-label="فیلتر تأمین‌کننده"]', ROW.supplierId);
    await page.waitForFunction(() => !document.querySelector('button[aria-label="بازبینی کالای دوم"]'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    const stepNav = 'dialog nav[aria-label="جابه‌جایی بین مراحل بازبینی"]';
    const corrected = 'dialog article[data-correction]';
    const go = async (direction: 'قبل' | 'بعد') => {
      const button = stepNav + ' button::-p-text(مرحلهٔ ' + direction + ')';
      await page.$eval(button, el => el.scrollIntoView({ block: 'center' }));
      await page.tap(button);
    };
    fields = [...initialFields, ...['/variants/0/name', '/stock'].map((field_key, i) => ({
      ...initialFields[0], field_key, value_hash: field_key, value: i ? '0' : 'مدل سرمه‌ای',
    }))];
    history = ['/imageUrls/0', '/stock'].map(field_key => ({ field_key, action: 'resubmitted' }));
    await page.tap('button[aria-label="بازبینی کالای تست"]');
    await page.waitForSelector(corrected + '[data-field-key="/imageUrls/0"] h3:focus');
    assert.equal(await page.$$eval(corrected, nodes => nodes.length), 1);
    assert.deepEqual(await page.$$eval('dialog .supply-progress small', nodes => nodes.map(n => n.textContent)), ['۱ تغییر', '۱ تغییر']);
    assert.equal(await page.$eval('dialog[open]', el => el.scrollWidth <= el.clientWidth), true);
    await go('بعد');
    await page.waitForSelector('dialog [data-field-key="/variants/0/name"] h3:focus');
    assert.equal(await page.$(corrected), null);
    await go('بعد');
    await page.waitForSelector(corrected + '[data-field-key="/stock"] h3:focus');
    assert.equal(await page.$$eval(stepNav + ' button', nodes => nodes.length), 1);
    await go('قبل');
    await page.waitForSelector('dialog [data-field-key="/variants/0/name"] h3:focus');
    await page.tap('dialog [aria-label="بستن پنجره بازبینی"]');
    await page.waitForSelector('dialog[open]', { hidden: true });
    history = [];
    fields = initialFields;
    await page.tap('button[aria-label="بازبینی کالای تست"]');
    await page.waitForSelector('dialog[open] [data-field-key="/title"]');
    assert.equal(await page.$(corrected), null);
    const publish = 'dialog button::-p-text(تأیید نهایی و انتشار)';
    assert.equal(await page.$eval(publish, button => (button as HTMLButtonElement).disabled), true);
    const approveAll = 'dialog button::-p-text(تأیید همه)';
    const inMobileViewport = (bounds: DOMRect) => bounds.height >= 44 && bounds.top >= 0 && bounds.bottom <= 568 && bounds.left >= 0 && bounds.right <= 320;
    assert.ok(inMobileViewport(await page.$eval(approveAll, button => button.getBoundingClientRect().toJSON())), 'bulk review is reachable as soon as the dialog opens');
    assert.ok(inMobileViewport(await page.$eval('dialog [aria-label="تأیید نام کالا"]', button => button.getBoundingClientRect().toJSON())), 'the first decision is visible without scrolling past product metadata');
    const firstField = 'dialog [data-field-key="/title"]';
    const jump = 'dialog select[aria-label="رفتن به فیلد"]';
    assert.equal(await page.$$eval('dialog [data-field-key]', fields => fields.length), 2, 'identity fields are editable together');
    assert.equal(await page.$$eval(firstField + ' button', buttons => buttons.length), 2, 'pending fields only show the two decisions');
    assert.equal(await page.$$eval('dialog .supply-progress li', items => items.length), 4);
    assert.equal(await page.$('dialog [aria-label="مورد بعدی"]'), null);
    assert.equal(await page.$(jump + ' option[value="/barcode"]'), null);
    assert.doesNotMatch(await page.$eval('dialog[open]', el => el.innerText), /بارکد|[۰-۹]+ از [۰-۹]+ مورد/);
    await page.select(jump, '/description');
    const description = 'dialog [data-field-key="/description"]';
    await page.waitForSelector(description + ' textarea');
    assert.equal(await page.$eval(description + ' textarea', field => (field as HTMLTextAreaElement).value), initialFields[1].value);
    await page.select(jump, '/title');
    await page.tap('dialog [aria-label="تأیید نام کالا"]');
    await page.waitForSelector(description);
    await page.select(jump, '/title');
    await page.tap('dialog [aria-label="بازگرداندن نام کالا به در انتظار بررسی"]');
    assert.equal(await page.$eval('dialog [aria-label="تأیید نام کالا"]', button => button.getAttribute('aria-pressed')), 'false');
    assert.equal(await page.$$eval(firstField + ' button', buttons => buttons.length), 2);
    await page.setViewport({ width: 1018, height: 678, isMobile: true, hasTouch: true });
    assert.equal(await page.$$eval('dialog [data-field-key]', fields => fields.length), 2, 'desktop review shows decisions beside each field');
    assert.equal(await page.$eval('dialog[open]', dialog => dialog.scrollWidth), await page.$eval('dialog[open]', dialog => dialog.clientWidth));
    await page.setViewport({ width: 320, height: 568, isMobile: true, hasTouch: true });
    await page.tap('dialog [aria-label="رد و درخواست اصلاح نام کالا"]');
    await page.waitForSelector('textarea[aria-label="دلیل رد نام کالا"]');
    assert.equal(await page.$eval('dialog button::-p-text(ارسال برای اصلاح)', button => (button as HTMLButtonElement).disabled), true);
    await page.type('dialog textarea[aria-label="دلیل رد نام کالا"]', 'نام دقیق کالا را بنویسید');
    await go('بعد');
    await page.waitForSelector('dialog [data-field-key="/imageUrl"]', { visible: true });
    assert.equal(await page.$(firstField), null);
    await go('قبل');
    assert.equal(await page.$eval('dialog textarea[aria-label="دلیل رد نام کالا"]', el => (el as HTMLTextAreaElement).value), 'نام دقیق کالا را بنویسید');
    await page.tap(approveAll);
    assert.match(await page.$eval(`${jump} option[value="/description"]`, option => option.textContent ?? ''), /تأیید شده/);
    assert.equal(await page.$$eval(`${jump} optgroup[label="تصاویر"] option`, options => options.filter(option => option.textContent?.includes('تأیید شده')).length), 2);
    assert.equal(await page.$eval('dialog [aria-label="رد و درخواست اصلاح نام کالا"]', button => button.getAttribute('aria-pressed')), 'true');
    assert.equal(await page.$eval('dialog textarea[aria-label="دلیل رد نام کالا"]', el => (el as HTMLTextAreaElement).value), 'نام دقیق کالا را بنویسید');
    assert.equal(await page.$eval(publish, button => (button as HTMLButtonElement).disabled), true);
    assert.deepEqual(fieldSaves, []);
    assert.deepEqual(decisions, []);
    await page.tap('dialog [aria-label="تأیید نام کالا"]');
    assert.match(await page.$eval(`${jump} option[value="/title"]`, option => option.textContent ?? ''), /تأیید شده/);
    const warehouse = 'dialog select::-p-aria(انبار مبدأ کالا)';
    await page.waitForSelector(warehouse, { visible: true, timeout: 4000 });
    assert.equal(await page.$eval(publish, button => (button as HTMLButtonElement).disabled), true);
    assert.equal(await page.$eval(warehouse, select => (select as HTMLSelectElement).options[1]?.text), 'انبار غرب (تهران)');
    await page.select(warehouse, 'warehouse-2');
    assert.equal(await page.$eval(publish, button => (button as HTMLButtonElement).disabled), false);
    const bounds = await page.$eval(publish, button => button.getBoundingClientRect().toJSON());
    assert.ok(bounds.height >= 44 && bounds.top >= 0 && bounds.bottom <= 568 && bounds.left >= 0 && bounds.right <= 320);
    await page.tap(publish);
    await page.waitForFunction(() => Array.from(document.querySelectorAll('dialog [role="alert"]')).some(alert => alert.textContent?.includes('خطایی رخ داد')));
    assert.deepEqual(decisions, []);
    await page.tap('dialog [aria-label="بستن پنجره بازبینی"]');
    await page.tap('button[aria-label="بازبینی کالای تست"]');
    await page.waitForSelector(approveAll, { visible: true });
    await page.tap(approveAll);
    assert.equal(await page.$eval(publish, button => (button as HTMLButtonElement).disabled), true);
    assert.equal(fieldSaves.length, 1);
    assert.deepEqual(decisions, []);
    await page.select(warehouse, 'warehouse-1');
    await page.tap(publish);
    await page.waitForFunction(() => {
      const select = document.querySelector<HTMLSelectElement>('dialog footer select');
      return select && !select.disabled && !select.querySelector('option[value="warehouse-1"]') && select.value === '';
    });
    assert.equal(await page.$eval(publish, button => (button as HTMLButtonElement).disabled), true);
    assert.deepEqual(decisions, []);
    await page.select(warehouse, 'warehouse-2');
    await page.tap(publish);
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    const approvals = initialFields.filter(field => field.decision === 'pending').map(field => ({ ...field, decision: 'approved' }));
    assert.deepEqual(fieldSaves, [
      { fields: approvals },
      { fields: approvals.map(field => field.field_key === revisedGallery.field_key ? { ...revisedGallery, decision: 'approved' } : field) },
    ]);
    assert.deepEqual(decisions, [{ id: ROW.id, status: 'approved', supplierWarehouseId: 'warehouse-2' }]);
    await page.waitForFunction(() => !document.querySelector('button[aria-label="بازبینی کالای تست"]'));
    await page.select('select[aria-label="فیلتر وضعیت"]', 'approved');
    await page.tap('button::-p-text(یافتن در کاتالوگ فعال)');
    await page.waitForFunction(selector => {
      const articles = document.querySelectorAll(selector + ' article');
      const search = document.querySelector<HTMLInputElement>(selector + ' input');
      return search?.value === 'published-accurate' && articles.length === 1 &&
        articles[0].textContent?.includes('تازه تأیید شده') && !articles[0].textContent.includes('هم‌نام کالا');
    }, {}, active);
    await page.select('select[aria-label="فیلتر وضعیت"]', 'pending');
    await page.select('select[aria-label="فیلتر تأمین‌کننده"]', 'all');
    await page.tap('button[aria-label="بازبینی کالای دوم"]');
    await page.tap('dialog button::-p-text(رد کل کالا)');
    const reject = 'dialog button::-p-text(تأیید رد کالا)';
    await page.waitForSelector(reject, { visible: true });
    assert.equal(await page.$eval(reject, button => (button as HTMLButtonElement).disabled), true);
    await page.type('dialog textarea[aria-label="دلیل رد کالا"]', 'تصویر اصلی باید اصلاح شود');
    await page.tap(reject);
    await waitFor(() => !!rejectResponse);
    await page.keyboard.press('Escape');
    assert.ok(await page.$('dialog[open]'), 'Escape must keep the decision open while the request is pending');
    rejectResponse?.writeHead(500).end('{"error":"ثبت تصمیم انجام نشد"}');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('dialog [role="alert"]')).some(alert => alert.textContent?.includes('ثبت تصمیم انجام نشد')));
    assert.equal(await page.$eval('dialog textarea[aria-label="دلیل رد کالا"]', el => (el as HTMLTextAreaElement).value), 'تصویر اصلی باید اصلاح شود');
    await page.tap(reject);
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    assert.deepEqual(decisions[1], { id: secondRow.id, status: 'rejected', rejectionReason: 'تصویر اصلی باید اصلاح شود' });
    await page.select('select[aria-label="فیلتر وضعیت"]', 'rejected');
    await page.waitForSelector('button[aria-label="بازبینی کالای دوم"]');
  } finally {
    rejectResponse?.end();
    await browser.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
