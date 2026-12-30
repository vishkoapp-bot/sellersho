import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import test from 'node:test';
import { build } from 'esbuild';
import puppeteer, { type Page } from 'puppeteer';

async function withSupplierTab(tab: string, handleApi: (request: IncomingMessage, response: ServerResponse) => Promise<void>, run: (page: Page) => Promise<void>) {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'supplier-session', setup(build) {
      build.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const useStore=()=>({toPersianDigits:String,formatPrice:String});' }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { ToastProvider } from './src/context/ToastContext';
      import { SupplierOrdersTab } from './src/components/supplier/SupplierOrdersTab';
      import { SupplierCustomerReturnsTab, SupplierTapinCard, SupplierShippingMethodsTab } from './src/components/supplier/SupplierNewTabs';
      createRoot(document.getElementById('root')).render(<ToastProvider><${tab} /></ToastProvider>);
    ` },
  });
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/api/')) {
      response.setHeader('Content-Type', 'application/json');
      void handleApi(request, response).catch(() => { response.statusCode = 500; response.end('{}'); });
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<html dir="rtl" lang="fa"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script>' + bundle.outputFiles[0].text + '</script>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    const browser = await puppeteer.launch({ headless: true, protocolTimeout: 25000, args: ['--no-sandbox', `--explicitly-allowed-ports=${address.port}`], ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}) });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(7000);
      await page.goto(`http://127.0.0.1:${address.port}/`);
      await run(page);
    } finally { await browser.close(); }
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

async function click(page: Page, name: string) {
  const handle = await page.waitForFunction(label => [...document.querySelectorAll('button')]
    .find(button => button.getClientRects().length && !button.disabled && button.textContent?.trim() === label), {}, name);
  const button = handle.asElement();
  assert.ok(button);
  await (await button.toElement('button')).click();
}

function disconnectDuringResponse(response: ServerResponse) {
  // Chrome can replay a request whose connection closes before any response.
  // Start the acknowledgement, then lose the body after the server commits.
  response.write('{"success":', () => response.destroy());
}

async function inspectOrder(page: Page, selector = '[data-order-key]') {
  const button = await page.waitForSelector(selector, { visible: true });
  assert.ok(button);
  await button.click();
  await page.waitForSelector('.order-detail article');
}

test('a new supplier can request either method and see persisted decisions after reload', async () => {
  const methods: {method: string; status: string}[] = [];
  await withSupplierTab('SupplierShippingMethodsTab', async (request, response) => {
    if (request.url?.endsWith('shipping-methods/request')) {
      let body = '';
      for await (const chunk of request) body += chunk;
      methods.push({method: JSON.parse(body).method, status: 'requested'});
      if (methods.length === 1) return disconnectDuringResponse(response);
      response.end(JSON.stringify({success: true}));
    } else if (request.url?.endsWith('shipping-methods')) response.end(JSON.stringify(methods));
    else response.end('{}');
  }, async page => {
    await page.setViewport({width:390, height:844});
    const submit = '.shipping-methods li input[type=radio]';
    await page.waitForSelector(submit);
    assert.equal((await page.$$(submit)).length, 2);
    await page.click(submit);
    assert.equal(methods.length, 0);
    await page.click('.supplier-activate');
    await page.waitForFunction(() => document.body.innerText.includes('در انتظار تأیید'));
    assert.equal(methods[0].method, 'direct');
    methods[0].status = 'enabled';
    await page.reload();
    await page.waitForSelector(submit);
    await page.click(submit);
    await page.click('.supplier-activate');
    await page.waitForFunction(() => document.body.innerText.includes('در انتظار تأیید'));
    assert.deepEqual(methods.map(row => row.method), ['direct', 'warehouse']);
    methods[1].status = 'enabled';
    await click(page, 'به‌روزرسانی');
    await page.waitForFunction(() => document.body.innerText.includes('طبق روش انتخابی هر کالا'));
    assert.equal((await page.$$(submit)).length, 0);
  });
});

test('direct dispatch verifies saved Tapin credentials and keeps manual shipping available after provider rejection', { timeout: 55000 }, async () => {
  let status = 'pending';
  let trackingNumber: string | undefined;
  let tests = 0;
  let handovers = 0;
  let acceptanceAttempts = 0;
  let result: object = { ok: false, providerCode: 337, message: 'دسترسی غیرمجاز' };
  const submitted: Record<string, unknown>[] = [];
  await withSupplierTab('SupplierOrdersTab', async (request, response) => {
    const path = request.url?.split('?')[0].replace('/api/v1/supplier', '');
    if (path === '/orders') response.end(JSON.stringify({ orders: [{ id: 'shipment', orderId: 'order', orderNumber: 'ORD-42', status, trackingNumber, items: [{ productId: 'item', productTitle: 'شومیز', variantName: 'مشکی', variantSpnc: 'VAR-BLACK', quantity: 2, wholesaleCost: 75000, lineTotal: 150000 }] }] }));
    else if (path === '/orders/shipment/shortage') {
      status = 'stock_issue';
      response.end(JSON.stringify({ success: true, status }));
    } else if (path === '/orders/shipment/handover') {
      assert.equal(status, 'ready');
      handovers++;
      status = 'shipped';
      response.end(JSON.stringify({ success: true, status }));
    } else if (path === '/orders/shipment/accept') {
      if (++acceptanceAttempts === 1) {
        response.statusCode = 503;
        response.end(JSON.stringify({ error: 'پذیرش سفارش موقتاً در دسترس نیست.' }));
        return;
      }
      status = 'processing';
      response.end(JSON.stringify({ success: true, status }));
    } else if (path === '/tapin/settings') response.end(JSON.stringify({ supplierId: 'supplier', tapinShopId: 'shop', tapinConnected: true }));
    else if (path === '/tapin/test' && request.method === 'POST') {
      tests++;
      response.end(JSON.stringify(result));
    } else if (path === '/tapin/boxes') response.end(JSON.stringify({ success: true, boxes: [{ id: '4', title: 'متوسط', lengthCm: 30, widthCm: 20, heightCm: 20 }], defaultBoxId: '4' }));
    else if (path === '/orders/order/shipping') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      submitted.push(payload);
      if (payload.viaTapin) {
        response.statusCode = 502;
        response.end(JSON.stringify({ error: 'توکن مورد نظر یافت نشد.', tapinError: true, providerCode: 332 }));
      } else {
        status = 'ready';
        trackingNumber = payload.trackingNumber;
        response.end(JSON.stringify({ success: true, status, trackingNumber, carrier: payload.carrier }));
      }
    } else response.end('{}');
  }, async page => {
    await page.setViewport({ width: 360, height: 780, isMobile: true, hasTouch: true });
    await inspectOrder(page);
    await click(page, 'گزارش مغایرت موجودی');
    await click(page, 'تأیید و ثبت');
    await page.waitForFunction(() => document.querySelector('article')?.textContent?.includes('مغایرت موجودی'));
    assert.match(await page.$eval('article', el => el.innerText), /شومیز[\s\S]*VAR-BLACK/);
    await click(page, 'تأیید موجودی');
    await page.waitForFunction(() => document.querySelector('article [role="alert"]')?.textContent?.includes('پذیرش سفارش'));
    await click(page, 'تأیید موجودی');
    await page.waitForFunction(() => document.querySelector('article')?.textContent?.includes('در حال بسته‌بندی'));
    await click(page, 'ثبت کد رهگیری');
    await page.waitForSelector('dialog[open] #supplier-shipping-tracking', { visible: true });
    assert.equal(tests, 0);
    // Saved credentials keep the Tapin mode visible even before the provider
    // check; the supplier can choose Post or Tipax and verify that service.
    await page.waitForFunction(() => document.querySelector('dialog')?.textContent?.includes('ثبت ارسال با تاپین'));
    assert.match(await page.$eval('dialog', dialog => dialog.textContent || ''), /ثبت ارسال با تاپین/);
    await click(page, 'بررسی اتصال تاپین');
    await page.waitForFunction(() => document.querySelector('dialog [role="alert"]')?.textContent?.includes('دسترسی توکن'));
    assert.ok(await page.$('dialog #supplier-shipping-tracking'));
    assert.strictEqual(submitted.length, 0);

    result = { ok: true, serviceActive: true, message: 'سرویس تیپاکس فعال است.' };
    await click(page, 'بررسی دوباره اتصال تاپین');
    await click(page, 'ثبت ارسال با تاپین');
    assert.equal(await page.$eval('select#supplier-shipping-tapin-box', select => (select as HTMLSelectElement).value), '');
    await click(page, 'ثبت مرسوله در تاپین');
    await page.waitForFunction(() => document.querySelector('dialog [role="alert"]')?.textContent?.includes('یک توکن معتبر'));
    await page.type('dialog #supplier-shipping-tracking', '882201234567');
    await click(page, 'ثبت و ارسال اطلاعات');
    await page.waitForSelector('dialog[open]', { hidden: true });
    await page.waitForFunction(() => document.querySelector('article')?.textContent?.includes('882201234567'));
    assert.equal(handovers, 0);
    assert.match(await page.$eval('article', el => el.innerText), /آماده به ارسال/);
    await click(page, 'ثبت تحویل به مامور حمل');
    await click(page, 'تأیید و ثبت');
    await page.waitForFunction(() => document.querySelector('article')?.textContent?.includes('ارسال شده'));
    assert.equal(handovers, 1);
    assert.deepEqual(submitted, [{ shipmentId: 'shipment', viaTapin: true, tapinService: 'tipax' }, { shipmentId: 'shipment', carrier: 'پست پیشتاز', trackingNumber: '882201234567' }]);
  });
});

test('mobile supplier registers a Post shipment with the provider box catalogue', { timeout: 50000 }, async () => {
  const shipment = { id: 'post-shipment', orderId: 'post-order', orderNumber: 'ORD-POST', status: 'processing', carrier: '', trackingNumber: '', tapin: 'none',
    items: [{ productId: 'post-item', productTitle: 'شومیز', variantName: 'سفید', variantSpnc: 'POST-WHITE', quantity: 1, wholesaleCost: 660000, lineTotal: 660000 }] };
  const checks: string[] = [];
  let boxReads = 0;
  let submitted: Record<string, unknown> | undefined;
  await withSupplierTab('SupplierOrdersTab', async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname.replace('/api/v1/supplier', '');
    if (['/tapin/settings', '/tapin/post-boxes', '/tapin/test'].includes(path)) {
      assert.equal(url.searchParams.get('orderId'), shipment.orderId);
      assert.equal(url.searchParams.get('shipmentId'), shipment.id);
    }
    if (path === '/orders') response.end(JSON.stringify({ orders: [
      { ...shipment, id: 'sibling', shippingFare: 61864, originWarehouses: [{ id: 'north', name: 'انبار شمال' }] },
      { ...shipment, shippingFare: 72111, originWarehouses: [{ id: 'west', name: 'انبار غرب' }] },
    ] }));
    else if (path === '/tapin/settings') response.end(JSON.stringify({ supplierId: 'supplier', tapinShopId: 'post-shop', tapinConnected: true }));
    else if (path === '/tapin/boxes') response.end(JSON.stringify({ success: true, boxes: [{ id: '4', title: 'جعبه محلی', lengthCm: 30, widthCm: 20, heightCm: 20 }], defaultBoxId: '4' }));
    else if (path === '/tapin/post-boxes') {
      boxReads++;
      response.end(JSON.stringify({ success: true, boxes: [{ id: '14', title: 'بستهٔ پست ۳۰×۲۰×۲۰', lengthCm: 30, widthCm: 20, heightCm: 20 }], defaultBoxId: '14' }));
    } else if (path === '/tapin/test' && request.method === 'POST') {
      request.resume();
      checks.push('post');
      response.end(JSON.stringify({ ok: true, service: 'post', message: 'دسترسی به فهرست بسته‌های پستی تأیید شد.' }));
    } else if (path === '/orders/post-order/shipping' && request.method === 'POST') {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      submitted = JSON.parse(raw);
      Object.assign(shipment, { status: 'ready', carrier: 'tapin-post', trackingNumber: 'POST-21242000512705555221', tapin: 'registered' });
      response.end(JSON.stringify({ success: true, status: 'ready', carrier: 'tapin-post', trackingNumber: shipment.trackingNumber, tapin: { trackingNumber: shipment.trackingNumber } }));
    } else response.end('{}');
  }, async page => {
    await page.setViewport({ width: 360, height: 780, isMobile: true, hasTouch: true });
    await page.waitForSelector('[data-order-key="post-shipment"]');
    assert.equal(await page.$$eval('.order-row', rows => rows.length), 2);
    await inspectOrder(page, '[data-order-key="post-shipment"]');
    const detail = await page.$eval('.order-detail article', article => article.innerText);
    assert.match(detail, /انبار غرب/);
    assert.match(detail, /۷۲٬۱۱۱/);
    assert.doesNotMatch(detail, /انبار شمال|۶۱٬۸۶۴/);

    await click(page, 'ثبت کد رهگیری');
    await click(page, 'ثبت ارسال با تاپین');
    await page.waitForSelector('#supplier-shipping-tapin-service-pending', { visible: true });
    await page.select('#supplier-shipping-tapin-service-pending', 'post');
    await click(page, 'بررسی اتصال تاپین');
    await page.waitForFunction(() => [...document.querySelectorAll('#supplier-shipping-tapin-box option')].some(option => (option as HTMLOptionElement).value === '14'));
    assert.equal(await page.$eval('#supplier-shipping-tapin-box', node => (node as HTMLSelectElement).value), '14', 'provider default box should be selected automatically');
    await click(page, 'ثبت مرسوله در تاپین');
    await page.waitForFunction(() => document.querySelector('dialog[open]')?.textContent?.includes('POST-21242000512705555221'));
    await click(page, 'بستن');
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    await page.waitForFunction(() => document.querySelector('article')?.textContent?.includes('POST-21242000512705555221'));
    assert.deepEqual(checks, ['post']);
    assert.equal(boxReads, 1);
    assert.deepEqual(submitted, { shipmentId: shipment.id, viaTapin: true, tapinService: 'post', tapinBoxId: '14' });
    assert.match(await page.$eval('article', el => el.textContent ?? ''), /آماده به ارسال/);
  });
});

test('mobile supplier sales invoices show the saved sale price for direct shipments only', { timeout: 45000 }, async () => {
  const direct = { id: 'shipment', orderId: 'direct', orderNumber: 'QA-DIRECT-42', status: 'processing', createdAt: '2026/12/01 12:00',
    items: [{ productId: 'shirt', productTitle: 'شومیز', variantName: 'مشکی', variantSpnc: 'VAR-BLACK', quantity: 2, wholesaleCost: 75000, lineTotal: 150000, saleUnitPrice: 124000 }] };
  const warehouse = { orderId: 'warehouse', orderNumber: 'QA-WH-42', status: 'packed', createdAt: '2026/12/01 12:00', itemsTotal: 95000,
    items: [{ productId: 'hat', productTitle: 'کلاه', quantity: 1, wholesaleCost: 95000, lineTotal: 95000 }] };
  await withSupplierTab('SupplierOrdersTab', async (request, response) => {
    const path = request.url?.split('?')[0];
    if (path === '/api/v1/supplier/orders') response.end(JSON.stringify({ orders: [direct] }));
    else if (path === '/api/v1/supplier/warehouse-orders') response.end(JSON.stringify({ orders: [warehouse], total: 1, page: 1 }));
    else response.end('{}');
  }, async page => {
    await page.setViewport({ width: 360, height: 780, isMobile: true });
    await page.evaluate(() => { window.print = () => {}; });
    await inspectOrder(page);
    await click(page, 'فاکتور');
    let dialog = await page.$eval('dialog[open]', el => el.textContent ?? '');
    assert.match(dialog, /QA-DIRECT-42[\s\S]*شومیز[\s\S]*VAR-BLACK[\s\S]*۲۴۸٬۰۰۰/);
    assert.doesNotMatch(dialog, /QA-WH-42|کلاه|۱۵۰٬۰۰۰|۷۵٬۰۰۰/);
    await click(page, 'چاپ فاکتور');
    const printed = await page.$eval('[data-warehouse-print]', el => el.textContent ?? '');
    assert.match(printed, /فاکتور فروش[\s\S]*QA-DIRECT-42/);
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    await page.keyboard.press('Escape');
    await click(page, 'بازگشت به سفارش‌ها');
    await click(page, 'ارسال از انبار مرکزی');
    await page.waitForFunction(() => document.querySelector('article')?.textContent?.includes('QA-WH-42'));
    await inspectOrder(page);
    assert.match(await page.$eval('.order-detail', el => el.textContent ?? ''), /QA-WH-42/);
    assert.equal(await page.$('article button[aria-label^="مشاهدهٔ فاکتور"]'), null);
  });
});

test('a later-page supplier shipment keeps its place after lost tracking and handover responses', { timeout: 55000 }, async () => {
  const first = { id: 'initial-shipment', orderId: 'initial-order', orderNumber: 'ORD-FIRST', status: 'cancelled' };
  const dispatch = { id: 'late-shipment', orderId: 'late-order', orderNumber: 'ORD-LATER', status: 'processing', carrier: '', trackingNumber: '' };
  let submissions = 0;
  let handovers = 0;
  const reads: string[] = [];
  await withSupplierTab('SupplierOrdersTab', async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname.replace('/api/v1/supplier', '');
    if (path === '/orders') {
      const later = url.searchParams.get('cursor') === 'older';
      response.end(JSON.stringify({ orders: [later ? dispatch : first], hasMore: !later, nextCursor: later ? '' : 'older' }));
    } else if (path === '/orders/late-order/shipping') {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const submitted = JSON.parse(raw);
      submissions++;
      Object.assign(dispatch, { status: 'ready', carrier: submitted.carrier, trackingNumber: submitted.trackingNumber });
      disconnectDuringResponse(response);
    } else if (path === '/orders/late-shipment/handover') {
      handovers++;
      dispatch.status = 'in_transit';
      disconnectDuringResponse(response);
    } else if (path === '/shipments/late-shipment/status') {
      reads.push(dispatch.status);
      response.end(JSON.stringify({ ...dispatch, tapin: 'none' }));
    } else response.end('{}');
  }, async page => {
    await page.setViewport({ width: 360, height: 780, isMobile: true, hasTouch: true });
    await click(page, 'نمایش سفارش‌های بیشتر');
    await inspectOrder(page, '[data-order-key="late-shipment"]');
    await click(page, 'ثبت کد رهگیری');
    await page.type('dialog #supplier-shipping-tracking', '882201234567');
    await click(page, 'ثبت و ارسال اطلاعات');
    await page.waitForSelector('dialog[open]', { hidden: true });
    await page.waitForFunction(() => [...document.querySelectorAll('article')].some(card => /ORD-LATER[\s\S]*آماده به ارسال[\s\S]*882201234567/.test(card.textContent ?? '')));
    await click(page, 'ثبت تحویل به مامور حمل');
    await click(page, 'تأیید و ثبت');
    await page.waitForSelector('dialog[open]', { hidden: true });
    await page.waitForFunction(() => [...document.querySelectorAll('article')].some(card => /ORD-LATER[\s\S]*ارسال شده/.test(card.textContent ?? '')));
    assert.doesNotMatch(await page.$eval('.order-detail', el => el.textContent ?? ''), /ORD-FIRST/);
    await click(page, 'بازگشت به سفارش‌ها');
    await page.waitForSelector('[data-order-key="initial-shipment"]');
    assert.match(await page.$eval('.orders-register', el => el.textContent ?? ''), /ORD-FIRST[\s\S]*ORD-LATER[\s\S]*ارسال شده/);
    assert.deepEqual({ submissions, handovers, reads }, { submissions: 1, handovers: 1, reads: ['ready', 'in_transit'] });
  });
});

test('an uncertain Tapin registration can be checked without sending another parcel registration', { timeout: 50000 }, async () => {
  const shipment = { id: 'tapin-shipment', orderId: 'tapin-order', orderNumber: 'ORD-TAPIN', status: 'processing', carrier: '', trackingNumber: '', tapin: 'none' };
  let registrations = 0;
  let statusReads = 0;
  let reconciliations = 0;
  let labelRequests = 0;
  await withSupplierTab('SupplierOrdersTab', async (request, response) => {
    const path = request.url?.split('?')[0].replace('/api/v1/supplier', '');
    if (path === '/orders') response.end(JSON.stringify({ orders: [shipment] }));
    else if (path === '/tapin/settings') response.end(JSON.stringify({ tapinConnected: true }));
    else if (path === '/tapin/test') response.end(JSON.stringify({ ok: true, serviceActive: true, message: 'تیپاکس فعال است.' }));
    else if (path === '/orders/tapin-order/shipping') {
      for await (const _ of request) { /* allow the request body to finish */ }
      registrations++;
      shipment.tapin = 'unresolved';
      disconnectDuringResponse(response);
    } else if (path === '/shipments/tapin-shipment/status') {
      statusReads++;
      response.end(JSON.stringify(shipment));
    } else if (path === '/shipments/tapin-shipment/reconcile-tapin' && request.method === 'POST') {
      reconciliations++;
      Object.assign(shipment, { status: 'ready', carrier: 'tapin-tipax', trackingNumber: 'BA219299518IR', tapin: 'registered' });
      response.end(JSON.stringify(shipment));
    } else if (path === '/shipments/tapin-shipment/tapin-label' && request.method === 'GET') {
      labelRequests++;
      if (labelRequests === 1) {
        response.end(JSON.stringify({ error: 'برچسب در دسترس نیست.' }));
      } else {
        response.setHeader('Content-Type', 'application/pdf');
        response.end('%PDF-1.7\n');
      }
    } else response.end('{}');
  }, async page => {
    await page.setViewport({ width: 360, height: 780, isMobile: true, hasTouch: true });
    await inspectOrder(page);
    await click(page, 'ثبت کد رهگیری');
    await click(page, 'بررسی اتصال تاپین');
    await click(page, 'ثبت ارسال با تاپین');
    await click(page, 'ثبت مرسوله در تاپین');
    await page.waitForFunction(() => document.querySelector('dialog [role="alert"]')?.textContent?.includes('نتیجهٔ ثبت مرسوله در تاپین مشخص نیست.'));
    assert.equal(await page.$('dialog button[type="submit"]'), null);
    await page.reload();
    await click(page, 'پیگیری ثبت در تاپین');
    assert.equal(await page.$('dialog button[type="submit"]'), null);
    await click(page, 'بررسی وضعیت مرسوله');
    await page.waitForFunction(() => document.querySelector('dialog[open] [role="status"]')?.textContent?.includes('BA219299518IR'));
    assert.equal(registrations, 1);
    assert.equal(statusReads, 1);
    assert.equal(reconciliations, 1);
    await page.evaluate(() => {
      const downloads: string[] = [];
      (window as Window & { fixtureLabelDownloads?: string[] }).fixtureLabelDownloads = downloads;
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.href.startsWith('blob:')) downloads.push(this.download);
        else click.call(this);
      };
    });
    await click(page, 'دانلود برچسب');
    await page.waitForFunction(() => document.querySelector('dialog[open] [role="alert"]')?.textContent?.includes('فایل برچسب معتبر'));
    assert.deepEqual(await page.evaluate(() => (window as Window & { fixtureLabelDownloads?: string[] }).fixtureLabelDownloads), []);
    await click(page, 'دانلود برچسب');
    await page.waitForFunction(() => (window as Window & { fixtureLabelDownloads?: string[] }).fixtureLabelDownloads?.includes('tapin-label-BA219299518IR.pdf'));
    assert.equal(labelRequests, 2);
    assert.equal(registrations, 1);
    await click(page, 'بستن');
    assert.match(await page.$eval('article', item => item.textContent ?? ''), /آماده به ارسال/);
  });
});

test('shipping methods require saving changed Tapin settings before testing them', { timeout: 30000 }, async () => {
  let tests = 0;
  let saved: unknown;
  await withSupplierTab('SupplierTapinCard', async (request, response) => {
    const path = request.url?.replace('/api/v1/supplier', '');
    if (path === '/tapin/settings') {
      if (request.method === 'PUT') {
        let body = '';
        for await (const chunk of request) body += chunk;
        saved = JSON.parse(body);
      }
      response.end(JSON.stringify({ supplierId: 'supplier', tapinShopId: 'shop', tapinConnected: true }));
    } else if (path === '/tapin/test') {
      tests++;
      response.end(JSON.stringify(tests === 1 ? { ok: true, serviceActive: true, message: 'تیپاکس فعال است.' } : { ok: false, providerCode: 337, message: 'دسترسی غیرمجاز' }));
    } else response.end('{}');
  }, async page => {
    await page.waitForSelector('#supplier-tapin-token');
    assert.equal(tests, 0);
    await click(page, 'تست اتصال');
    await page.waitForFunction(() => document.querySelector('section [role="status"]')?.textContent?.includes('تیپاکس فعال است'));
    await page.type('#supplier-tapin-token', 'changed-fixture-value');
    assert.match(await page.$eval('section', section => section.textContent || ''), /تغییرات ذخیره نشده/);
    assert.doesNotMatch(await page.$eval('section', section => section.textContent || ''), /تیپاکس فعال/);
    assert.ok(await page.$$eval('button:disabled', buttons => buttons.some(button => button.textContent?.trim() === 'تست اتصال')));
    const [saveResponse] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/supplier/tapin/settings') && response.request().method() === 'PUT'),
      click(page, 'ذخیره تنظیمات تاپین'),
    ]);
    assert.equal(saveResponse.status(), 200);
    assert.deepEqual(saved, { shopId: 'shop', token: 'changed-fixture-value' });
    await click(page, 'تست اتصال');
    await page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some(element => element.textContent?.includes('دسترسی توکن')));
    assert.match(await page.$eval('section', section => section.textContent || ''), /اتصال نامعتبر/);
  });
});

test('postal credential verification stays separate from Tipax activation on mobile', { timeout: 30000 }, async () => {
  const checks: unknown[] = [];
  await withSupplierTab('SupplierTapinCard', async (request, response) => {
    const path = request.url?.replace('/api/v1/supplier', '');
    if (path === '/tapin/settings') {
      response.end(JSON.stringify({ supplierId: 'supplier', tapinShopId: 'fixture-shop', tapinConnected: true }));
    } else if (path === '/tapin/test') {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const requestBody = JSON.parse(raw);
      checks.push(requestBody);
      response.end(JSON.stringify(requestBody.service === 'post'
        ? { ok: true, service: 'post', message: 'دسترسی به فهرست بسته‌های پستی تأیید شد.' }
        : { ok: true, service: 'tipax', serviceActive: false, providerCode: 30129, message: 'تیپاکس غیرفعال است.' }));
    } else response.end('{}');
  }, async page => {
    await page.setViewport({ width: 360, height: 780, isMobile: true });
    const service = '#supplier-tapin-test-service';
    await page.waitForSelector(service, { visible: true, timeout: 6000 });
    await page.select(service, 'post');
    await click(page, 'تست اتصال');
    await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.includes('فهرست بسته‌های پستی تأیید شد'));
    assert.doesNotMatch(await page.$eval('section', section => section.textContent ?? ''), /تیپاکس فعال|اتصال نامعتبر/);
    await page.select(service, 'tipax');
    assert.doesNotMatch(await page.$eval('section', section => section.textContent ?? ''), /فهرست بسته‌های پستی تأیید شد/);
    await click(page, 'تست اتصال');
    await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.includes('تیپاکس برای این فروشگاه فعال نیست'));
    assert.equal((checks[0] as { service: string }).service, 'post');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
});

test('return-back retries keep the remaining quantity after a later cancellation', { timeout: 55000 }, async () => {
  const active = { id: 'requested', returnItemId: 'item', status: 'requested', quantity: 1, createdAt: '2026-11-27T12:00:00Z' };
  const completed = { id: 'completed', returnItemId: 'item', status: 'completed', quantity: 2, createdAt: '2026-11-26T12:00:00Z' };
  let cancelled = false;
  let submitted: unknown;
  await withSupplierTab('SupplierCustomerReturnsTab', async (request, response) => {
    const path = request.url?.replace('/api/v1/supplier', '');
    if (path === '/return-shipping-charges') response.end('{"charges":[]}');
    else if (path === '/customer-returns') response.end(JSON.stringify([{ returnId: 'return', orderNumber: 'ORD-43', status: 'completed', createdAt: completed.createdAt, items: [{ returnItemId: 'item', productTitle: 'کالای تست', quantity: 3, receivedAt: completed.createdAt, backRequests: [{ ...active, status: cancelled ? 'cancelled' : 'requested' }, completed] }] }]));
    else if (path === '/customer-returns/back-requests/requested/cancel') {
      cancelled = true;
      response.end(JSON.stringify({ ...active, status: 'cancelled' }));
    } else if (path === '/customer-returns/item/request-back') {
      let body = '';
      for await (const chunk of request) body += chunk;
      submitted = JSON.parse(body);
      response.statusCode = 409;
      response.end(JSON.stringify({ error: 'برای این کالا یک درخواست بازپس‌گیری در جریان است. وضعیت مرجوعی را دوباره بررسی کن.' }));
    } else response.end('{}');
  }, async page => {
    await click(page, 'لغو درخواست');
    await click(page, 'درخواست دوباره بازپس‌گیری');
    assert.equal(await page.$eval('input[inputmode="numeric"]', input => (input as HTMLInputElement).value), '1');
    await page.type('form input[placeholder]', 'بررسی کیفیت');
    await click(page, 'ثبت درخواست عودت');
    await page.waitForFunction(() => document.querySelector('form [role="alert"]')?.textContent?.includes('در جریان است'));
    assert.deepEqual(submitted, { quantity: 1, reason: 'بررسی کیفیت' });
  });
});
