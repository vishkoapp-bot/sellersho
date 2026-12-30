import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, fillInput } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true, motion: 'reduce' });
const start = '/supplier?supplier&current-supplier-contract&section=products';

test('a new supplier sees one next step and all three balance figures on a phone', () =>
  visit(start, 390, async page => {
    const home = '.supply-dock a:first-child';
    await page.waitForSelector(home, { visible: true });
    await mockEditor(page);
    await page.evaluate(() => {
      const previous = window.fetch.bind(window);
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (path.endsWith('/supplier/work-queue')) return Response.json({ ready: 0, overdue: 0, openCartons: 0, discrepancies: 0 });
        if (path.endsWith('/supplier/settlement/balance')) return Response.json({ available: 0, reserved: 0, earned: 0 });
        if (path.endsWith('/supplier/sales-report')) return Response.json({ orders_count: 0, items_sold: 0, total_revenue: 0 });
        return previous(input, options);
      };
    });
    await page.tap(home);
    const next = '.supply-priority .merchant-primary';
    await page.waitForSelector(next, { visible: true });
    await page.waitForSelector('.supply-balance .merchant-metric bdi');
    assert.equal(await page.$$eval('.supply-dock :is(a, button)', links => links.length), 5);
    assert.equal(await page.$$eval('main .merchant-primary', links => links.length), 1);
    assert.equal(await page.$$eval('.supply-steps li', rows => rows.length), 4);
    assert.equal(await page.$eval(next, link => new URL((link as HTMLAnchorElement).href).searchParams.get('view')), 'propose');
    assert.deepEqual(await page.$$eval('.supply-balance dd bdi', figures => figures.map(el => el.innerText)), ['۰', '۰', '۰']);
    assert.ok(await page.$eval('.supply-balance dd:last-child', figure => {
      const bar = document.querySelector('.supply-dock')!.getBoundingClientRect();
      return figure.getBoundingClientRect().bottom <= bar.top && document.documentElement.scrollWidth <= innerWidth;
    }));
    await page.tap(next);
    await page.waitForSelector('main input[id$="-title"]', { visible: true });
    assert.equal(new URL(page.url()).searchParams.get('view'), 'propose');
  }));


async function mockEditor(page: import('puppeteer').Page) {
  page.setDefaultTimeout(6500);
  await page.evaluate(() => {
    const previous = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const path = new URL(String(input), location.href).pathname;
      if (['/warranties','/origin-warehouses','/proposals','/price-increases','/warehouses'].some(end => path.endsWith(end))) return Response.json([]);
      if (path.endsWith('/details')) return Response.json({
        title: 'کالای نمونه', brand: '', barcode: '', warranty: '', description: '', categorySlug: '', nicheIds: [], specs: {},
        isOriginal: true, weightGrams: 400, lengthMm: 100, widthMm: 100, heightMm: 100, packagingLengthMm: 0,
        packagingWidthMm: 0, packagingHeightMm: 0, preparationDays: 1, fulfillmentMethod: 'warehouse',
      });
      if (path.endsWith('/images')) return Response.json([{ imageUrl: '/static/uploads/products/cover.webp' }]);
      if (path.endsWith('/variants')) return Response.json([]);
      if (path.endsWith('/revision')) {
        document.body.dataset.writes = String(Number(document.body.dataset.writes ?? 0) + 1);
        document.body.dataset.receipt = String(options?.body);
        return Response.json({ status: 'pending', amendmentId: 'pending1' }, { status: 202 });
      }
      return previous(input, options);
    };
  });
}

async function openStep(page: import('puppeteer').Page, n: number) {
  const edit = 'article button::-p-text(ویرایش کالا)';
  await page.waitForSelector(edit, { visible: true });
  await page.click(edit);
  const step = '.supply-progress li:nth-child(' + n + ') button';
  await page.waitForSelector(step);
  await page.click(step);
}

async function send(page: import('puppeteer').Page) {
  await page.click('.supply-progress li:last-child button');
  await page.click('.proposal-actions .merchant-primary');
}
test('stock correction opens the product editor, and a cleared quantity stays empty', () =>
  visit(start, 390, async page => {
    const inventory = 'dialog[open] a[data-section="inventory"]';
    await page.waitForSelector('.supply-dock button', { visible: true });
    await mockEditor(page);
    await page.evaluate(() => {
      const previous = window.fetch.bind(window);
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (path.endsWith('/supplier/products')) return Response.json([{
          id: 'sku-test', title: 'دستگاه تصفیهٔ هوای خانگی با فیلتر قابل‌تعویض و نمایشگر کیفیت هوا',
          imageUrl: 'data:image/png;base64,broken',
          stock: 12, isActive: true, schemaVersion: 2, productType: 'variable', supplierId: 'fixture-supplier',
        }]);
        if (path.endsWith('/products/sku-test/variants')) {
          return Response.json([{ id: 'v1', variant_name: 'مدل اصلی', spnc: 'A', stock: 12, is_active: true }]);
        }
        if (path.endsWith('/supplier/returns')) return Response.json([]);
        if (path.endsWith('/supplier/inventory')) return Response.json({ inventory: [{
          productId: 'sku-test', variantName: 'مدل اصلی', variantId: 'v1', quantity: 12,
          balanceId: 'first', locationType: 'bin', allocation: 'sku', status: 'sellable', reconciled: true,
        }] });
        if (path.endsWith('/inventory/storage-aging')) return Response.json({ items: [], warning_count: 0 });
        return previous(input, options);
      };
    });
    await page.tap('.supply-dock button');
    await page.waitForSelector(inventory);
    const summary = 'dialog[open] details:not([open]):has(a[data-section="inventory"]) > summary';
    if (await page.$(summary)) await page.tap(summary);
    await page.tap(inventory);
    const edit = 'main .supply-stock button.merchant-secondary';
    await page.waitForSelector(edit, { visible: true });
    await page.waitForSelector('.supply-stock .merchant-photo-missing[aria-label="تصویر در دسترس نیست"]', { visible: true });
    await page.$eval(edit, el => el.scrollIntoView({ block: 'end' }));
    assert.ok(await page.$eval(edit, el => {
      const box = el.getBoundingClientRect();
      const center = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const bar = document.querySelector('.supply-dock')!.getBoundingClientRect();
      return box.height >= 44 && box.bottom <= bar.top && el.contains(center);
    }));
    await page.tap(edit);

    await page.waitForFunction(() => [...document.querySelectorAll<HTMLInputElement>('.proposal-editor input')].some(el => el.value === '۱۲'));
    const stock = await page.evaluateHandle(() => [...document.querySelectorAll<HTMLInputElement>('.proposal-editor input')].find(el => el.value === '۱۲')!);
    await page.tap('.supplier-quick-stock button[aria-label^="کاهش"]');
    assert.equal(await stock.evaluate(el => el.value), '۱۱');
    await page.tap('.supplier-quick-stock button[aria-label^="افزایش"]');
    assert.equal(await stock.evaluate(el => el.value), '۱۲');
    await stock.evaluate(el => { el.focus(); el.select(); });
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Tab');
    assert.equal(await stock.evaluate(el => el.value), '');
    await stock.focus();
    await page.keyboard.sendCharacter('۱٢3۴');
    assert.equal(await stock.evaluate(el => el.value), '۱٬۲۳۴');
    assert.equal(await page.$('dialog[open]'), null);
    assert.match(page.url(), /view=edit/);
  }));
test('a supplier can select the exact SKU even when the product schema contains null attributes', () =>
  visit(start, 390, async page => {
    const inventory = 'dialog[open] a[data-section="inventory"]';
    await page.waitForSelector('.supply-dock button', { visible: true });
    await mockEditor(page);
    await page.evaluate(() => {
      const previous = window.fetch.bind(window);
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (path.endsWith('/supplier/products')) return Response.json([{
          id: 'tracked', title: 'کالای دو‌تنوعی', isActive: true, stock: 8,
          schemaVersion: 2, productType: 'variable', productSchema: { attributes: null },
        }]);
        if (path.endsWith('/products/tracked/variants')) return Response.json([
          { id: 'a', variant_name: 'مدل الف', spnc: 'SKU-A', stock: 5, is_active: true },
          { id: 'b', variant_name: 'مدل ب', spnc: 'SKU-B', stock: 3, is_active: true },
        ]);
        if (path.endsWith('/supplier/returns')) return Response.json([]);
        if (path.endsWith('/supplier/inventory')) return Response.json({ inventory: [] });
        if (path.endsWith('/inventory/storage-aging')) return Response.json({ items: [], warning_count: 0 });
        return previous(input, options);
      };
    });
    await page.tap('.supply-dock button');
    await page.waitForSelector(inventory);
    const summary = 'dialog[open] details:not([open]):has(a[data-section="inventory"]) > summary';
    if (await page.$(summary)) await page.tap(summary);
    await page.tap(inventory);
    await page.waitForSelector('#inventory-tracked button.merchant-secondary');
    await page.tap('#inventory-tracked button.merchant-secondary');
    await page.waitForSelector('.proposal-editor fieldset fieldset');
    assert.deepEqual(await page.$$eval('.proposal-editor fieldset fieldset', rows =>
      rows.map(row => [row.querySelector('bdi')?.textContent, [...row.querySelectorAll('input')].find(el => el.closest('label')?.textContent?.includes('موجودی مدل'))?.value])),
      [['SKU-A', '۵'], ['SKU-B', '۳']]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  }));

test('wholesale editing groups the price, blocks misplaced separators and sends the exact integer once', () =>
  visit('/supplier?supplier&current-supplier-contract&section=inventory', 390, async page => {
    const products = '.supply-dock a[href*="section=products"]';
    await page.waitForSelector(products, { visible: true });
    await mockEditor(page);
    await page.evaluate(() => {
      const previous = window.fetch.bind(window);
      const product = { id: 'grouped', title: 'نمونهٔ ویرایش مبلغ', supplierBaseCost: 9191700, stock: 3, isActive: true };
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (path.endsWith('/supplier/products')) return Response.json([product]);
        return previous(input, options);
      };
    });
    await page.tap(products);

    await openStep(page, 2);
    const field = '.proposal-editor fieldset input[inputmode="numeric"]';
    const read = () => page.$eval(field, el => (el as HTMLInputElement).value);
    await page.waitForSelector(field, { visible: true });
    assert.equal(await read(), '۹٬۱۹۱٬۷۰۰');
    await fillInput(page, field, '۱۲٬۳۴');
    await send(page);
    assert.equal(await page.evaluate(() => document.body.dataset.writes), undefined);
    assert.equal(await read(), '۱۲٬۳۴');
    await fillInput(page, field, '');
    await page.type(field, '۳4٥۰۰۰۰');
    assert.equal(await read(), '۳٬۴۵۰٬۰۰۰');
    await send(page);
    await page.waitForSelector(field, { hidden: true });
    const receipt = await page.evaluate(() => [document.body.dataset.writes, document.body.dataset.receipt]);
    assert.equal(receipt[0], '1');

    assert.deepEqual(JSON.parse(receipt[1]!), { edits: [{ operation: 'pricing', changes: { new_supplier_base_cost: 3450000 } }] });
  }));

test('supplier review shows the same grouped price and stock in the summary and editable controls', () =>
  visit('/supplier?supplier&current-supplier-contract&section=inventory', 390, async page => {
    const products = '.supply-dock a[href*="section=products"]';
    await page.waitForSelector(products, { visible: true });
    await mockEditor(page);
    await page.evaluate(() => {
      const previous = window.fetch.bind(window);
      const proposal = { id: 'check', title: 'کالای نمونه', status: 'rejected', price_c: 9191700, initial_stock: '١٢٣٤' };
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (path.endsWith('/supplier/products/proposals')) return Response.json([proposal]);
        if (path.endsWith('/supplier/catalog/review/check')) return Response.json({
          proposal, fields: ['price_c', 'stock'].map(field_key => ({ field_key, decision: 'rejected' })), history: [],
        });
        return previous(input, options);
      };
    });
    await page.tap(products);
    await page.waitForSelector('button::-p-text(نیازمند اصلاح)', { visible: true });
    await page.click('button::-p-text(نیازمند اصلاح)');
    const review = '#proposal-card-check button';
    await page.waitForSelector(review, { visible: true });
    await page.click(review);
    const field = 'dialog[open] input[inputmode="numeric"]';
    await page.waitForSelector(field, { visible: true });
    assert.deepEqual(await page.$$eval(field, nodes => nodes.map(node => (node as HTMLInputElement).value)), ['۹٬۱۹۱٬۷۰۰', '۱٬۲۳۴']);
    const text = await page.$eval('dialog[open]', node => (node as HTMLElement).innerText);
    assert.ok(text.includes('مقدار فعلی · ۹٬۱۹۱٬۷۰۰'));
    assert.ok(text.includes('مقدار فعلی · ۱٬۲۳۴'));
  }));

test('preparation time shows the current choice, supports keyboard and touch, and queues one selection', () =>
  visit('/supplier?supplier&current-supplier-contract&section=inventory', 390, async page => {
    const products = '.supply-dock a[href*="section=products"]';
    await page.waitForSelector(products, { visible: true });
    await mockEditor(page);
    await page.evaluate(() => {
      const previous = window.fetch.bind(window);
      const product = { id: 'timed', title: 'آزمون آماده‌سازی', supplierBaseCost: 9191700, stock: 3, isActive: true, supplyOption: '1day' };
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (path.endsWith('/supplier/products')) return Response.json([product]);
        return previous(input, options);
      };
    });
    await page.tap(products);

    await openStep(page, 3);
    const field = 'button[aria-label^="مهلت تأمین"]';
    await page.waitForSelector(field);
    assert.equal(await page.$eval(field, el => (el as HTMLButtonElement).value), '1day');
    await page.$eval(field, el => el.scrollIntoView({ block: 'center' }));
    await page.tap(field);
    await page.waitForSelector('dialog[open] [role="option"]');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    assert.equal(await page.$eval(field, el => (el as HTMLButtonElement).value), '3hour_local');
    await page.$eval(field, el => el.scrollIntoView({ block: 'center' }));
    await page.tap(field);
    await page.waitForSelector('dialog[open] [role="option"]');
    await page.tap('dialog[open] [role="option"]:last-child');
    assert.equal(await page.$eval(field, el => (el as HTMLButtonElement).value), '3day');
    assert.equal(await page.evaluate(() => document.body.dataset.writes), undefined);
    await send(page);
    await page.waitForSelector(field, { hidden: true });
    const receipt = await page.evaluate(() => [document.body.dataset.writes, document.body.dataset.receipt]);
    assert.equal(receipt[0], '1');
    assert.deepEqual(JSON.parse(receipt[1]!), { edits: [{ operation: 'supply-option', changes: { supply_option: '3day' } }] });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));
