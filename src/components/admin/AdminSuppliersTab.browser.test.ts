import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';
import { build as buildStyles } from 'vite';
import type { AdminSupplierRow, SupplierDetail } from './AdminSuppliersTab';

test('admin can find a supplier on a later page and review and reject its request on a phone', { timeout: 90000 }, async () => {
  const css = await buildStyles({ configFile: false, plugins: [tailwindcss()], logLevel: 'silent', build: { write: false, rollupOptions: { input: 'scripts/fixtures/panels.css' } } });
  const outputs = (Array.isArray(css) ? css : [css]).flatMap(result => 'output' in result ? result.output : []);
  const styles = outputs.find(output => output.type === 'asset' && output.fileName.endsWith('.css'));
  assert.ok(styles?.type === 'asset');
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'admin-session', setup(builder) {
      builder.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
        contents: 'import { toPersianDigits } from "./src/utils/formatters"; export const useStore = () => ({ toPersianDigits });',
        resolveDir: process.cwd(),
      }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { AdminSuppliersTab } from './src/components/admin/AdminSuppliersTab';
      import { tokenStore } from './src/services/apiClient';
      tokenStore.setToken('synthetic');
      createRoot(document.getElementById('root')).render(<AdminSuppliersTab />);
    ` },
  });
  const first: AdminSupplierRow = { id: 'first', name: 'فروشگاه اول', warehouseCity: 'تهران', rating: 4, totalProducts: 1, deliveryScore: 91, approvalStatus: 'pending_approval', supportsDirectShipping: false };
  const second: AdminSupplierRow = { ...first, id: 'second', name: 'کالای ایرانی', warehouseCity: 'کرج' };
  const approved: AdminSupplierRow = { ...first, id: 'approved', name: 'فروشگاه همکار', approvalStatus: 'approved' };
  const queryHistory: URLSearchParams[] = [];
  let rejectPayload: unknown;
  const catalogQueries: URLSearchParams[] = [];
  const orderQueries: URLSearchParams[] = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    response.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/v1/admin/suppliers/records') {
      queryHistory.push(url.searchParams);
      const pending = url.searchParams.get('status') === 'pending_approval';
      const laterPage = url.searchParams.get('cursor') === 'later+/page';
      const suppliers = laterPage ? [second] : pending ? [first] : [first, approved];
      const hasMore = pending && !laterPage && second.approvalStatus === 'pending_approval';
      response.end(JSON.stringify({ suppliers, hasMore, nextCursor: hasMore ? 'later+/page' : '' }));
    } else if (url.pathname === '/api/v1/admin/suppliers/second') {
      const detail: SupplierDetail = {
        supplier: { ...second, owner: { userId: 'owner', fullName: 'مالک فروشگاه', email: 'owner@example.test', mobile: '09120000001', isActive: true } },
        counts: { products: 2, activeProducts: 1, variants: 4, proposals: { pending: 0, approved: 0, rejected: 0 }, orders: { total: 2, paid: 1, directShipmentsByStatus: { shipped: 1 } } },
        warehouses: [], members: [], shippingMethods: [], tapin: { shopId: '', connected: false },
        finance: { currencyUnit: 'TOMAN', balance: null, settlements: [] }, history: [], gaps: [],
      };
      response.end(JSON.stringify(detail));
    } else if (url.pathname === '/api/v1/admin/suppliers/second/products') {
      catalogQueries.push(url.searchParams);
      const later = url.searchParams.has('cursor');
      const filtered = url.searchParams.get('q') === 'کفش';
      const all = url.searchParams.get('status') === 'all';
      const product = (id: string, title: string) => ({ id, title, active: !later, category: 'پوشاک', variants: 2 });
      response.end(JSON.stringify({ items: [later ? product('b', 'کفش دوم') : product('a', 'کفش اول')], nextCursor: all && !filtered && !later ? 'a' : '' }));
    } else if (url.pathname === '/api/v1/admin/suppliers/second/orders') {
      orderQueries.push(url.searchParams);
      response.end(JSON.stringify({ items: [{ id: 'one', orderNumber: 'ORD-1', storeName: 'فروشگاه آزمایشی', status: 'shipped', fulfillmentMethod: 'mixed',
        createdAt: '2026-11-29T12:00:00Z', paymentStatus: 'paid', supplierItems: [{ id: 'i1', title: 'کیف سفارش', quantity: 2, unitPrice: 20000 }],
        supplierShipments: [{ id: 'ship', carrier: 'پست', trackingNumber: '7190', status: 'shipped' }],
      }] }));
    } else if (url.pathname === '/api/v1/admin/suppliers/second/reject' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      rejectPayload = JSON.parse(body);
      second.approvalStatus = 'rejected';
      second.rejectionReason = 'مدارک ناقص';
      response.end(JSON.stringify({ success: true, supplierId: second.id, status: second.approvalStatus, reason: second.rejectionReason }));
    } else if (url.pathname === '/') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><html dir="rtl" lang="fa"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' + styles.source + '</style><div id="root"></div><script>' + bundle.outputFiles[0].text + '</script></html>');
    } else {
      response.statusCode = 404;
      response.end('{}');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    const browser = await puppeteer.launch({
      headless: true, args: ['--no-sandbox', `--explicitly-allowed-ports=${address.port}`],
      ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}),
    });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      await page.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true });
      await page.goto(`http://127.0.0.1:${address.port}/`);
      await page.waitForSelector('button[aria-label="مشاهده جزئیات فروشگاه همکار"]');
      const click = async (label: string, rootSelector = 'body') => {
        const handle = await page.waitForFunction((name, region) => [...document.querySelectorAll<HTMLButtonElement>(`${region} button`)].find(element => !element.disabled && element.textContent?.trim() === name), {}, label, rootSelector);
        const button = handle.asElement();
        assert.ok(button);
        await (await button.toElement('button')).click();
      };

      await click('در انتظار تأیید');
      await page.waitForSelector('button[aria-label="مشاهده جزئیات فروشگاه اول"]');
      assert.equal(await page.$('button[aria-label="مشاهده جزئیات فروشگاه همکار"]'), null);
      assert.equal(queryHistory[1].get('status'), 'pending_approval');
      await click('نمایش تأمین‌کنندگان بیشتر');
      const supplierButton = 'button[aria-label="مشاهده جزئیات کالای ایرانی"]';
      await page.waitForSelector(supplierButton);
      assert.equal(queryHistory[2].get('status'), 'pending_approval');
      assert.equal(queryHistory[2].get('cursor'), 'later+/page');

      await page.$eval('input[type="search"]', input => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, 'كالاي');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.waitForFunction(() => !document.querySelector('button[aria-label="مشاهده جزئیات فروشگاه اول"]'));
      await page.click(supplierButton);
      await page.waitForFunction(() => document.querySelector('dialog:modal')?.textContent?.includes('مالک فروشگاه'));
      assert.equal(await page.evaluate(() => (document.querySelector('dialog:modal') as HTMLDialogElement)?.innerText.includes('مالک فروشگاه')), false, 'contact details start collapsed');
      await page.click('dialog:modal summary::-p-text(مشخصات و تماس)');
      assert.equal(await page.evaluate(() => (document.querySelector('dialog:modal') as HTMLDialogElement)?.innerText.includes('مالک فروشگاه')), true);
      await page.click('dialog:modal summary::-p-text(مشخصات و تماس)');
      await click('همهٔ سفارش‌ها ۲', 'dialog:modal section[aria-label="خلاصه عملکرد"]');
      await page.waitForSelector('button[aria-label="جزئیات سفارش ORD-1"]');
      assert.equal(orderQueries.at(-1)?.get('subset'), null);
      const closeSelector = 'dialog:modal button[aria-label="بستن کالای ایرانی"]';
      assert.equal(await page.$eval(closeSelector, button => {
        const rect = button.getBoundingClientRect();
        return rect.height >= 44 && rect.top >= 0 && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), true, 'close stays reachable while the order list has focus');
      await click('بستن فهرست سفارش‌ها', 'dialog:modal');
      assert.match(await page.evaluate(() => document.activeElement?.textContent?.trim()) ?? '', /همهٔ سفارش‌ها/);
      await click('کالای فعال ۱', 'dialog:modal');
      await page.waitForFunction(() => document.querySelector('dialog:modal')?.textContent?.includes('کفش اول'));
      assert.equal(catalogQueries[0].get('status'), 'active');
      await click('همهٔ کالاها', 'dialog:modal');
      await click('نمایش کالاهای بیشتر', 'dialog:modal');
      await page.waitForFunction(() => document.querySelector('dialog:modal')?.textContent?.includes('کفش دوم'));
      assert.equal(catalogQueries.at(-1)?.get('cursor'), 'a');
      await page.type('dialog:modal input[type="search"]', 'کفش');
      await click('جست‌وجو', 'dialog:modal');
      await page.waitForFunction(() => {
        const list = document.querySelector('dialog:modal')?.textContent;
        return list?.includes('کفش اول') && !list.includes('کفش دوم');
      });
      assert.equal(catalogQueries.at(-1)?.get('q'), 'کفش');
      await click('سفارش پرداخت‌شده ۱', 'dialog:modal');
      await page.waitForSelector('button[aria-label="جزئیات سفارش ORD-1"]');
      assert.equal(orderQueries.at(-1)?.get('subset'), 'paid');
      await page.click('button[aria-label="جزئیات سفارش ORD-1"]');
      await page.waitForFunction(() => Array.from(document.querySelectorAll('dialog:modal')).some(dialog => dialog.textContent?.includes('کیف سفارش') && dialog.textContent.includes('7190')));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelectorAll('dialog:modal').length === 1);
      await click('ارسال‌شده ۱', 'dialog:modal');
      await page.waitForSelector('button[aria-label="جزئیات سفارش ORD-1"]');
      assert.equal(orderQueries.at(-1)?.get('shipmentStatus'), 'shipped');
      await click('رد درخواست', 'dialog:modal');
      await page.waitForSelector('dialog:modal textarea');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelectorAll('dialog:modal').length === 1);
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'رد درخواست');

      await click('رد درخواست', 'dialog:modal');
      await page.$eval('dialog:modal textarea', input => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        setter?.call(input, 'مدارک ناقص');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click('تأیید رد', 'dialog:modal');
      await page.waitForFunction(() => document.querySelector('dialog:modal')?.textContent?.includes('ردشده'));
      assert.deepEqual(rejectPayload, { reason: 'مدارک ناقص' });
      await page.waitForSelector('dialog:modal button[aria-label="بستن کالای ایرانی"]:not([disabled])');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog:modal') && document.activeElement?.getAttribute('type') === 'search');
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
