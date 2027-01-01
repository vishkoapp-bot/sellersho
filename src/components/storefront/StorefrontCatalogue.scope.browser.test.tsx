import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true });
const products = '#products [data-testid="product-item"]';
const search = 'header input[name="q"]';
const trigger = 'header a[aria-label="جست‌وجو در ویترین"]';

test('a storefront search finds matching products and categories beyond the first page', () =>
  visit('/store/batch-eight-store?template=modern&storefront-catalog', 360, async page => {
    await page.waitForSelector(products, { visible: true });
    const hero = await page.$eval('.showcase-hero h1', node => node.textContent);
    assert.equal(await page.$('#products input[name="q"]'), null);
    await page.click(trigger);
    await fillInput(page, search, 'دوربین کمیاب');
    await page.keyboard.press('Enter');
    await waitText(page, 'دوربین کمیاب ویترین');
    assert.equal(await page.$$eval(products, nodes => nodes.length), 1);
    assert.match(await page.$eval(`${products} .product-title-link`, node => node.getAttribute('href') ?? ''),
      /^\/store\/batch-eight-store\/product\/batch8-product-10$/);
    assert.equal(await page.$eval('.showcase-hero h1', node => node.textContent), hero);

    await page.click(trigger);
    assert.equal(await page.$eval(search, element => (element as HTMLInputElement).value), 'دوربین کمیاب');
    await page.click('header button[aria-label="پاک کردن جست‌وجو"]');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'جست‌وجو در ویترین');
    await page.click('.nava-filter-button');
    await page.locator('#products button[data-category="camera"]').click();
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 2, {}, products);
    assert.match(await page.$eval('#products [role="status"]', node => node.textContent ?? ''), /^۲ کالا$/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  }));

test('the storefront search link opens at the desktop header on a direct visit', () =>
  visit('/store/batch-eight-store?template=tech#fashion-search', 1280, async page => {
    await page.waitForSelector(search, { visible: true });
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'fashion-search');
    const position = await page.$eval('header form[role="search"]', form => {
      const header = form.closest('header')!.getBoundingClientRect();
      const panel = form.getBoundingClientRect();
      return panel.top >= header.bottom && panel.top - header.bottom < 16 && panel.left >= 0 && panel.right <= innerWidth;
    });
    assert.equal(position, true);
  }));
