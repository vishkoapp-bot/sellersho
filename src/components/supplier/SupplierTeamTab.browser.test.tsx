import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

test('supplier manager verifies the employee mobile before creating the account', { timeout: 30000 }, async () => {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'supplier-store', setup(builder) {
      builder.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'fixture' }));
      builder.onLoad({ filter: /^store$/, namespace: 'fixture' }, () => ({
        contents: "export const useStore = () => ({ supplierSession: { supplierId: 'test-supplier' } });",
      }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { ToastProvider } from './src/context/ToastContext';
      import { SupplierTeamTab } from './src/components/supplier/SupplierTeamTab';
      createRoot(document.getElementById('root')).render(<ToastProvider><SupplierTeamTab /></ToastProvider>);
    ` },
  });

  const mobile = '09120000555';
  const invitePaths: string[] = [];
  const payloads: unknown[] = [];
  const server = createServer(async (req, res) => {
    if (!req.url?.startsWith('/api/')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html><html lang="fa" dir="rtl"><div id="root"></div><script>${bundle.outputFiles[0].text}</script>`);
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') {
      res.end('[]');
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    invitePaths.push(req.url);
    payloads.push(payload);
    if (req.url.endsWith('/invite-otp')) {
      res.end(JSON.stringify({ expiresIn: 300, resendAfter: 30 }));
    } else if (payload.code !== '123456') {
      res.statusCode = 422;
      res.end(JSON.stringify({ error: 'کد تأیید نادرست یا منقضی شده است.' }));
    } else {
      res.statusCode = 201;
      res.end(JSON.stringify({ ...payload, id: 'member-1', permissions: ['orders.manage'], isActive: true }));
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'], ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}) });
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await page.evaluateOnNewDocument(() => localStorage.setItem('seler_sho_jwt_token', 'synthetic-manager-session'));
      await page.goto(`http://127.0.0.1:${address.port}/`);
      await page.click('button[aria-haspopup="dialog"]');
      assert.equal(await page.$('dialog input[type="password"]'), null);
      await page.type('dialog input[autocomplete="name"]', 'Verified Member');
      await page.type('dialog input[minlength="3"]', 'member');
      await page.type('dialog input[type="tel"]', '۰۹۱۲۰۰۰۰۵۵۵');
      await page.select('dialog select', 'orders');
      await page.click('dialog button[type="submit"]');
      const verification = 'dialog input[autocomplete="one-time-code"]';
      await page.waitForSelector(verification, { visible: true, timeout: 5000 });
      assert.deepEqual(payloads, [{ mobile, roleKey: 'orders' }]);
      assert.ok(await page.$('dialog input[type="tel"]:disabled'));
      assert.ok(await page.$('dialog select:disabled'));
      assert.ok(await page.$('dialog button[type="submit"]:disabled'));
      await page.type(verification, '۰۰۰۰۰۰');
      await page.click('dialog button[type="submit"]');
      await page.waitForSelector('dialog [role="alert"]', { visible: true, timeout: 5000 });
      assert.equal(await page.evaluate(() => localStorage.getItem('seler_sho_jwt_token')), 'synthetic-manager-session');
      await page.$eval(verification, (input: HTMLInputElement) => input.select());
      await page.type(verification, '۱۲۳۴۵۶');
      await page.click('dialog button[type="submit"]');
      await page.waitForSelector('dialog', { hidden: true, timeout: 5000 });
      assert.equal(await page.$eval('li h3', el => el.textContent), 'Verified Member');
      assert.deepEqual(invitePaths, ['/api/v1/supplier/team/invite-otp', '/api/v1/supplier/team', '/api/v1/supplier/team']);
      assert.deepEqual(payloads.at(-1), { fullName: 'Verified Member', username: 'member', mobile, roleKey: 'orders', code: '123456' });
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
