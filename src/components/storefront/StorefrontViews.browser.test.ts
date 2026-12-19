import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

test('mobile storefronts suppress legacy contact information and links', async () => {
  for (const theme of ['template=modern', 'fashion']) {
    await visit(`/store/batch-eight-store?${theme}&store-contact`, 390, async page => {
      await page.waitForSelector('footer.fashion-footer');
      assert.equal(await page.$('a[href^="tel:"], a[href*="instagram.com"], a[href$="#fashion-contact"]'), null);
      assert.doesNotMatch(await page.$eval('footer', node => node.innerText), /۱۲۳۴۵۶۷۸|sample\.shop/);
    });
  }
  await visit('/store/batch-eight-store?template=modern', 390, async page => {
    await page.waitForSelector('footer');
    assert.equal(await page.$('footer a[href="#storefront-contact"], footer a[href^="tel:"]'), null);
  });
});

test('a standalone product announcement and a deep category link stay within their published storefront', async () => {
  const home = '/store/batch-eight-store';
  await visit(home + '/product/batch8-product-0?template=modern&pdp-flow&template-links', 390, async page => {
    await page.waitForSelector('#announcement a', { timeout: 8000 });
    assert.equal(await page.$eval('#announcement a', node => node.getAttribute('href')), home + '#category:digital');
  });
  await visit(home + '?template=modern&template-links#category:digital', 390, async page => {
    await page.waitForSelector('#products button[data-category="digital"][aria-pressed="true"]', { timeout: 8000 });
    assert.equal(new URL(page.url()).pathname, home);
  });
});

test('a storefront product visit records its store and product once and keeps the daily token on reload', { timeout: 60000 }, () =>
  visit('/store/batch-eight-store/product/batch8-product-0?pdp-flow', 390, async page => {
    const readEvents = () => page.evaluate(() => (window as any).fixtureViewEvents);
    await page.waitForFunction(() => (window as any).fixtureViewEvents?.length === 2, { timeout: 5000 });
    const events = await readEvents();
    assert.deepEqual(events.map(({ kind, storeSlug, productId }: typeof events[number]) => ({ kind, storeSlug, productId })), [
      { kind: 'store', storeSlug: 'batch-eight-store', productId: undefined },
      { kind: 'product', storeSlug: 'batch-eight-store', productId: 'batch8-product-0' },
    ]);
    assert.ok(events[0].token && events[1].token === events[0].token);

    await clickText(page, 'سبز');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('spnc') === 'PDP-FOREST');
    assert.deepEqual(await readEvents(), events);

    await (page as typeof page & { reloadFixture: () => Promise<void> }).reloadFixture();
    await page.waitForFunction(() => (window as any).fixtureViewEvents?.length === 2);
    assert.deepEqual(await readEvents(), events);
  }));
