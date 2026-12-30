import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

test('supplier can resume a multi-product carton draft and print only that carton’s unit labels', { timeout: 120000 }, async () => {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'supplier-session', setup(build) {
      build.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
        contents: 'export const useStore=()=>({supplierSession:{supplierId:"supplier",token:"fixture"},formatPrice:String,toPersianDigits:String});',
      }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { ToastProvider } from './src/context/ToastContext';
      import { SupplierInboundFlowTab } from './src/components/supplier/SupplierInboundFlowTab';
      function Fixture() {
        const [inbound, setInbound] = useState(true);
        return <>
          <section hidden={!inbound}>
            <SupplierInboundFlowTab initialProductId="product" onProductConsumed={()=>{}} canManageShipments={true}
              active={inbound} onOpenWarehouses={()=>setInbound(false)} />
          </section>
          {!inbound && <button onClick={async ()=>{await fetch('/fixture/register-warehouse', {method:'POST'}); setInbound(true);}}>ثبت انبار و بازگشت</button>}
        </>;
      }
      createRoot(document.getElementById('root')).render(
        <ToastProvider><Fixture /></ToastProvider>
      );
    ` },
  });
  const shipment = { id: 'shipment', shipment_code: 'CARTON01', item_count: 2, status: 'draft' };
  let submitted: unknown;
  const printAttempts: Record<string, unknown>[] = [];
  let unitStillInCarton = true;
  let hasActiveSource = false;
  let isCentralAccepting = true;
  let available = 4;
  const server = createServer(async (request, response) => {
    const path = request.url?.replace('/api/v1/supplier', '');
    response.setHeader('Content-Type', 'application/json');
    if (path === '/products') response.end(JSON.stringify([{ id: 'product', title: 'Test product' }, { id: 'other', title: 'Other product' }]));
    else if (path === '/products/product/variants') response.end(JSON.stringify([{ id: 'sku', variant_name: 'Test model', spnc: 'SKU001' }]));
    else if (path === '/products/other/variants') response.end(JSON.stringify([{ id: 'other-sku', variant_name: 'Other model', spnc: 'SKU002' }]));
    else if (path === '/warehouses/central') response.end(JSON.stringify([
      { id: 'closed', name: 'Closed destination', isReceivingOpen: false },
      { id: 'central', name: 'Central', isReceivingOpen: isCentralAccepting },
      { id: 'replacement', name: 'Other receiving warehouse', isReceivingOpen: true },
    ]));
    else if (path === '/warehouses') response.end(JSON.stringify([
      { id: 'inactive', name: 'Inactive source', isActive: false },
      ...(hasActiveSource ? [{ id: 'alternate', name: 'Alternate source', isActive: true }, { id: 'active', name: 'Active source', isActive: true, isDefault: true }] : []),
    ]));
    else if (path === '/inventory') response.end(JSON.stringify({ inventory: [
      { variantId: 'sku', supplierWarehouseId: 'active', ownerType: 'supplier', locationType: 'supplier', status: 'sellable', quantity: available },
      { variantId: 'sku', supplierWarehouseId: 'active', ownerType: 'supplier', locationType: 'supplier', status: 'held', quantity: 10 },
      { variantId: 'sku', supplierWarehouseId: 'alternate', ownerType: 'supplier', locationType: 'supplier', status: 'sellable', quantity: 12 },
      { variantId: 'other-sku', supplierWarehouseId: 'alternate', ownerType: 'supplier', locationType: 'supplier', status: 'sellable', quantity: 3 },
    ] }));
    else if (path === '/fixture/register-warehouse' && request.method === 'POST') {
      hasActiveSource = true;
      response.end('{}');
    }
    else if (path === '/shipments' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const carton = JSON.parse(body);
      if (carton.warehouse_id === 'central' && !isCentralAccepting) {
        response.statusCode = 409;
        response.end(JSON.stringify({ code: 'shipment_destination_unavailable', error: 'انبار مرکزی انتخاب‌شده فعلاً پذیرش محموله ندارد.' }));
      } else {
        submitted = carton;
        response.end(JSON.stringify({ shipment }));
      }
    } else if (path === '/shipments') response.end(JSON.stringify(submitted ? [shipment, { ...shipment, id: 'unrelated', shipment_code: 'OTHER123' }] : []));
    else if (path === '/cartons/shipment') response.end(JSON.stringify({ ...shipment, warehouse_name: 'Central', lines: [
      { id: 'line-a', variant_id: 'sku', variant_name: 'Test model', product_title: 'Test product', spnc: 'SKU001', source_kind: 'transfer', expected_qty: 5, received_qty: 2, putaway_qty: 1, cancelled_qty: 0, qc_status: 'pending', qc_failed_qty: 1, qc_shortage: 3, units: unitStillInCarton ? [{ code: 'SKU001-X0001', print_count: printAttempts.length ? 1 : 0 }] : [{ code: 'SKU001-X0002', print_count: 0 }] },
      { id: 'line-b', variant_id: 'other-sku', variant_name: 'Other model', product_title: 'Other product', spnc: 'SKU002', source_kind: 'transfer', expected_qty: 3, received_qty: 0, putaway_qty: 0, cancelled_qty: 0, qc_status: 'pending', qc_failed_qty: null, qc_shortage: null, units: [] },
    ] }));
    else if (path === '/cartons/shipment/print-units' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      printAttempts.push(JSON.parse(body));
      if (printAttempts.length === 1) {
        response.statusCode = 503;
        response.end(JSON.stringify({ error: 'Print temporarily unavailable' }));
      } else {
        response.end(JSON.stringify({ units: [{ title: 'Test product', variant_name: 'Test model', spn: 'P', spnc: 'SKU001', code: 'SKU001-X0001', barcode_value: 'SKU001-X0001' }] }));
      }
    }
    else if (path === '/cartons/unrelated') response.end(JSON.stringify({ ...shipment, id: 'unrelated', shipment_code: 'OTHER123', lines: [
      { id: 'line-other', variant_id: 'sku', variant_name: 'Test model', product_title: 'Test product', spnc: 'SKU001', source_kind: 'transfer', expected_qty: 1, received_qty: 0, putaway_qty: 0, cancelled_qty: 0, qc_status: 'pending', qc_failed_qty: null, qc_shortage: null, units: [{ code: 'SKU001-X0009', print_count: 0 }] },
    ] }));
    else if (request.url?.startsWith('/api/')) response.end('[]');
    else {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<div id="root"></div><script>' + bundle.outputFiles[0].text + '</script>');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    const browser = await puppeteer.launch({ headless: true, protocolTimeout: 25000, args: ['--no-sandbox', `--explicitly-allowed-ports=${address.port}`], ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}) });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(20000);
      await page.evaluateOnNewDocument(() => { window.print = () => {}; });
      await page.goto(`http://127.0.0.1:${address.port}/`);
      const click = async (label: string) => {
        const button = await page.waitForFunction(text => [...document.querySelectorAll('button')].find(item => item.offsetWidth && item.innerText.includes(text)), {}, label);
        const element = button.asElement();
        assert.ok(element);
        await (await element.toElement('button')).click();
      };
      await click('Test model');
      assert.deepEqual(await page.$$eval('#root fieldset legend', groups => groups.map(group => group.textContent)), ['محتویات کارتن', 'مبدأ و مقصد']);
      await page.type('input[aria-label="تعداد Test model"]', '5');
      await page.click('button[aria-label="افزایش تعداد Test model"]');
      assert.equal(await page.$eval('input[aria-label="تعداد Test model"]', input => (input as HTMLInputElement).value), '6');
      await page.click('button[aria-label="کاهش تعداد Test model"]');
      await click('رفتن به انبارهای من');
      await click('ثبت انبار و بازگشت');
      await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('select[aria-label="انبار مبدأ"]')?.value === 'active');
      assert.equal(await page.$('option[value="inactive"]'), null);
      assert.equal(await page.$eval('input[aria-label="تعداد Test model"]', input => (input as HTMLInputElement).value), '5');
      const lineStock = (quantity: number) => page.waitForFunction(expected => {
        const row = document.querySelector('input[aria-label="تعداد Test model"]')?.parentElement;
        return row?.textContent?.includes(`موجودی قابل رزرو ${expected}`);
      }, {}, quantity);
      await lineStock(4);
      assert.match(await page.$eval('input[aria-label="تعداد Test model"]', input => input.parentElement?.textContent ?? ''), /کمتر از تعداد واردشده/);
      available = 7;
      await click('به‌روزرسانی موجودی مبدأ');
      await lineStock(7);
      assert.doesNotMatch(await page.$eval('input[aria-label="تعداد Test model"]', input => input.parentElement?.textContent ?? ''), /کمتر از تعداد واردشده/);
      await page.select('select[aria-label="انبار مبدأ"]', 'alternate');
      await lineStock(12);
      await click('به‌روزرسانی موجودی مبدأ');
      await lineStock(12);
      assert.equal(await page.$eval('select[aria-label="انبار مبدأ"]', select => (select as HTMLSelectElement).value), 'alternate');
      await page.select('#carton-product', 'other');
      await click('Other model');
      await page.type('input[aria-label="تعداد Other model"]', '3');
      assert.deepEqual(await page.$$eval('.supply-stages button', nodes => nodes.map(n => n.textContent)), ['آماده‌سازی محموله', 'ارسال و برچسب‌ها']);
      assert.equal(await page.$('.supply-products'), null);
      await page.select('#carton-product', 'product');
      await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('#carton-product')?.value === 'product');
      await click('ارسال و برچسب‌ها');
      await click('آماده‌سازی محموله');
      assert.equal(await page.$eval('input[aria-label="تعداد Test model"]', input => (input as HTMLInputElement).value), '5');
      await page.select('select[aria-label="نوع مبدأ محموله"]', 'external_replenishment');
      await page.type('input[aria-describedby="carton-document-help"]', 'INV-1');
      await page.type('input[placeholder="مثلاً خرید از تولیدکننده برای شارژ موجودی"]', 'Purchase');
      await page.select('select[aria-label="نوع مبدأ محموله"]', 'transfer');
      assert.equal(await page.$eval('select[aria-label="انبار مبدأ"]', select => (select as HTMLSelectElement).value), 'alternate');
      assert.equal(await page.$eval('select[aria-label="انبار مرکزی مقصد"] option[value="closed"]', option => (option as HTMLOptionElement).disabled), true);
      await page.select('select[aria-label="انبار مرکزی مقصد"]', 'central');
      const quantity = 'input[aria-label="تعداد Test model"]';
      for (const invalid of ['-5', '1.5']) {
        await page.$eval(quantity, input => (input as HTMLInputElement).select());
        await page.type(quantity, invalid);
        assert.equal(await page.$eval(quantity, input => (input as HTMLInputElement).value), invalid);
        await click('ثبت محموله و گرفتن کد کارتن');
        await page.waitForSelector('[role="alert"]', { visible: true });
        assert.equal(submitted, undefined);
      }
      await page.$eval(quantity, input => (input as HTMLInputElement).select());
      await page.type(quantity, '5');
      isCentralAccepting = false;
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => {
        const select = document.querySelector<HTMLSelectElement>('select[aria-label="انبار مرکزی مقصد"]');
        return select?.value === '' && select.querySelector<HTMLOptionElement>('option[value="central"]')?.disabled;
      });
      assert.equal(Boolean(submitted), false);
      assert.equal(await page.$eval(quantity, input => (input as HTMLInputElement).value), '5');
      await page.select('select[aria-label="انبار مرکزی مقصد"]', 'replacement');
      await page.$eval(quantity, input => (input as HTMLInputElement).focus());
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.body.innerText.includes('CARTON01') && document.body.innerText.includes('ثبت ارسال'));
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'محموله‌ها و برچسب‌ها');
      assert.ok(submitted && typeof submitted === 'object' && 'creation_key' in submitted);
      const { creation_key, ...carton } = submitted;
      assert.ok(creation_key);
      assert.deepEqual(carton, {
        warehouse_id: 'replacement',
        source: { source_kind: 'transfer', supplier_warehouse_id: 'alternate' },
        items: [{ variant_id: 'other-sku', expected_qty: 3 }, { variant_id: 'sku', expected_qty: 5 }],
      });
      await page.evaluate(() => {
        window.open = () => {
          const frame = document.createElement('iframe');
          frame.hidden = true;
          frame.id = 'print-preview-fixture';
          document.body.append(frame);
          const preview = frame.contentWindow!;
          preview.print = () => {};
          preview.focus = () => {};
          return preview;
        };
      });
      await click('چاپ برچسب کارتن');
      assert.deepEqual(await page.$eval('#print-preview-fixture', frame => {
        const doc = (frame as HTMLIFrameElement).contentDocument!;
        return {
          code: doc.querySelector('main strong')?.textContent,
          hasBarcode: !!doc.querySelector('.barcode svg rect'),
          printSize: doc.querySelector('style')?.textContent?.includes('51mm 34mm'),
        };
      }), { code: 'CARTON01', hasBarcode: true, printSize: true });
      const moreHandle = await page.waitForFunction(() => [...document.querySelectorAll('article details summary')].find(summary => summary.getBoundingClientRect().width && summary.textContent?.includes('گزینه‌های بیشتر')));
      const moreElement = moreHandle.asElement();
      assert.ok(moreElement);
      const more = await moreElement.toElement('summary');
      const focusCancel = () => page.evaluate(() => {
        const button = [...document.querySelectorAll<HTMLButtonElement>('article button')].find(item => item.textContent === 'لغو محموله');
        if (!button) throw new Error('Could not find the shipment cancellation action');
        button.focus();
        return document.activeElement === button;
      });
      assert.equal(await focusCancel(), false);
      await more.focus();
      await page.keyboard.press('Enter');
      assert.ok(await focusCancel());
      await more.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.body.innerText.includes('تعداد چیدمان‌شده') && document.body.innerText.includes('Other model') && document.body.innerText.includes('کسری ثبت‌شده'));
      await click('دیدن برچسب‌های واحد Test model');
      await page.waitForSelector('input[aria-label="انتخاب SKU001-X0001"]');
      assert.equal(await page.$('input[aria-label="انتخاب SKU001-X0009"]'), null);
      await page.click('input[aria-label="انتخاب SKU001-X0001"]');
      const refreshedShipments = page.waitForResponse(response => response.url().endsWith('/supplier/shipments') && response.request().method() === 'GET');
      await click('به‌روزرسانی محموله‌ها');
      await refreshedShipments;
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[aria-label="انتخاب SKU001-X0001"]')?.checked);
      await click('چاپ کدهای انتخاب‌شده');
      await page.waitForFunction(() => document.body.innerText.includes('Print temporarily unavailable'));
      await click('به‌روزرسانی رسید');
      await page.waitForFunction(() => document.querySelector('[aria-label="جزئیات کارتن"]')?.textContent?.includes('چاپ‌شده'));
      await click('تلاش دوباره برای چاپ');
      await page.waitForSelector('.spncx-print-sheet .spncx-label');
      assert.deepEqual(printAttempts[0], printAttempts[1]);
      assert.deepEqual(printAttempts[1].unit_codes, ['SKU001-X0001']);
      assert.equal(printAttempts[1].line_id, 'line-a');
      assert.equal(printAttempts[1].reprint, false);
      unitStillInCarton = false;
      await click('به‌روزرسانی رسید');
      await page.waitForSelector('input[aria-label="انتخاب SKU001-X0002"]');
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent?.includes('چاپ کدهای انتخاب‌شده') && button.disabled));
      await click('محتویات و رسید');
      await click('دیدن برچسب‌های واحد Test model');
      await page.waitForSelector('input[aria-label="انتخاب SKU001-X0009"]');
      assert.equal(await page.$('input[aria-label="انتخاب SKU001-X0001"]'), null);
    } finally { await browser.close(); }
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
