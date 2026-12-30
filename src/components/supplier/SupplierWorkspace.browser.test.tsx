import test from 'node:test';
import assert from 'node:assert/strict';
import { openSupplierFixture } from './supplierBrowserFixture';

test('a first submission counts once, offers shipping and remains discoverable in the catalog', async t => {
  const { page, base } = await openSupplierFixture(t, path => {
    if (path === '/supplier/work-queue') return { body: { ready: 0, overdue: 0, discrepancies: 0, openCartons: 0 } };
    if (path === '/supplier/settlement/balance') return { body: { available: 0, reserved: 0, earned: 0 } };
    if (path === '/supplier/products/proposals') return { body: [
      { id: 'sample', entity_type: 'proposed_product', title: 'کیف چرم', status: 'pending' },
    ] };
  });
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(base);
  await page.waitForSelector('.supplier-next-action');
  assert.equal(await page.$eval('progress', node => node.value), 1);
  assert.match(await page.$eval('.supplier-next-action a', node => node.href), /section=shipping-methods/);
  await page.goto(base + '?section=products');
  await page.waitForSelector('.supply-catalog button.supplier-notice');
  assert.doesNotMatch(await page.$eval('main', el => el.innerText), /هنوز کالای تأییدشده/);
  await page.click('.supply-catalog button.supplier-notice');
  await page.waitForSelector('#proposal-card-sample');
});

test('the chart uses the requested daily window and help filters Persian and Arabic spellings', async t => {
  const { page, base } = await openSupplierFixture(t, path => {
    if (path === '/supplier/analytics') return { body: {
      orderCount: 30, totalQuantity: 30, totalBaseAmount: 300,
      daily: Array.from({ length: 30 }, (_, index) => ({
        date: '2026-11-' + String(index + 1).padStart(2, '0'), orders: 1, revenue: 10,
      })),
    } };
  });
  await page.goto(base + '?section=analytics');
  const bars = () => page.$$eval('.supply-bars > span', spans => spans.length);
  await page.waitForSelector('.supply-bars');
  assert.equal(await bars(), 7);
  const group = '[aria-label="بازهٔ نمودار"]';
  await page.click(group + ' button:nth-child(2)');
  assert.equal(await bars(), 30);
  await page.click(group + ' button:last-child');
  const date = '.supply-analysis select';
  await page.select(date, '2026-11-28');
  assert.equal(await bars(), 3);
  await page.select('.supply-analysis label:last-child select', '2026-11-25');
  await page.waitForSelector('.supply-analysis [role=alert]');
  assert.equal(await bars(), 0);
  await page.goto(base + '?section=support');
  await page.waitForSelector('.supplier-search input');
  await page.type('.supplier-search input', 'رهگيري');
  assert.equal(await page.$$eval('.supplier-faq', rows => rows.length), 1);
  await page.click('.supplier-faq summary');
  assert.match(await page.$eval('.supplier-faq[open]', node => node.textContent ?? ''), /مأمور حمل/);
  assert.ok(await page.$('.merchant-compose'));
});
