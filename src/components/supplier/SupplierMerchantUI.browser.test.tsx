import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, fillInput } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true, motion: 'reduce' });
const start = '/supplier?supplier&current-supplier-contract&section=products';

test('a new supplier sees one next step and all three balance figures on a phone', () =>
  visit(start, 390, async page => {
    const home = '.supply-dock a:first-child';
    await page.waitForSelector(home, { visible: true });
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
    assert.equal(await page.$$eval('.supply-dock a', links => links.length), 5);
    assert.equal(await page.$$eval('main .merchant-primary', links => links.length), 1);
    assert.equal(await page.$$eval('.supply-steps li', rows => rows.length), 3);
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

test('stock correction stays reachable, the help dialog stays local, and a cleared quantity stays empty', () =>
  visit(start, 390, async page => {
    const inventory = '.merchant-nearby a[href*="section=inventory"]';
    await page.waitForSelector(inventory, { visible: true });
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
    const help = 'dialog[open] button[aria-haspopup="dialog"]';
    await page.waitForSelector(help, { visible: true });
    await page.tap(help);
    await page.waitForSelector('dialog[open] [role="dialog"]', { visible: true });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open] [role="dialog"]', { hidden: true });
    await page.waitForSelector('dialog[open] option[value="v1"]');
    await page.select('dialog[open] select', 'v1');
    const field = 'dialog[open] input[inputmode="numeric"]';
    await page.waitForFunction(selector => document.querySelector<HTMLInputElement>(selector)?.value === '۱۲', {}, field);
    await fillInput(page, field, '');
    await page.focus('dialog[open] input[aria-label="علت اصلاح موجودی"]');
    assert.equal(await page.$eval(field, el => (el as HTMLInputElement).value), '');
    assert.ok(await page.$('dialog[open] button[type="submit"]:disabled[aria-describedby]'));
    await page.type(field, '۱٢3۴');
    assert.equal(await page.$eval(field, el => (el as HTMLInputElement).value), '۱٬۲۳۴');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    assert.ok(await page.$eval(edit, el => el === document.activeElement));
  }));

test('a supplier can select the exact SKU even when the product schema contains null attributes', () =>
  visit(start, 390, async page => {
    const inventory = '.merchant-nearby a[href*="section=inventory"]';
    await page.waitForSelector(inventory, { visible: true });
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
    await page.tap(inventory);
    const edit = '#inventory-tracked button.merchant-secondary';
    await page.waitForSelector(edit, { visible: true });
    await page.tap(edit);
    const select = 'dialog[open] select[aria-label="تنوع برای اصلاح موجودی"]';
    await page.waitForSelector(select + ' option[value="b"]', { timeout: 6000 });
    assert.deepEqual(await page.$$eval(select + ' option:checked ~ option', rows => rows.map(row => row.textContent)),
      ['مدل الف · SKU-A', 'مدل ب · SKU-B']);
    const field = 'dialog[open] input[inputmode="numeric"]';
    for (const [id, quantity] of [['b', '۳'], ['a', '۵']]) {
      await page.select(select, id);
      await page.waitForFunction((query, value) => document.querySelector<HTMLInputElement>(query)?.value === value, {}, field, quantity);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  }));

test('wholesale editing groups the price, blocks misplaced separators and sends the exact integer once', () =>
  visit('/supplier?supplier&current-supplier-contract&section=inventory', 390, async page => {
    const products = '.merchant-nearby a[href*="section=products"]';
    await page.waitForSelector(products, { visible: true });
    await page.evaluate(() => {
      const previous = window.fetch.bind(window);
      const product = { id: 'grouped', title: 'نمونهٔ ویرایش مبلغ', supplierBaseCost: 9191700, stock: 3, isActive: true };
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (path.endsWith('/supplier/products')) return Response.json([product]);
        if (path.endsWith('/supplier/products/grouped/pricing')) {
          const body = JSON.parse(String(options?.body));
          document.body.dataset.writes = String(Number(document.body.dataset.writes ?? 0) + 1);
          document.body.dataset.receipt = JSON.stringify(body);
          product.supplierBaseCost = body.new_supplier_base_cost;
          return Response.json({ success: true });
        }
        return previous(input, options);
      };
    });
    await page.tap(products);
    const edit = 'article button::-p-text(ویرایش قیمت)';
    const confirm = 'article button::-p-text(ذخیره قیمت)';
    const field = 'input[aria-label="قیمت عمده جدید (تومان)"]';
    const read = () => page.$eval(field, el => (el as HTMLInputElement).value);
    await page.waitForSelector(edit, { visible: true });
    await page.click(edit);
    await page.waitForSelector(field, { visible: true });
    assert.equal(await read(), '۹٬۱۹۱٬۷۰۰');
    await fillInput(page, field, '۱۲٬۳۴');
    await page.click(confirm);
    assert.equal(await page.evaluate(() => document.body.dataset.writes), undefined);
    assert.equal(await read(), '۱۲٬۳۴');
    await fillInput(page, field, '');
    await page.type(field, '۳4٥۰۰۰۰');
    assert.equal(await read(), '۳٬۴۵۰٬۰۰۰');
    await page.click(confirm);
    await page.waitForSelector(field, { hidden: true });
    const receipt = await page.evaluate(() => [document.body.dataset.writes, document.body.dataset.receipt]);
    assert.equal(receipt[0], '1');
    assert.deepEqual(JSON.parse(receipt[1]!), { new_supplier_base_cost: 3450000 });
    await page.waitForFunction(() => document.querySelector('main article')?.textContent?.includes('۳٬۴۵۰٬۰۰۰'));
  }));

test('supplier review shows the same grouped price and stock in the summary and editable controls', () =>
  visit('/supplier?supplier&current-supplier-contract&section=inventory', 390, async page => {
    const products = '.merchant-nearby a[href*="section=products"]';
    await page.waitForSelector(products, { visible: true });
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
    await page.waitForSelector('button::-p-text(پیشنهادها)', { visible: true });
    await page.click('button::-p-text(پیشنهادها)');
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

test('preparation time shows the current choice, supports keyboard and touch, and persists one selection', () =>
  visit('/supplier?supplier&current-supplier-contract&section=inventory', 390, async page => {
    const products = '.merchant-nearby a[href*="section=products"]';
    await page.waitForSelector(products, { visible: true });
    await page.evaluate(() => {
      const previous = window.fetch.bind(window);
      const product = { id: 'timed', title: 'آزمون آماده‌سازی', supplierBaseCost: 9191700, stock: 3, isActive: true, supplyOption: '1day' };
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (path.endsWith('/supplier/products')) return Response.json([product]);
        if (path.endsWith('/supplier/products/timed/supply-option')) {
          const body = JSON.parse(String(options?.body));
          document.body.dataset.writes = String(Number(document.body.dataset.writes ?? 0) + 1);
          document.body.dataset.time = body.supply_option;
          product.supplyOption = body.supply_option;
          return Response.json({ success: true, supply_option: product.supplyOption });
        }
        return previous(input, options);
      };
    });
    await page.tap(products);
    const open = 'article .supply-detail > summary';
    const edit = 'article button::-p-text(ویرایش آماده‌سازی)';
    const radio = 'input[name="supply-timed"]';
    const selected = () => page.$eval(radio + ':checked', input => (input as HTMLInputElement).value);
    const show = async () => {
      await page.waitForSelector(open, { visible: true });
      if (!await page.$('article details.supply-detail[open]')) await page.tap(open);
      await page.waitForSelector(edit, { visible: true });
      await page.tap(edit);
      await page.waitForSelector(radio, { visible: true });
    };
    await show();
    assert.equal(await selected(), '1day');
    assert.equal(await page.$eval(radio, input => input.closest('fieldset')?.querySelector('legend')?.textContent), 'زمان آماده‌سازی سفارش');
    assert.deepEqual(await page.$$eval(radio, inputs => inputs.map(input => {
      const label = input.closest('label')!;
      return input.getBoundingClientRect().width > 1 && getComputedStyle(input).opacity === '1' &&
        label.getBoundingClientRect().height >= 44 && label.getBoundingClientRect().width >= 44;
    })), [true, true, true]);
    await page.focus(radio + ':checked');
    await page.keyboard.press('ArrowUp');
    assert.equal(await selected(), '3hour_local');
    assert.ok(await page.$eval(radio + ':checked', input =>
      input.matches(':focus-visible') && parseFloat(getComputedStyle(input).outlineWidth) >= 2));
    await page.tap(radio + '[value="3day"]');
    assert.equal(await selected(), '3day');
    assert.equal(await page.evaluate(() => document.body.dataset.writes), undefined);
    await page.tap('article .supply-form .merchant-primary');
    await page.waitForSelector(radio, { hidden: true });
    await show();
    assert.equal(await selected(), '3day');
    assert.deepEqual(await page.evaluate(() => [document.body.dataset.writes, document.body.dataset.time]), ['1', '3day']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));
