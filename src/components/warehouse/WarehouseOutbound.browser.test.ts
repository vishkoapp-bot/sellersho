import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

async function enterOutbound(page: Page, section: 'picking' | 'packing' | 'shipping', scenario?: 'lost-ship' | 'pending-supplier' | 'off-page') {
  await page.waitForSelector('#warehouse-main');
  await page.evaluate('window.__name = value => value');
  await page.evaluate((entry, fixtureScenario) => {
    const originalFetch = window.fetch.bind(window);
    let status = entry === 'picking' ? 'processing' : entry === 'packing' ? 'picked' : 'packed';
    let pendingShip = false;
    let stockReview = 'pending';
    let carrierTracking = ['lost-ship', 'pending-supplier'].includes(fixtureScenario || '') ? 'POST-57' : '';
    let droppedResponse = false;
    const order = {
      id: 'exact-outbound-id', orderNumber: 'ORDER-57', storeName: 'فروشگاه نمونه', customerName: 'گیرنده نمونه',
      customerCity: 'شهر نمونه', customerAddress: 'نشانی گیرندهٔ این سفارش', customerPostalCode: '1234567890',
      status, trackingCode: 'TRK-POST-INTERNAL-57', totalAmount: 2000, payableAmount: 2700,
      discountAmount: 100, shippingCost: 800, items: [
        { orderItemId: 'outbound-line-57', productTitle: 'کالای بستهٔ نمونه', variantSpnc: 'SKU-57', quantity: 2, unitPrice: 2000,
          ...(fixtureScenario === 'off-page' && { warehouseUnitCodes: ['SPNCX-UNIT-57'] }),
          pickLocations: [{ binCode: 'BIN-PICK-A', quantity: 1 }, { binCode: 'BIN-PICK-B', quantity: 1 }] },
      ],
    };
    const requests: unknown[] = [];
    const printed: string[] = [];
    Object.assign(window, { outboundRequests: requests, outboundPrinted: printed, releaseOutboundShip: () => { pendingShip = false; } });
    window.print = () => {
      printed.push(document.querySelector('[data-warehouse-print]')?.textContent ?? document.body.innerText);
    };
    window.fetch = async (input, options) => {
      const url = new URL(String(input), window.location.href);
      const path = url.pathname;
      if (path.endsWith('/ready-to-pick')) return Response.json({ orders: ['processing', 'picking'].includes(status) ? [{ ...order, status, stockReview }] : [] });
      if (path.endsWith('/ready-to-pack')) return Response.json({ orders: status === 'picked'
        && (fixtureScenario !== 'off-page' || url.searchParams.get('orderId') === order.id) ? [order] : [] });
      if (path.endsWith('/ready-to-ship')) return Response.json({ orders: status === 'packed'
        && (fixtureScenario !== 'off-page' || url.searchParams.get('orderId') === order.id)
        ? [{ ...order, carrier: carrierTracking ? 'پست پیشتاز' : '', carrierTracking, waitingForSupplier: fixtureScenario === 'pending-supplier' }] : [] });
      if (path === '/api/v1/units' && url.searchParams.get('order_item_id') === 'outbound-line-57') {
        return Response.json({ units: [{ code: 'SPNCX-UNIT-57' },
          ...(fixtureScenario === 'off-page' ? [{ code: 'SPNCX-SUPPLIER-CODE' }] : [])], next_cursor: null });
      }
      if (path === '/api/v1/warehouse/manifests') return Response.json([
        { id: 'MANIFEST-57', carrier: 'شرکت اول', driverName: 'راننده اول', packagesCount: 9, status: 'pending_pickup', createdAt: '2026-11-29T12:00:00Z' },
        { id: 'MANIFEST-58', carrier: 'شرکت دوم', driverName: 'راننده دوم', packagesCount: 2, status: 'pending_pickup', createdAt: '2026-11-29T12:00:00Z' },
      ]);
      const prefix = '/api/v1/warehouse/orders/exact-outbound-id/';
      if (path.startsWith(prefix)) {
        const operation = path.slice(prefix.length);
        const payload = options?.body ? JSON.parse(String(options.body)) : null;
        requests.push({ operation, payload });
        if (operation === 'verify-stock') stockReview = 'verified';
        if (operation === 'shortage') stockReview = 'shortage';
        if (operation === 'register-tracking') carrierTracking = payload.trackingNumber;
        if (operation === 'start-picking') status = 'picking';
        if (operation === 'complete-picking') status = 'picked';
        if (operation === 'pack') {
          status = 'packed';
          return Response.json({ success: true, status, trackingNumber: order.trackingCode });
        }
        if (operation === 'ship') {
          status = 'shipped';
          if (!droppedResponse && fixtureScenario === 'lost-ship') {
            droppedResponse = true;
            pendingShip = true;
            while (pendingShip) await new Promise(resolve => setTimeout(resolve, 10));
            throw new DOMException('fixture lost the committed response', 'AbortError');
          }
          return Response.json({ success: true, status, carrier: payload.carrier, trackingNumber: payload.trackingNumber ?? '' });
        }
        return Response.json({ success: true, status });
      }
      return originalFetch(input, options);
    };
    history.pushState(null, '', `/warehouse?section=${entry}`);
    dispatchEvent(new PopStateEvent('popstate'));
  }, section, scenario);
  await waitText(page, 'ORDER-57');
}

test('mobile packing prints distinct documents for only the selected order', { timeout: 45000 }, () =>
  visit('/warehouse?warehouse', 320, async page => {
    await enterOutbound(page, 'packing');
    await waitText(page, 'SPNCX-UNIT-57');
    await clickText(page, 'چاپ فاکتور برنددار', 'main button');
    await clickText(page, 'چاپ فهرست بسته‌بندی', 'main button');
    const [invoice, checklist] = await page.evaluate(() => (window as any).outboundPrinted as string[]);
    assert.match(invoice, /فاکتور فروش/);
    assert.match(invoice, /فروشگاه نمونه/);
    assert.match(invoice, /ORDER-57/);
    assert.match(invoice, /مبلغ قابل پرداخت/);
    assert.doesNotMatch(invoice, /مشخصات بسته|SPNCX-UNIT-57/);
    assert.match(checklist, /فهرست بسته‌بندی/);
    assert.match(checklist, /SKU-57/);
    assert.doesNotMatch(checklist, /SPNCX-UNIT-57|مبلغ قابل پرداخت|نشانی گیرندهٔ این سفارش|میز بسته‌بندی/);
    await page.emulateMediaType('print');
    assert.equal(await page.$eval('#warehouse-main', main => main.getClientRects().length), 0);
    await page.emulateMediaType('screen');
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    await page.waitForFunction(() => !document.querySelector('[data-warehouse-print]'));
  }));

test('mobile handover ignores a double tap and retries the same submission after a lost response', { timeout: 45000 }, () =>
  visit('/warehouse?warehouse', 320, async page => {
    await enterOutbound(page, 'shipping', 'lost-ship');
    const submit = 'main form button[type="submit"]';
    await page.$eval(submit, button => { button.click(); button.click(); });
    await page.waitForFunction(() => (window as any).outboundRequests.length === 1);
    await page.evaluate(() => (window as any).releaseOutboundShip());
    await waitText(page, 'پاسخی از سرور دریافت نشد');
    await clickText(page, 'ثبت تحویل به شرکت حمل', 'main button');
    await page.waitForFunction(() => document.querySelector('main [role="status"]')?.textContent?.includes('تحویل سفارش'));
    const request = { operation: 'ship', payload: { carrier: 'پست پیشتاز', trackingNumber: 'POST-57' } };
    assert.deepEqual(await page.evaluate(() => (window as any).outboundRequests), [request, request]);
    const receipt = await page.$eval('main [role="status"]', row => row.textContent);
    assert.doesNotMatch(receipt || '', /TRK-POST-INTERNAL-57/);
  }));

test('warehouse previews and prints its sales invoice during packing and handover', { timeout: 55000 }, () =>
  visit('/warehouse?warehouse', 320, async page => {
    for (const stage of ['packing', 'shipping'] as const) {
      await enterOutbound(page, stage);
      await waitText(page, stage === 'packing' ? 'میز بسته‌بندی' : 'رهگیری و تحویل');
      await clickText(page, 'پیش‌نمایش فاکتور', 'main button');
      const preview = await page.$eval('dialog[open]', dialog => dialog.textContent ?? '');
      assert.match(preview, /فاکتور فروش[\s\S]*ORDER-57[\s\S]*کالای بستهٔ نمونه[\s\S]*مبلغ قابل پرداخت/);
      await clickText(page, 'چاپ فاکتور', 'dialog button');
      const [printed] = await page.evaluate(() => (window as any).outboundPrinted as string[]);
      assert.match(printed, /فاکتور فروش[\s\S]*ORDER-57/);
      await page.evaluate(() => dispatchEvent(new Event('afterprint')));
      await page.keyboard.press('Escape');
    }
  }));

test('mobile outbound follows the same order from picking into packing and carrier handover', { timeout: 45000 }, () =>
  visit('/warehouse?warehouse', 320, async page => {
    await enterOutbound(page, 'picking', 'off-page');
    await waitText(page, 'BIN-PICK-A');
    await waitText(page, 'BIN-PICK-B');
    await clickText(page, 'گزارش مغایرت موجودی', 'main button');
    await waitText(page, 'مغایرت موجودی');
    await clickText(page, 'تأیید موجودی', 'main button');
    await clickText(page, 'شروع جمع‌آوری', 'main button');
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLButtonElement>('main button')].some(button =>
      button.innerText.trim() === 'پایان جمع‌آوری' && button.disabled));
    await waitText(page, 'SPNCX-UNIT-57');
    assert.doesNotMatch(await page.$eval('main', main => main.innerText), /SPNCX-SUPPLIER-CODE/);
    await page.click('main input[type="checkbox"]');
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLButtonElement>('main button')].some(button =>
      button.innerText.trim() === 'پایان جمع‌آوری' && !button.disabled));
    await clickText(page, 'پایان جمع‌آوری', 'main button');
    await fillInput(page, 'main input[name="weightGrams"]', '۴۵۰');
    await page.click('main form details summary');
    await fillInput(page, 'main input[name="packagingLengthCm"]', '۲۴');
    await fillInput(page, 'main input[name="packagingWidthCm"]', '۱۹');
    await fillInput(page, 'main input[name="packagingHeightCm"]', '۱۲');
    await clickText(page, 'ثبت بسته‌بندی', 'main button');
    await waitText(page, 'TRK-POST-INTERNAL-57');
    await clickText(page, 'چاپ برچسب بسته', 'main button');
    const [label] = await page.evaluate(() => (window as any).outboundPrinted as string[]);
    assert.match(label, /نشانی گیرندهٔ این سفارش/);
    assert.match(label, /TRK-POST-INTERNAL-57/);
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    await clickText(page, 'ادامه به تحویل', 'main button');
    await fillInput(page, 'main input[name="trackingNumber"]', '۱۲۳۴۵۶');
    await clickText(page, 'ثبت کد رهگیری', 'main button');
    await waitText(page, 'آماده به ارسال');
    await clickText(page, 'ثبت تحویل به شرکت حمل', 'main button');
    await waitText(page, '123456');
    assert.deepEqual(await page.evaluate(() => (window as any).outboundRequests.map(({ operation }: { operation: string }) => operation)),
      ['shortage', 'verify-stock', 'start-picking', 'complete-picking', 'pack', 'register-tracking', 'ship']);
    assert.equal(await page.evaluate(() => (window as any).outboundRequests[4].payload.weightGrams), 450);
    assert.equal(await page.evaluate(() => (window as any).outboundRequests[4].payload.packagingLengthCm), 24);
    assert.equal(await page.evaluate(() => (window as any).outboundRequests[6].payload.trackingNumber), '123456');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));

test('mixed order waits for the supplier leg before enabling handover', { timeout: 45000 }, () =>
  visit('/warehouse?warehouse', 320, async page => {
    await enterOutbound(page, 'shipping', 'pending-supplier');
    await waitText(page, 'در انتظار ارسال تأمین‌کننده');
    assert.equal(await page.$eval('main form button[type="submit"]', button => button.disabled), true);
    await page.$eval('main form', form => form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true })));
    assert.deepEqual(await page.evaluate(() => (window as any).outboundRequests), []);
  }));

test('manifest print contains the selected batch without the other batch or the order queue', { timeout: 45000 }, () =>
  visit('/warehouse?warehouse', 320, async page => {
    await enterOutbound(page, 'shipping');
    await page.click('main details.group:last-child > summary');
    await waitText(page, 'MANIFEST-57');
    await clickText(page, 'چاپ مانیفست', 'main button');
    const [manifest] = await page.evaluate(() => (window as any).outboundPrinted as string[]);
    assert.match(manifest, /MANIFEST-57/);
    assert.match(manifest, /راننده اول/);
    assert.doesNotMatch(manifest, /MANIFEST-58|ORDER-57|ثبت تحویل/);
  }));
