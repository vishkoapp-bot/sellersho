import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';
import { build as buildStyles } from 'vite';

test('supplier sections, navigation history and daily workflows work on mobile and desktop', { timeout: 240000 }, async t => {
  let checkpoint = 'building dashboard styles';
  t.after(() => t.diagnostic(`Dashboard browser checkpoint: ${checkpoint}`));
  const cssBuild = await buildStyles({ configFile: false, plugins: [tailwindcss()], logLevel: 'silent', build: { write: false, rollupOptions: { input: 'scripts/fixtures/panels.css' } } });
  const assets = (Array.isArray(cssBuild) ? cssBuild : [cssBuild]).flatMap(result => 'output' in result ? result.output : [])
    .filter(asset => asset.type === 'asset');
  const css = assets.find(asset => asset.fileName.endsWith('.css'));
  assert.ok(css);
  checkpoint = 'bundling dashboard';
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'supplier-session', setup(build) {
      build.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'fixture' }));
      build.onResolve({ filter: /^\.\/SupplierAuthGuard$/ }, () => ({ path: 'guard', namespace: 'fixture' }));
      build.onLoad({ filter: /^store$/, namespace: 'fixture' }, () => ({
        resolveDir: process.cwd(),
        contents: `
          import { useState } from 'react';
          export const useStoreManager = () => ({ setActiveView: () => {} });
          export const useStore = () => {
            const [supplierSession, setSupplierSession] = useState(() => ({
              supplierId: 'supplier', token: 'fixture', signedContractVersion: 1,
              permissions: new URLSearchParams(location.search).has('finance-only') ? ['finance.manage'] : ['supplier.manage'],
            }));
            const [contracts, updateContracts] = useState(() => new URLSearchParams(location.search).has('contract-check')
              ? { supplierContractVersion: 2, supplierContractText: location.search.includes('contract-check=invalid') ? 'test' : 'متن قرارداد قبلی روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود.' } : undefined);
            return { supplierSession, setSupplierSession, platformSettings: { contracts }, updateContracts, formatPrice: String, toPersianDigits: String };
          };
        `,
      }));
      build.onLoad({ filter: /^guard$/, namespace: 'fixture' }, () => ({
        contents: 'export const SupplierAuthGuard=({children})=>children;',
      }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { AuthProvider } from './src/context/AuthContext';
      import { ToastProvider } from './src/context/ToastContext';
      import { SupplierDashboardView } from './src/components/supplier/SupplierDashboardView';
      createRoot(document.getElementById('root')).render(<AuthProvider><ToastProvider><SupplierDashboardView onBackToCustomerSite={()=>{}} /></ToastProvider></AuthProvider>);
    ` },
  });
  const statuses = ['pending', 'processing', 'cancelled', 'delivered_confirmed'];
  const north = { id: 'north', name: 'انبار شمال' };
  const west = { id: 'west', name: 'انبار غرب' };
  const orders = statuses.map((status, index) => ({ id: String(index), orderNumber: String(index), status, items: [], originWarehouses: index === 0 ? [north] : index === 1 ? [west] : [], dispatchDueAt: index === 0 ? '2025-01-01T00:00:00Z' : undefined }));
  const workFilters: string[] = [];
  const orderSearches: string[] = [];
  const warehousePages: string[] = [];
  let showProfileWarehouses = false;
  let showOrderWarehouses = false;
  let defaultWarehouse = 'north';
  let failNextInventoryRead = false;
  let stockRevised = false;
  let stockShareRequests = 0;
  const lotReads: string[] = [];
  const payoutAttempts: { key: string | string[] | undefined; body: { amount: number; account_id: string } }[] = [];
  const accounts: { id: string; account_holder: string; bank_name: string; card_last4: string; shaba_last4: string }[] = [];
  const warehouseWrites: Record<string,string>[] = [];
  const accountWrites: unknown[] = [];
  let available = 100000;
  let statementChangesDuringExport = false;
  let failNextProfileRead = false;
  let failNextDemandRead = true;
  let campaignHistory = false;
  const campaignMethods: string[] = [];
  let directStatus = 'requested';
  let shipmentStatus = 'draft';
  let deleteRequests = 0;
  let approvedPhotoRemoval = false;
  const contractVersions: number[] = [];
  let revisionWithdrawn = false;
  const shipmentUpdates: unknown[] = [];
  const cartonReads: string[] = [];
  const cartonSupportReads: Record<string, string>[] = [];
  let supportWrites = 0;
  const server = createServer(async (request, response) => {
    const { pathname: path, searchParams } = new URL(request.url ?? '/', 'http://fixture');
    response.setHeader('Content-Type', 'application/json');
    const font = path.endsWith('.woff2') ? assets.find(asset => `/${asset.fileName}` === path) : undefined;
    if (font) { response.setHeader('Content-Type', 'font/woff2'); response.end(font.source); }
    else if (path === '/favicon.ico') { response.writeHead(204); response.end(); }
    else if (path === '/supplier-test.css') { response.setHeader('Content-Type', 'text/css'); response.end(css.source); }
    else if (path === '/api/v1/platform/contracts') response.end(JSON.stringify(revisionWithdrawn
      ? { supplierContractVersion: 3, supplierContractAvailable: false, supplierContractText: '' }
      : { supplierContractVersion: 3, supplierContractAvailable: true, supplierContractText: 'متن قرارداد به‌روزشده روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود.' }));
    else if (path === '/api/v1/supplier/contract/accept' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const { version } = JSON.parse(body);
      contractVersions.push(version);
      if (version !== 3) {
        response.statusCode = 409;
        response.end('{"code":"contract_version_changed"}');
      } else {
        response.end('{"signedContractVersion":3,"platformContractVersion":3,"success":true}');
      }
    }
    else if (path === '/api/v1/supplier/work-queue') response.end(JSON.stringify({ ready: 2, overdue: 1, openCartons: shipmentStatus === 'draft' ? 1 : 0, discrepancies: 0 }));
    else if (path === '/api/v1/supplier/orders') {
      const work = searchParams.get('work') || '';
      const q = searchParams.get('q') || '';
      const warehouse = searchParams.get('warehouseId') || '';
      workFilters.push(work);
      if (q) orderSearches.push(q);
      const found = q === 'OLD-42' ? [{ id: 'old', orderNumber: 'OLD-42', status: 'awaiting_payment', items: [], originWarehouses: [] }] : [];
      const candidates = q ? found : work === 'overdue' ? orders.slice(0, 1) : work === 'ready' ? orders.slice(0, 2) : work === 'delivered' ? orders.slice(3) : orders;
      const visibleOrders = warehouse ? candidates.filter(order => warehouse === 'unassigned'
        ? !order.originWarehouses.length : order.originWarehouses.some(origin => origin.id === warehouse)) : candidates;
      response.end(JSON.stringify({ orders: visibleOrders, hasMore: !warehouse && !q && work !== 'overdue' }));
    }
    else if (path === '/api/v1/supplier/warehouse-orders') {
      const page = searchParams.get('page') || '1';
      warehousePages.push(page);
      response.end(JSON.stringify({ page: Number(page), total: 21, orders: [{ orderId: page, orderNumber: `WH-${page}`, status: 'shipped', items: [], itemsTotal: 0 }] }));
    }
    else if (path === '/api/v1/supplier/analytics') response.end('{"orderCount":0,"totalBaseAmount":0,"totalQuantity":0,"returns":{"totalReturned":0}}');
    else if (path === '/api/v1/supplier/shipping-methods') response.end(JSON.stringify([{ method: 'direct', status: directStatus }, { method: 'warehouse', status: 'disabled' }]));
    else if (path === '/api/v1/supplier/search-insight' && searchParams.get('days') === '7' && failNextDemandRead) { failNextDemandRead = false; response.statusCode = 503; response.end('{"error":"دریافت داده‌ها انجام نشد"}'); }
    else if (path === '/api/v1/supplier/search-insight') {
      const windowDays = Number(searchParams.get('days'));
      response.end(JSON.stringify({
        windowDays,
        topDemand: windowDays === 90 ? [] : [
          { term: 'کیف دستی', searches: 15, zeroResultSearches: 1, matchedProducts: [{ productId: 'a', title: 'کیف دستی مدل کتان' }] },
          { term: 'کفش سفید', searches: 6, zeroResultSearches: 0, matchedProducts: [] },
        ],
        unmetInScope: windowDays === 90 ? [] : [{ term: 'کیف چرمی', searches: 12, zeroResultSearches: 12, scopeMatches: [{ type: 'category', name: 'کیف' }] }],
        ownProductTrend: windowDays === 90 ? [] : [{ productId: 'a', title: 'کیف دستی مدل کتان', units: 4, prevUnits: 2, deltaPct: 100 }],
      }));
    }
    else if (path.startsWith('/api/v1/supplier/campaigns')) {
      campaignMethods.push(`${request.method} ${path}`);
      response.end(JSON.stringify(campaignHistory ? [
        { id: 'ad-a', campaign_name: 'کیف تابستانی', status: 'active', budget: 125000, cpc_bid: 500, spent_budget: 4000, impressions: 300, clicks: 8 },
        { id: 'ad-b', campaign_name: 'کفش زمستانی', status: 'paused', budget: 50000, cpc_bid: 500, spent_budget: 0, impressions: 0, clicks: 0 },
      ] : []));
    }
    else if (path === '/api/v1/supplier/profile' && failNextProfileRead) { failNextProfileRead = false; response.statusCode = 503; response.end('{"error":"خطای دریافت پروفایل"}'); }
    else if (path === '/api/v1/supplier/profile') response.end('{"name":"تأمین‌کننده نمونه","warehouse_city":"تهران"}');
    else if (path === '/api/v1/geo/provinces') response.end(JSON.stringify({ available: true, provinces: [{ code: 1, name: 'گیلان' }] }));
    else if (path === '/api/v1/geo/cities') response.end(JSON.stringify({ available: true, cities: [{ code: 2, name: 'رشت' }] }));
    else if (path === '/api/v1/supplier/warehouses/north' && request.method === 'PUT') {
      let body = '';
      for await (const chunk of request) body += chunk;
      warehouseWrites.push(JSON.parse(body));
      response.end(JSON.stringify({ id: 'north', tapinConnected: true, tapinShopId: 'test-shop' }));
    }
    else if (path === '/api/v1/supplier/warehouses') response.end(JSON.stringify(showProfileWarehouses || showOrderWarehouses ? [
      { id: 'north', name: 'انبار شمال', cityName: 'رشت', provinceName: 'گیلان', isActive: true,
        ...(warehouseWrites.length ? { address: 'رشت، خیابان نمونه', postalCode: '1234567890', phone: '01312345678', tapinShopId: 'test-shop', tapinConnected: true } : {}),
        isDefault: defaultWarehouse === 'north' },
      { id: 'west', name: 'انبار غرب', cityName: 'کرج', provinceName: 'البرز', isActive: true, isDefault: defaultWarehouse === 'west' },
      ...(showOrderWarehouses ? [{ id: 'south', name: 'انبار جنوب', cityName: 'بندرعباس', provinceName: 'هرمزگان', isActive: true, isDefault: false }] : []),
    ] : []));
    else if (path === '/api/v1/supplier/warehouses/west/default' && request.method === 'PUT') {
      defaultWarehouse = 'west';
      response.writeHead(204).end();
    }
    else if (/^\/api\/v1\/supplier\/products\/[ab]\/stock$/.test(path) && request.method === 'PUT') {
      stockRevised = true;
      failNextInventoryRead = true;
      response.end('{"success":true,"delta":1}');
    }
    else if (path === '/api/v1/supplier/inventory' && failNextInventoryRead) {
      failNextInventoryRead = false;
      response.writeHead(503).end('{"error":"به‌روزرسانی موجودی انبار انجام نشد"}');
    }
    else if (path === '/api/v1/supplier/inventory') {
      response.end(JSON.stringify({
        inventory: [
          { productId: 'a', productTitle: 'کیف دستی', locationType: 'bin', locationKey: 'bin:fixture-secret-key', warehouseId: 'central', warehouseName: 'مرکز قم', binCode: 'Q-1', variantId: 'blue', variantName: 'آبی', variantSpnc: 'BAG-BLUE', allocation: 'sku', balanceId: 'lot-a', ownerType: 'supplier', status: 'sellable', quantity: 3, reconciled: true },
          { productId: 'a', productTitle: 'کیف دستی', locationType: 'supplier', locationKey: 'supplier-warehouse:north', supplierWarehouseId: 'north', warehouseName: 'انبار شمال', allocation: 'unallocated', ownerType: 'supplier', status: 'sellable', quantity: stockRevised ? 3 : 2, reconciled: true },
        ],
        stockShare: { centralUnits: 3, supplierUnits: stockRevised ? 3 : 2, centralStockShare: stockRevised ? 0.5 : 0.6, unassignedUnits: 1 },
      }));
    }
    else if (path === '/api/v1/supplier/stock-share') { stockShareRequests++; response.writeHead(501).end('{}'); }
    else if (path === '/api/v1/units') {
      lotReads.push(searchParams.get('balance_id') ?? '');
      response.end(JSON.stringify({ units: [{ code: 'BAG-BLUE-X0001', status: 'in_stock', print_count: 0 }], next_cursor: null }));
    }
    else if (path === '/api/v1/supplier/products') response.end(JSON.stringify([
      { id: 'a', title: 'کیف دستی', brand: 'آبی', stock: 5, supplierBaseCost: 50, reviewsCount: 1, rating: 5 },
      { id: 'b', title: 'کفش سفید', stock: 2, supplierBaseCost: 80 },
    ]));
    else if (path === '/api/v1/supplier/products/a/details') response.end(JSON.stringify({
      title: 'کیف دستی', brand: 'آبی', specs: {}, categorySlug: 'bag', nicheIds: [], description: '', warranty: '', fulfillmentMethod: 'warehouse', preparationDays: 1,
    }));
    else if (path === '/api/v1/products/a/reviews') response.end('{"items":[{"id":"review1","displayName":"خریدار نمونه","rating":5,"body":"نظر نمونه درباره کالا","createdAt":"2026-11-24T00:00:00Z"}],"rating":5,"reviewsCount":1,"total":1}');
    else if (/^\/api\/v1\/supplier\/products\/[ab]\/images$/.test(path)) response.end(JSON.stringify(approvedPhotoRemoval ? [{ id: 'image2', imageUrl: '/static/uploads/products/p.webp' }] : [{ id: 'image1', imageUrl: '/static/uploads/products/p.webp' }, { id: 'image2', imageUrl: '/static/uploads/products/p.webp' }]));
    else if (/^\/api\/v1\/supplier\/products\/[ab]\/images\/image1$/.test(path) && request.method === 'DELETE') { deleteRequests++; response.statusCode = 202; response.end('{"pendingReview":true,"amendmentId":"edit-photo"}'); }
    else if (path === '/api/v1/supplier/shipments' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      shipmentUpdates.push(JSON.parse(body));
      shipmentStatus = 'cancelled';
      response.end('{"success":true}');
    } else if (path === '/api/v1/supplier/shipments') response.end(JSON.stringify([
      { id: 'a', shipment_code: 'DRAFT', status: shipmentStatus },
      { id: 'b', shipment_code: 'RECEIVED', status: 'received' },
    ]));
    else if (path === '/api/v1/supplier/cartons/a' && request.method === 'GET') {
      cartonReads.push(path);
      response.end(JSON.stringify({
        id: 'a', shipment_code: 'DRAFT', status: shipmentStatus, warehouse_name: 'انبار نمونه', received_at: null,
        lines: [{
          id: 'carton-line-a', variant_id: 'bag-blue', variant_name: 'آبی سرمه‌ای', product_title: 'کیف دستی',
          spnc: 'BAG-BLUE', source_kind: 'transfer', expected_qty: 3, received_qty: 0, putaway_qty: 0,
          cancelled_qty: 0, qc_status: 'pending', qc_passed_qty: null, qc_failed_qty: null, qc_shortage: null,
          units: [{ code: 'BAG-BLUE-X0008', print_count: 0 }],
        }],
      }));
    }
    else if (path === '/api/v1/supplier/tickets/context') {
      cartonSupportReads.push(Object.fromEntries(searchParams));
      response.end(JSON.stringify({ category: 'shipment', referenceType: 'carton', referenceId: 'a', referenceLabel: 'DRAFT' }));
    }
    else if (path === '/api/v1/supplier/tickets' && request.method === 'POST') {
      supportWrites++;
      response.end('{"id":"ticket1"}');
    }
    else if (path === '/api/v1/supplier/tickets') response.end('{"tickets":[],"nextCursor":"","hasMore":false}');
    else if (path === '/api/v1/supplier/settlement/balance') response.end(JSON.stringify({ available }));
    else if (path === '/api/v1/supplier/settlement/accounts' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const account = JSON.parse(body);
      accountWrites.push(account);
      const saved = { id: `account-${accounts.length + 1}`, account_holder: account.account_holder, bank_name: 'بانک نمونه', card_last4: account.card_number.slice(-4), shaba_last4: account.shaba.slice(-4) };
      accounts.unshift(saved);
      response.writeHead(201);
      response.end(JSON.stringify(saved));
    }
    else if (path === '/api/v1/supplier/settlement/accounts') response.end(JSON.stringify(accounts));
    else if (path === '/api/v1/supplier/settlement/request') {
      let body = '';
      for await (const chunk of request) body += chunk;
      payoutAttempts.push({ key: request.headers['idempotency-key'], body: JSON.parse(body) });
      if (payoutAttempts.length === 1) {
        available = 0;
        response.statusCode = 503;
        response.end('{"error":"پاسخ برداشت دریافت نشد"}');
      } else response.end('{"success":true,"id":"pay-original","payout_request_id":"pay-original"}');
    }
    else if (path === '/api/v1/supplier/settlement/statement') {
      const changed = statementChangesDuringExport && searchParams.get('limit') === '200';
      response.end(JSON.stringify({ month: searchParams.get('month'), balance: { available }, credits: 0, debits: changed ? 0 : 7000, totalEntries: changed ? 0 : 1, entries: changed ? [] : [{ id: 'fee1', date: '2026-11-25T10:00:00Z', amount: -7000, kind: 'storage', reference: '2026-11-25' }] }));
    }
    else if (path.startsWith('/api/')) response.end('[]');
    else {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><html lang="fa" dir="rtl"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/supplier-test.css"><div id="root"></div><script>' + bundle.outputFiles[0].text + '</script>');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    checkpoint = 'launching Chrome';
    const browser = await puppeteer.launch({ headless: true, pipe: true, protocolTimeout: 30000, args: ['--no-sandbox', `--explicitly-allowed-ports=${address.port}`], ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}) });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(15000);
      const pageErrors: string[] = [];
      page.on('pageerror', cause => pageErrors.push(String(cause)));
      await page.setViewport({ width: 360, height: 800, isMobile: true, hasTouch: true });
      const base = `http://127.0.0.1:${address.port}/supplier`;
      const menuButton = 'header button[aria-label="باز کردن منوی پنل"]';
      const mobileMenu = 'dialog[open]:has(#supplier-menu-title)';
      const openSection = async (id: string, mobile = true) => {
        if (mobile) {
          await page.click(menuButton);
          await page.waitForSelector(mobileMenu, { visible: true });
        }
        const selector = `${mobile ? mobileMenu : 'aside'} a[data-section="${id}"]`;
        const item = await page.waitForSelector(selector);
        assert.ok(item);
        const openGroup = await item.evaluateHandle(link => {
          const group = link.closest('details');
          return group && !group.open ? group.querySelector('summary') : null;
        });
        const summary = openGroup.asElement();
        if (summary) await (await summary.toElement('summary')).click();
        await item.click();
        if (mobile) await page.waitForSelector(mobileMenu, { hidden: true });
      };
      checkpoint = 'no invalid renewal or lockout for existing accounts';
      await page.goto(`${base}?contract-check=invalid`);
      await page.waitForSelector('main');
      assert.equal(await page.$('dialog[open][aria-labelledby="supplier-contract-title"]'), null);
      assert.deepEqual(contractVersions, []);
      checkpoint = 'accepting the current contract';
      await page.goto(`${base}?contract-check=stale`);
      const contractCheckbox = await page.waitForSelector('label input[type="checkbox"]', { visible: true });
      assert.ok(contractCheckbox);
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('button')].some(button => button.textContent?.trim() === 'قبول دارم، ادامه بده' && button.disabled)));
      const submitContract = async () => {
        const button = await page.waitForFunction(() => [...document.querySelectorAll('button')].find(item => item.textContent?.trim() === 'قبول دارم، ادامه بده' && !item.disabled));
        const element = button.asElement();
        assert.ok(element);
        await (await element.toElement('button')).click();
      };
      await contractCheckbox.click();
      await submitContract();
      await page.waitForFunction(() => document.body.innerText.includes('متن قرارداد به‌روزشده') && [...document.querySelectorAll('button')].some(button => button.textContent?.trim() === 'قبول دارم، ادامه بده' && button.disabled));
      assert.deepEqual(contractVersions, [2]);
      assert.equal(await contractCheckbox.evaluate(input => (input as HTMLInputElement).checked), false);
      await contractCheckbox.click();
      await submitContract();
      await page.waitForSelector('label input[type="checkbox"]', { hidden: true });
      assert.deepEqual(contractVersions, [2, 3]);
      checkpoint = 'withdrawn replacement does not trap a signed-in supplier';
      revisionWithdrawn = true;
      await page.goto(`${base}?contract-check=withdrawn`);
      await page.waitForSelector('dialog[open] input[type="checkbox"]');
      await page.click('dialog[open] input[type="checkbox"]');
      await submitContract();
      await page.waitForSelector('dialog[open][aria-labelledby="supplier-contract-title"]', { hidden: true, timeout: 5000 });
      assert.deepEqual(contractVersions, [2, 3, 2]);
      revisionWithdrawn = false;
      await page.goto(base);
      checkpoint = 'opening the overview work queue';
      await page.waitForFunction(() => {
        const counts = [...document.querySelectorAll('main li')].map(row => row.textContent ?? '');
        return counts.some(row => row.includes('سفارش‌های باز') && row.includes('۲'))
          && counts.some(row => row.includes('محموله‌های باز') && row.includes('۱'));
      });
      await page.focus(menuButton);
      await page.keyboard.press('Enter');
      await page.waitForSelector(mobileMenu, { visible: true });
      const labels = await page.$$eval(`${mobileMenu} summary`, groups => groups.map(group => group.textContent?.trim()));
      assert.ok(labels.includes('کالاها و انبار') && labels.includes('سفارش و مرجوعی'));
      assert.equal(await page.$eval(`${mobileMenu} a[data-section="shipping-methods"]`, link => link.closest('details') === null && link.offsetWidth > 0), true);
      assert.ok(await page.$('.supply-dock a[href*="settlement"]'));
      assert.ok(await page.$('.supply-dock button[aria-haspopup="dialog"]'));
      assert.ok(await page.$(`${mobileMenu} a[aria-current="page"][data-section="overview"]`));
      await page.keyboard.press('Escape');
      await page.waitForSelector(mobileMenu, { hidden: true });
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'باز کردن منوی پنل');
      assert.equal(await page.$eval('main details summary', summary => summary.closest('details')?.open), false);
      const click = async (label: string) => {
        const target = await page.waitForFunction(text => [...document.querySelectorAll<HTMLElement>('main button, main a, main summary')].find(item => item.offsetWidth && item.innerText.includes(text)), {}, label);
        const element = target.asElement();
        assert.ok(element);
        const tag = await element.evaluate(target => (target as Element).localName as 'a' | 'button' | 'summary');
        await (await element.toElement(tag)).click();
      };
      await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('در انتظار تأیید روش ارسال'), { timeout: 3000 });
      assert.ok(!(await page.$eval('main', main => main.textContent))?.includes('راه‌اندازی حساب کامل است'));
      await page.tap('header button[aria-label^="اعلان‌ها"]');
      await page.waitForSelector('dialog[open] #supplier-notifications-title', { visible: true });
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog[open]', { hidden: true });
      checkpoint = 'opening order filters and testing history';
      showOrderWarehouses = true;
      await click('سفارش‌های دیرکرده');
      await page.waitForSelector('time[datetime="2025-01-01T00:00:00Z"]');
      assert.equal(new URL(page.url()).searchParams.get('view'), 'overdue');
      assert.equal(workFilters.at(-1), 'overdue');
      await page.goBack();
      await page.waitForSelector('section[aria-label="کارهای امروز"]');
      await click('سفارش‌های باز');
      await page.waitForFunction(() => document.querySelector('main [aria-label="وضعیت سفارش"] button[aria-pressed="true"]')?.textContent?.includes('همهٔ سفارش‌های باز'));
      assert.equal(new URL(page.url()).searchParams.get('section'), 'orders');
      assert.equal(new URL(page.url()).searchParams.get('view'), 'ready');
      await page.reload();
      await page.waitForFunction(() => document.querySelector('main [aria-label="وضعیت سفارش"] button[aria-pressed="true"]')?.textContent?.includes('همهٔ سفارش‌های باز'));
      await page.goBack();
      await page.waitForSelector('aside a[data-section="overview"][aria-current="page"]');
      await page.goForward();
      await page.waitForSelector('aside a[data-section="orders"][aria-current="page"]');
      await page.waitForFunction(() => document.activeElement?.id === 'supplier-main');
      await page.waitForSelector('.order-row .supply-due strong');
      assert.ok(await page.$eval('aside a[data-section="shipping-methods"]', link => link.closest('details') === null));
      await page.click('[data-order-key="1"]');
      await click('ثبت کد رهگیری');
      await page.waitForSelector('dialog[open] #supplier-shipping-tracking', { visible: true });
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog[open]', { hidden: true });
      await click('بازگشت به سفارش‌ها');
      await page.waitForSelector('#supplier-orders-search');
      await page.type('input[aria-label="جستجوی سفارش‌ها"]', 'no matching order');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('سفارشی با این جستجو پیدا نشد'));
      assert.equal(orderSearches.at(-1), 'no matching order');
      await click('پاک کردن فیلترها');
      assert.equal(await page.$eval('input[aria-label="جستجوی سفارش‌ها"]', input => (input as HTMLInputElement).value), '');
      await page.type('input[aria-label="جستجوی سفارش‌ها"]', 'OLD-42');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('OLD-42'));
      assert.ok((await page.$eval('main', element => element.innerText)).includes('پرداخت تکمیل نشده'));
      assert.ok(!(await page.$eval('main', element => element.innerText)).includes('تأیید موجودی'));
      await click('ارسال از انبار مرکزی');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('WH-1'));
      await click('صفحه بعد');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('WH-2'));
      assert.deepEqual(warehousePages, ['1', '2']);
      await click('ارسال توسط من');
      await page.focus('input[aria-label="جستجوی سفارش‌ها"]');
      await page.keyboard.press('End');
      for (const _ of 'OLD-42') await page.keyboard.press('Backspace');
      checkpoint = 'filtering direct orders by recorded warehouse';
      const orderOrigin = '#supplier-orders-origin';
      await page.waitForSelector(`${orderOrigin} option[value="west"]`, { timeout: 5000 });
      assert.deepEqual(await page.$$eval(`${orderOrigin} option`, options => options.map(option => (option as HTMLOptionElement).value)), ['', 'north', 'west', 'south', 'unassigned']);
      await page.select(orderOrigin, 'west');
      await page.waitForFunction(() => {
        const cards = [...document.querySelectorAll('main article')];
        return cards.length === 1 && cards[0].querySelector('h3 bdi')?.textContent === '1'
          && cards[0].textContent?.includes('انبار غرب');
      });
      assert.equal(await page.$eval(orderOrigin, control => (control as HTMLSelectElement).value), 'west');
      await page.click('.order-row .parcel-source');
      await page.waitForSelector('.order-detail article');
      assert.equal(await page.$('.order-row'), null);
      await page.goBack();
      await page.waitForSelector(orderOrigin);
      assert.equal(await page.$eval(orderOrigin, el => (el as HTMLSelectElement).value), 'west');
      await page.select(orderOrigin, 'south');
      await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('سفارشی برای مبدأ انتخاب‌شده'));
      await click('پاک کردن فیلترها');
      await page.waitForFunction(() => document.querySelectorAll('main article').length === 4);
      showOrderWarehouses = false;
      checkpoint = 'opening the carton workflow from the work queue';
      directStatus = 'enabled';
      await openSection('overview');
      await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('راه‌اندازی حساب کامل است'));
      assert.ok(!(await page.$eval('main', main => main.textContent))?.includes('اولین بار را به انبار بفرست'));
      await click('محموله‌های باز');
      await page.waitForFunction(() => document.querySelector('main [aria-current="step"]')?.textContent?.includes('ارسال و برچسب‌ها'));
      assert.equal(new URL(page.url()).searchParams.get('view'), 'open');
      await page.locator('nav[aria-label="مراحل ارسال به انبار"] button::-p-text(آماده‌سازی محموله)').click();
      await page.waitForFunction(() => new URLSearchParams(location.search).get('view') === 'prepare');
      await page.goBack();
      await page.waitForFunction(() => document.querySelector('main [aria-current="step"]')?.textContent?.includes('ارسال و برچسب‌ها'));
      checkpoint = 'opening a carton receipt and scoped unit labels';
      await page.waitForFunction(() => [...document.querySelectorAll('main article bdi')].map(element => element.textContent).join(',') === 'DRAFT');
      await click('محتویات و رسید');
      const detail = 'section[aria-label="جزئیات کارتن"]';
      await page.waitForSelector(`${detail} h4`, { visible: true });
      assert.deepEqual(cartonReads, ['/api/v1/supplier/cartons/a']);
      assert.deepEqual(await page.$$eval(`${detail} dd`, cells => cells.map(cell => cell.textContent)), ['۳', '۰', '۰']);
      assert.ok(await page.$eval(detail, section => section.textContent?.includes('SPNC BAG-BLUE')));
      await click('دیدن برچسب‌های واحد آبی سرمه‌ای');
      const unit = await page.waitForSelector(`${detail} input[aria-label="انتخاب BAG-BLUE-X0008"]`, { visible: true });
      assert.ok(unit);
      assert.equal(await page.$$eval(`${detail} input[type="checkbox"]`, units => units.length), 1);
      await click('بستن برچسب‌های واحد');
      await page.waitForSelector(`${detail} input[type="checkbox"]`, { hidden: true });
      await click('بستن جزئیات');
      await page.waitForSelector(detail, { hidden: true });
      checkpoint = 'opening the carton support dialog';
      await click('گزینه‌های بیشتر');
      await click('پشتیبانی ارسال');
      await page.waitForFunction(() => document.querySelector('dialog[open]')?.textContent?.includes('DRAFT'));
      assert.deepEqual(cartonSupportReads, [{ kind: 'shipment', referenceType: 'carton', referenceId: 'a' }]);
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog[open]', { hidden: true });
      assert.equal(supportWrites, 0);
      checkpoint = 'cancelling the carton and checking shipment filters';
      await page.type('input[aria-label="جستجوی کد محموله"]', 'draft');
      await page.waitForFunction(() => [...document.querySelectorAll('main article bdi')].map(element => element.textContent).join(',') === 'DRAFT');
      await click('لغو محموله');
      await page.waitForSelector('dialog[open]', { visible: true });
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog[open]', { hidden: true });
      assert.deepEqual(shipmentUpdates, []);
      await click('لغو محموله');
      await page.waitForSelector('dialog[open]', { visible: true });
      await click('تأیید لغو محموله');
      await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('محموله‌ای با این کد یا وضعیت پیدا نشد.'));
      assert.deepEqual(shipmentUpdates, [{ shipment_id: 'a', action: 'cancel' }]);
      await click('ارسال و برچسب‌ها');
      await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('main article')]
        .some(article => article.offsetWidth > 0 && article.querySelector('h4 bdi')?.textContent === 'DRAFT' && article.textContent?.includes('لغو شده')));
      checkpoint = 'testing product filters, images and reviews';
      await page.waitForFunction(() => document.querySelector('[data-toast-stack]')?.textContent?.includes('محموله لغو شد'));
      await openSection('products');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('کفش سفید'));
      await page.type('input[placeholder="نام یا برند کالا"]', 'كيف');
      await page.waitForFunction(() => { const content = document.querySelector('main')?.innerText ?? ''; return content.includes('کیف دستی') && !content.includes('کفش سفید'); });
      assert.equal(await page.$$eval('.supply-product button', list => list.filter(b => b.textContent?.includes('ویرایش')).length), 1);
      assert.doesNotMatch(await page.$eval('.supply-product', node => node.textContent || ''), /ویرایش قیمت|ویرایش موجودی|گالری تصاویر|مدل‌های کالا/);
      await click('ویرایش کالا');
      await page.waitForSelector('.supply-proposal input[id$="-title"]');
      assert.equal(await page.$eval('.supply-proposal input[id$="-title"]', el => (el as HTMLInputElement).value), 'کیف دستی');
      await page.click('button[aria-label="بازگشت به کالاها"]');
      assert.equal(deleteRequests, 0);
      await click('عملیات و جزئیات');
      await click('مشاهده نظرات');
      await page.waitForSelector('dialog[open] #supplier-reviews-title', { visible: true });
      await page.waitForFunction(() => document.querySelector('dialog[open]')?.textContent?.includes('نظر نمونه درباره کالا'));
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog[open]', { hidden: true });
      checkpoint = 'testing demand insight and opening a proposal';
      await openSection('demand-insight');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('کفش سفید'));
      await page.type('main input[type="search"]', 'كيف');
      await page.waitForFunction(() => {
        const content = document.querySelector('main')?.innerText ?? '';
        return content.includes('کیف دستی مدل کتان') && !content.includes('کفش سفید');
      });
      await page.type('main input[type="search"]', ' ناموجود');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('نتیجه‌ای با این فیلتر پیدا نشد'));
      await click('پاک‌کردن فیلتر');
      assert.equal(await page.evaluate(() => document.activeElement?.matches('main input[type="search"]')), true);
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('کفش سفید'));
      await click('روند فروش');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('دورهٔ قبل'));
      await click('۹۰ روز اخیر');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('در این بازه داده‌ای برای نمایش وجود ندارد'));
      await click('۷ روز اخیر');
      await page.waitForSelector('main [role="alert"]');
      assert.ok((await page.$eval('main [aria-label="بازهٔ زمانی تقاضا"] button[aria-pressed="true"]', button => button.textContent))?.includes('۷ روز اخیر'));
      await click('تلاش دوباره');
      await click('فرصت‌های تأمین');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('کیف چرمی'));
      await click('پیشنهاد کالای جدید');
      await page.waitForSelector('section[aria-label="فرم پیشنهاد کالای جدید"]', { visible: true });
      assert.equal(new URL(page.url()).searchParams.get('view'), 'propose');
      checkpoint = 'testing empty advertising history and its support link';
      await openSection('ads');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('سابقهٔ تبلیغاتی ثبت نشده است'));
      await click('رفتن به پشتیبانی');
      await page.waitForFunction(() => document.querySelector('main .merchant-compose summary')?.textContent?.includes('پیام تازه به پشتیبانی'));
      assert.equal(new URL(page.url()).searchParams.get('section'), 'support');
      campaignHistory = true;
      await openSection('ads');
      await page.waitForFunction(() => [...document.querySelectorAll('main article')].filter(article => article.querySelector('dl')).length === 2);
      await page.type('main input[type="search"]', 'كيف');
      await page.waitForFunction(() => {
        const content = document.querySelector('main')?.innerText ?? '';
        return content.includes('کیف تابستانی') && content.includes('وضعیت ثبت‌شده') && !content.includes('کفش زمستانی');
      });
      await page.type('main input[type="search"]', ' ناموجود');
      await click('پاک‌کردن جستجو');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('کفش زمستانی'));
      assert.deepEqual(campaignMethods, ['GET /api/v1/supplier/campaigns', 'GET /api/v1/supplier/campaigns']);
      checkpoint = 'validating a withdrawal and the account statement';
      await openSection('settlement');
      await click('افزودن حساب بانکی');
      await click('ذخیره حساب بانکی');
      await page.waitForSelector('input[name="holder"][aria-invalid="true"]');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'holder');
      await page.type('input[name="holder"]', 'Test holder');
      await click('ذخیره حساب بانکی');
      await page.waitForSelector('input[name="card"][aria-invalid="true"]');
      await page.type('input[name="card"]', '۶۰۳۷ ۹۹۱۲ ۳۴۵۶ ۷۸۹۳');
      await click('ذخیره حساب بانکی');
      await page.waitForSelector('input[name="shaba"][aria-invalid="true"]');
      await page.type('input[name="shaba"]', 'IR820540102680020817909002');
      await click('ذخیره حساب بانکی');
      await page.waitForSelector('input[name="settlement-account"][value="account-1"]');
      await click('افزودن حساب بانکی');
      await page.type('input[name="holder"]', 'Second holder');
      await page.type('input[name="card"]', '6221060000000004');
      await page.type('input[name="shaba"]', 'IR050170000000123456789012');
      await click('ذخیره حساب بانکی');
      await page.waitForSelector('input[name="settlement-account"][value="account-2"]');
      assert.equal(accountWrites.length, 2);
      assert.deepEqual(accountWrites[0], { account_holder: 'Test holder', card_number: '6037991234567893', shaba: 'IR820540102680020817909002' });
      assert.equal(await page.evaluate(() => document.body.innerText.includes('6037991234567893')), false);
      const cardAppearance = await page.$eval('input[name="settlement-account"] + span', card => ({
        rounded: parseFloat(getComputedStyle(card).borderRadius) > 0,
        gradient: getComputedStyle(card).backgroundImage.includes('linear-gradient'),
        withinViewport: card.getBoundingClientRect().width < document.documentElement.clientWidth,
      }));
      assert.deepEqual(cardAppearance, { rounded: true, gradient: true, withinViewport: true });
      await page.click('label:has(input[name="settlement-account"][value="account-1"])');
      await page.click('#account-statement > summary');
      await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('هزینهٔ انبارداری'));
      assert.ok((await page.$eval('#account-statement[open]', detail => detail.textContent))?.includes('2026-11-25'));
      statementChangesDuringExport = true;
      await click('دریافت CSV دوره');
      await page.waitForFunction(() => document.querySelector('#account-statement [role="alert"]')?.textContent?.includes('گردش حساب هنگام دریافت تغییر کرد'));
      await click('تلاش دوباره');
      await page.waitForFunction(() => !document.querySelector('#account-statement [role="alert"]'));
      await page.type('input[name="amount"]', '-۱٬۰۰۰');
      await click('ثبت درخواست برداشت');
      await page.waitForSelector('input[name="amount"][aria-invalid="true"]');
      assert.equal(payoutAttempts.length, 0);
      await page.$eval('input[name="amount"]', element => (element as HTMLInputElement).select());
      await page.type('input[name="amount"]', '۱۰۰٬۰۰۰');
      await click('ثبت درخواست برداشت');
      await page.waitForFunction(() => document.body.innerText.includes('پاسخ برداشت دریافت نشد'));
      await page.reload();
      await page.waitForSelector('input[name="settlement-account"][value="account-1"]');
      assert.equal(await page.$('input[name="holder"]'), null);
      await click('ثبت درخواست برداشت');
      await page.waitForFunction(() => document.querySelector('#supplier-settlement-account-error')?.textContent?.includes('حساب‌های بانکی'));
      assert.equal(payoutAttempts.length, 1);
      await page.click('label:has(input[name="settlement-account"][value="account-1"])');
      await page.type('input[name="amount"]', '١٠٠٬٠٠٠');
      await click('ثبت درخواست برداشت');
      await page.waitForFunction(() => document.body.innerText.includes('درخواست برداشتت ثبت شد'));
      assert.deepEqual(payoutAttempts.map(attempt => attempt.body), [{ amount: 100000, account_id: 'account-1' }, { amount: 100000, account_id: 'account-1' }]);
      assert.ok(payoutAttempts[0].key);
      assert.equal(payoutAttempts[1].key, payoutAttempts[0].key);
      checkpoint = 'retrying the supplier profile';
      failNextProfileRead = true;
      await openSection('profile');
      await page.waitForSelector('main [role="alert"]');
      assert.equal(await page.$('main input'), null);
      await click('تلاش دوباره');
      await page.waitForFunction(() => [...document.querySelectorAll<HTMLInputElement>('main input')].some(input => input.value === 'تهران'));
      await openSection('inbound');
      await click('آماده‌سازی محموله');
      await click('رفتن به انبارهای من');
      const returnToCarton = await page.waitForSelector('a[href*="section=inbound"][href*="view=prepare"]', { visible: true });
      assert.ok(returnToCarton);
      await returnToCarton.click();
      await page.waitForFunction(() => new URLSearchParams(location.search).get('view') === 'prepare');
      await page.waitForSelector('select[aria-label="انبار مبدأ"]', { visible: true });
      showProfileWarehouses = true;
      await openSection('overview');
      await openSection('profile');
      const makeDefault = 'button[aria-label="انتخاب انبار غرب به‌عنوان انبار پیش‌فرض"]';
      await page.waitForSelector(makeDefault);
      assert.equal(await page.$('main #supplier-profile-city'), null);
      await page.locator(makeDefault).click();
      await page.waitForFunction(() => [...document.querySelectorAll('main li')].some(row => row.textContent?.includes('انبار غرب') && row.textContent?.includes('پیش‌فرض') && !row.querySelector('button')));
      assert.equal(defaultWarehouse, 'west');

      checkpoint = 'warehouse credentials and required contact fields';
      await openSection('my-warehouses');
      const editNorth = 'main button[aria-label="ویرایش انبار انبار شمال"]';
      await page.locator(editNorth).click();
      const warehouseForm = 'main form:has(#supplier-warehouse-city)';
      await page.waitForSelector(warehouseForm + ' select#supplier-warehouse-city:enabled');
      assert.equal(await page.$$eval(warehouseForm + ' :required', fields => fields.length), 8);
      assert.equal(await page.$eval(warehouseForm, form => (form as HTMLFormElement).checkValidity()), false);
      const warehouseInputs = warehouseForm + ' fieldset input';
      const fields = await page.$$(warehouseInputs);
      assert.equal(fields.length, 6);
      for (const [index, value] of ['رشت، خیابان نمونه', '۱۲۳۴۵٦٧٨٩۰', '۰۱۳۱۲۳۴۵۶۷۸', 'test-shop', 'fixture-secret'].entries()) {
        await fields[index + 1].focus();
        await page.keyboard.sendCharacter(value);
      }
      assert.equal(await page.$eval(warehouseForm, form => (form as HTMLFormElement).checkValidity()), true);
      await page.locator(warehouseForm + ' button[type=submit]').click();
      await page.waitForSelector(editNorth, { visible: true });
      assert.equal(warehouseWrites.length, 1);
      assert.equal(warehouseWrites[0].phone, '01312345678');
      assert.equal(warehouseWrites[0].postalCode, '1234567890');
      assert.equal(warehouseWrites[0].tapinShopId, 'test-shop');
      assert.ok(warehouseWrites[0].tapinToken === 'fixture-secret');
      // Acknowledge the warehouse confirmation before continuing with controls behind it.
      await page.waitForSelector('[data-toast-stack] .toast-message', { hidden: true });
      await page.locator(editNorth).click();
      await page.waitForSelector(warehouseForm + ' input[type=password]:optional');
      assert.equal(await page.$eval(warehouseForm + ' input[type=password]', input => (input as HTMLInputElement).value), '');
      const shopInput = (await page.$$(warehouseInputs))[4];
      await shopInput.focus();
      await page.keyboard.sendCharacter('2');
      assert.notEqual(await shopInput.evaluate(el => (el as HTMLInputElement).value), 'test-shop');
      await page.waitForSelector(warehouseForm + ' input[type=password]:required');

      checkpoint = 'testing the inventory dialog';
      await openSection('inventory');
      await page.waitForFunction(() => [...document.querySelectorAll('main summary')].some(element => element.textContent?.includes('سهم انبار مرکزی') && element.textContent.includes('۶۰٪')), { timeout: 5000 });
      const rows = 'main .stock-data[aria-expanded]';
      assert.equal(await page.$$eval(rows, elements => elements.length), 2);
      assert.ok(await page.$$eval(rows, elements => elements.every(row =>
        row.getBoundingClientRect().height <= 96 && row.getAttribute('aria-expanded') === 'false')));
      await page.click('#inventory-b .stock-data');
      await page.waitForSelector('#stock-details-b', { visible: true });
      await page.click('#inventory-a .stock-data');
      await page.waitForSelector('#stock-details-a', { visible: true });
      await page.waitForSelector('#stock-details-b', { hidden: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const bagInventory = '#inventory-a';
      assert.match(await page.$eval(bagInventory, card => card.innerHTML), /مرکز قم/);
      assert.match(await page.$eval(bagInventory, card => card.innerHTML), /انبار شمال/);
      assert.doesNotMatch(await page.$eval(bagInventory, card => card.innerHTML), /fixture-secret-key/);
      assert.deepEqual(lotReads, []);
      await click('کدهای واحد');
      await page.waitForFunction(() => document.querySelector('#inventory-a')?.textContent?.includes('BAG-BLUE-X0001'));
      assert.deepEqual(lotReads, ['lot-a']);
      await page.waitForSelector('[data-toast-stack] .toast-message', { hidden: true });
      await page.click('#inventory-a .stock-edit');
      await page.waitForSelector('.proposal-editor fieldset');
      assert.equal(new URL(page.url()).searchParams.get('product'), 'a');
      assert.match(await page.$eval('.supply-progress [aria-current]', el => el.textContent ?? ''), /قیمت و موجودی/);
      assert.equal(stockRevised, false);
      await page.goBack();
      await page.waitForSelector('main article[id^="inventory-"]', { visible: true });
      assert.equal(stockShareRequests, 0);

      const sections = await page.$$eval('aside a[data-section]', links => links.map(link => ({ id: (link as HTMLElement).dataset.section!, label: link.textContent?.trim() })));
      assert.equal(sections.length, 17);
      for (const viewport of [{ width: 320, height: 800, isMobile: true, hasTouch: true }, { width: 1440, height: 900 }]) {
        await page.setViewport(viewport);
        for (const { id, label } of sections) {
          checkpoint = `checking ${id} at ${viewport.width}px`;
          await openSection(id, Boolean(viewport.isMobile));
          await page.waitForFunction(expected => document.querySelector('header h1')?.textContent === expected, { timeout: 4000 }, label)
            .catch(cause => { throw new Error(`Unable to open ${id} at ${viewport.width}px (${pageErrors.join(', ')})`, { cause }); });
          // Measure the rendered section after fonts and layout settle.
          // Pending requests from a section we left are unrelated to geometry.
          if (id === 'demand-insight' || id === 'ads') await page.waitForSelector('main input[type="search"]', { visible: true });
          await page.waitForFunction(() => document.fonts.status === 'loaded', { timeout: 4000 });
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} overflows at ${viewport.width}px`);
        }
      }
      checkpoint = 'checking the navigation of a finance-only account';
      await page.setViewport({ width: 360, height: 800, isMobile: true, hasTouch: true });
      await page.goto(`${base}?finance-only=1&section=orders`);
      await page.waitForFunction(() => document.querySelector('header h1')?.textContent === 'درآمد من');
      assert.ok((await page.$eval('main', element => element.innerText)).includes('این بخش در دسترس حساب تو نیست'));
      await page.click(menuButton);
      await page.waitForSelector(mobileMenu, { visible: true });
      const permitted = await page.$$eval(`${mobileMenu} a[data-section]`, links => links.map(link => (link as HTMLElement).dataset.section));
      assert.deepEqual(permitted, ['settlement', 'support']);
      assert.deepEqual(pageErrors, []);
    } finally { await browser.close(); }
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
