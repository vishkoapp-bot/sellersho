import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

test('admin reviews return details and confirms decisions only while requested', { timeout: 60000 }, async () => {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { AdminSupportReturnsTab } from './src/components/admin/AdminNewTabs';
      import { tokenStore } from './src/services/apiClient';
      tokenStore.setToken('synthetic');
      createRoot(document.getElementById('root')).render(<AdminSupportReturnsTab />);
    ` },
  });
  const record = (id: string, status: string) => ({
    id, orderId: 'order-' + id, orderNumber: 'ORD-' + id, returnCode: 'RET-' + id, status, reason: 'جعبه آسیب‌دیده بود',
    createdAt: '2026-11-30T10:00:00Z', destinationName: 'انبار آزمایشی', destinationType: 'central',
    items: [{ id: 'item-' + id, orderItemId: 'line-' + id, title: 'کفش آزمایشی', variantName: 'اندازه ۴۲', qty: 2, qcStatus: 'pending' }],
  });
  const rows = [record('001', 'requested'), record('002', 'requested'), record('003', 'shipped')];
  const decisions: { id: string; action: string; adminNote: string }[] = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    response.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/v1/returns') {
      const secondPage = url.searchParams.get('cursor') === 'older';
      response.end(JSON.stringify({ returns: secondPage ? rows.slice(2) : rows.slice(0, 2), nextCursor: secondPage ? '' : 'older' }));
    } else if (url.pathname.startsWith('/api/v1/returns/')) {
      const [id, action] = url.pathname.slice('/api/v1/returns/'.length).split('/');
      const row = rows.find(item => item.id === id);
      if (row && action && request.method === 'POST') {
        let body = '';
        for await (const chunk of request) body += chunk;
        decisions.push({ id, action, adminNote: JSON.parse(body).adminNote });
        row.status = action === 'approve' ? 'approved' : 'rejected';
      }
      response.end(JSON.stringify({ return: row }));
    } else if (url.pathname === '/') {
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
  try {
    const browser = await puppeteer.launch({
      headless: true, args: ['--no-sandbox', `--explicitly-allowed-ports=${address.port}`],
      ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}),
    });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      await page.setViewport({ width: 360, height: 720 });
      await page.goto(`http://127.0.0.1:${address.port}/`);
      const button = (label: string) => page.locator(`button::-p-text(${label})`);
      const detail = (code: string) => page.locator(`button[aria-label="جزئیات مرجوعی ${code}"]`);
      await detail('RET-001').click();
      await page.waitForFunction(() => document.querySelector('dialog:modal')?.textContent?.includes('کفش آزمایشی'));
      assert.match(await page.$eval('dialog:modal', dialog => dialog.textContent ?? ''), /ORD-001.*انبار آزمایشی/s);
      await button('تأیید مرجوعی').click();
      assert.deepEqual(decisions, []);
      await button('ثبت تأیید').click();
      await page.waitForFunction(() => document.querySelector('dialog:modal')?.textContent?.includes('تأییدشده'));
      assert.deepEqual(decisions, [{ id: '001', action: 'approve', adminNote: '' }]);
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog:modal', { hidden: true });
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'جزئیات مرجوعی RET-001');

      await detail('RET-002').click();
      await button('رد مرجوعی').click();
      await page.locator('dialog:modal textarea').fill('اطلاعات تکمیلی درخواست ناقص است');
      await button('ثبت رد').click();
      await page.waitForFunction(() => document.querySelector('dialog:modal')?.textContent?.includes('ردشده'));
      assert.deepEqual(decisions[1], { id: '002', action: 'reject', adminNote: 'اطلاعات تکمیلی درخواست ناقص است' });
      await page.keyboard.press('Escape');
      await button('نمایش مرجوعی‌های بیشتر').click();
      await detail('RET-003').click();
      await page.waitForFunction(() => document.querySelector('dialog:modal')?.textContent?.includes('در مسیر بازگشت'));
      assert.doesNotMatch(await page.$eval('dialog:modal', dialog => dialog.textContent ?? ''), /تأیید مرجوعی|رد مرجوعی|بازپرداخت وجه/);
      assert.equal(decisions.length, 2);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
