import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, before } from 'node:test';
import { build } from 'esbuild';
import puppeteer, { type Browser } from 'puppeteer';
import type { SupplierPayoutDto, SupplierProfileFull, SupplierSettlementBalance } from '../../services/supplierApi';

const profile: SupplierProfileFull = {
  id: 'supplier-1', name: 'Synthetic Supplier', company_name: 'Synthetic Supplier',
  ownerContact: { fullName: '', email: '' },
  description: '', warehouse_city: '', warehouse_city_confirmed: false, logo_url: '',
};
const balance: SupplierSettlementBalance = {
  earned: 100000, reserved: 0, paid: 0, returnCharges: 0, returnClawbacks: 0, adjustments: 0, storageFees: 0, available: 100000,
};
const payout: SupplierPayoutDto = {
  id: 'payout-1', amount: 100000, status: 'pending', shaba: 'IR000000000000000000000002',
  bank_name: 'Synthetic Bank', account_holder: 'Synthetic Holder', created_at: '2026-11-29T09:00:00Z',
};
const profileWrites: unknown[] = [];
const payoutWrites: { payload: unknown; key: string | string[] | undefined }[] = [];
const settlementAccount = {
  id: 'account-1', account_holder: 'Synthetic Holder', bank_name: 'Synthetic Bank', card_last4: '0001', shaba_last4: '0002',
};
let baseUrl: string;
let browser: Browser;
let script: string;

const server = createServer(async (req, res) => {
  if (!req.url?.startsWith('/api/')) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="fa" dir="rtl"><div id="root"></div><script>${script}</script>`);
    return;
  }
  const send = (body: unknown, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  switch (req.url) {
    case '/api/v1/supplier/profile': {
      if (req.method === 'GET') return send(profile);
      let body = '';
      for await (const chunk of req) body += chunk;
      const update = JSON.parse(body);
      profileWrites.push(update);
      if (update.warehouse_city === '') return send({ error: 'Warehouse city required' }, 400);
      Object.assign(profile, update);
      return send(profile);
    }
    case '/api/v1/supplier/warehouses':
      return send([]);
    case '/api/v1/supplier/settlement/balance':
      return send(payoutWrites.length ? { ...balance, reserved: 100000, available: 0 } : balance);
    case '/api/v1/supplier/settlement/accounts':
      return send([settlementAccount]);
    case '/api/v1/supplier/settlement/history':
      return send(payoutWrites.length ? [payout] : []);
    case '/api/v1/supplier/settlement/storage-fees':
      return send({ charges: [] });
    case '/api/v1/supplier/settlement/request': {
      let body = '';
      for await (const chunk of req) body += chunk;
      const key = req.headers['idempotency-key'];
      payoutWrites.push({ payload: JSON.parse(body), key });
      if (payoutWrites.length === 1) return send({ error: 'پاسخ برداشت دریافت نشد' }, 503);
      if (key !== payoutWrites[0].key) return send({ error: 'موجودی کافی نیست.' }, 400);
      return send({ success: true, id: payout.id, payout_request_id: payout.id });
    }
    default:
      return send({ error: 'Unexpected fixture request' }, 404);
  }
});

before(async () => {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'supplier-store', setup(builder) {
      builder.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'fixture' }));
      builder.onLoad({ filter: /^store$/, namespace: 'fixture' }, () => ({
        contents: `
          const format = value => String(value);
          export const useStore = () => ({
            supplierSession: { supplierId: 'supplier-1' }, formatPrice: format, toPersianDigits: format,
          });
        `,
      }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { ToastProvider } from './src/context/ToastContext';
      import { SupplierProfileTab } from './src/components/supplier/SupplierProfileTab';
      import { SupplierSettlementTab } from './src/components/supplier/SupplierSettlementTab';
      const Page = location.pathname === '/profile' ? SupplierProfileTab : SupplierSettlementTab;
      createRoot(document.getElementById('root')).render(<ToastProvider><Page /></ToastProvider>);
    ` },
  });
  script = bundle.outputFiles[0].text;
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'], ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}) });
});

after(async () => {
  await browser?.close();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
});

test('supplier without a warehouse must provide a city before saving the profile', { timeout: 15000 }, async () => {
  const page = await browser.newPage();
  const city = '#supplier-profile-city';
  try {
    await page.goto(`${baseUrl}/profile`);
    await page.waitForSelector(city);
    await page.type('#supplier-profile-description', 'New description');
    await page.click('form button[type=submit]');
    assert.equal(await page.$eval(city, input => (input as HTMLInputElement).validity.valueMissing), true);
    assert.deepEqual(profileWrites, []);

    await page.type(city, 'تهران');
    const name = 'form input[autocomplete="name"]';
    const email = 'form input[type="email"]';
    assert.equal(await page.$eval(name, el => (el as HTMLInputElement).validity.valueMissing), true);
    await page.type(name, 'مالک نمونه');
    await page.type(email, 'owner');
    await page.click('form button[type=submit]');
    assert.equal(await page.$eval(email, el => (el as HTMLInputElement).validity.typeMismatch), true);
    assert.deepEqual(profileWrites, []);
    await page.type(email, '@example.test');
    const savedCity = page.waitForResponse(response => response.url().endsWith('/supplier/profile') && response.request().method() === 'PUT');
    await page.click('form button[type=submit]');
    assert.equal((await savedCity).status(), 200);
    assert.deepEqual(profileWrites.at(-1), { description: 'New description', warehouse_city: 'تهران', contact_person: 'مالک نمونه', email: 'owner@example.test' });
    await page.waitForSelector('form button[type=submit]:enabled');
    await page.$eval(city, input => (input as HTMLInputElement).select());
    await page.keyboard.press('Backspace');
    await page.click('form button[type=submit]');
    assert.equal(await page.$eval(city, input => (input as HTMLInputElement).validity.valueMissing), true);
    assert.equal(profileWrites.length, 1);
  } finally {
    await page.close();
  }
});

test('an ambiguous withdrawal stays visible and refreshes history before an identical replay', { timeout: 15000 }, async () => {
  const page = await browser.newPage();
  const form = '#supplier-settlement-withdrawal';
  const submit = `${form} button[type=submit]:enabled`;
  try {
    await page.goto(`${baseUrl}/settlement`);
    await page.waitForFunction(() => document.querySelector('#supplier-settlement-history')?.parentElement?.textContent?.includes('هنوز درخواستی'));
    await page.waitForSelector(submit);
    await page.type('input[name=amount]', '۱۰۰٬۰۰۰');
    await page.click(submit);
    await page.waitForFunction(() => document.body.textContent?.includes('پاسخ برداشت دریافت نشد'), { timeout: 5000 });
    const notice = await page.$eval(form, node => node.querySelector('[role=alert]')?.textContent);
    assert.match(notice ?? '', /همان مبلغ و حساب بانکی/);
    assert.equal(await page.$eval('input[name=amount]', input => (input as HTMLInputElement).value), '۱۰۰٬۰۰۰');
    await page.waitForFunction(() => document.querySelector('#supplier-settlement-history')?.parentElement?.textContent?.includes('در انتظار بررسی'));
    await page.click(submit);
    await page.waitForFunction(() => document.querySelector('[data-toast-stack]')?.textContent?.includes('درخواست برداشتت ثبت شد'));
    assert.equal(await page.$(`${form} [role=alert]`), null);
    assert.ok(payoutWrites[0].key);
    assert.deepEqual(payoutWrites[0].payload, { amount: 100000, account_id: 'account-1' });
    assert.deepEqual(payoutWrites, [payoutWrites[0], payoutWrites[0]]);
  } finally {
    await page.close();
  }
});
