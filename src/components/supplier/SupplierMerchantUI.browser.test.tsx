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
