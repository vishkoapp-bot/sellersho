import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true, extraImages: ['/icon-192.png'] });
const session = 'access-fixture-role=customer&access-fixture-caps=customer';
const shop = '/store/batch-eight-store';

test('customer navigation keeps direct links, the active store and account boundaries', () =>
  visit(shop + '/account/orders?' + session + '#returns', 390, async page => {
    await page.waitForSelector('#customer-returns-heading');
    assert.equal(await page.$('#account-panels-title'), null);
    await page.click('.buyer-dock button:nth-child(3)');
    await page.waitForSelector('.buyer-wishlist', { visible: true });
    assert.equal(new URL(page.url()).pathname, shop + '/account');
    assert.equal(new URL(page.url()).searchParams.get('section'), 'wishlist');
    await page.click('.buyer-dock button:last-child');
    await page.waitForSelector('[data-section="menu"]', { visible: true });
    assert.doesNotMatch(await page.$eval('[data-section="menu"]', node => node.textContent ?? ''), /پنل‌های من/);
    await page.click('.buyer-head .buyer-back');
    await page.waitForSelector('nav[aria-label="منوی پایین ویترین"]', { visible: true });
    assert.equal(new URL(page.url()).pathname, shop);
  }));

test('order details, filters, return dialog and print remain usable across responsive layouts', () =>
  visit('/account?' + session + '&customer-return-flow', 390, async page => {
    await page.waitForSelector('.buyer-purchases .buyer-progress', { visible: true });
    await page.click('.buyer-dock button:nth-child(2)');
    await page.waitForSelector('.buyer-order', { visible: true });
    await page.select('.buyer-filter select', 'delivered');
    await page.waitForSelector('.buyer-order', { visible: true });
    await clickText(page, 'جزئیات سفارش', 'article button');
    await page.waitForSelector('.buyer-order .buyer-facts', { visible: true });
    for (const width of [320, 390, 768, 1024, 1240, 1440]) {
      await page.setViewport({ width, height: 856 });
      const metrics = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth,
        dock: !!document.querySelector<HTMLElement>('.buyer-dock')?.offsetWidth,
        sidebar: !!document.querySelector<HTMLElement>('.buyer-sidebar')?.offsetWidth,
        headerHeight: document.querySelector<HTMLElement>('.buyer-head')!.offsetHeight,
      }));
      assert.equal(metrics.overflow, false, String(width));
      assert.equal(metrics.dock, width < 960);
      assert.equal(metrics.sidebar, !metrics.dock);
      assert.ok(metrics.headerHeight <= 84);
    }
    await clickText(page, 'بستن جزئیات', 'article button');
    await page.waitForSelector('.buyer-filter', { visible: true });
    await page.evaluate(() => {
      window.print = () => {
        document.body.dataset.printed = document.querySelector('[data-customer-order-print] h2 bdi')?.textContent ?? '';
      };
    });
    await clickText(page, 'چاپ فاکتور', 'article button');
    assert.equal(await page.evaluate(() => document.body.dataset.printed), 'FIXTURE');
    await page.emulateMediaType('print');
    await page.waitForSelector('[data-customer-order-print] .buyer-facts', { visible: true });
    assert.equal(await page.$eval('.buyer-actions', node => node.getBoundingClientRect().height), 0);
    await page.emulateMediaType('screen');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await page.$('[data-customer-order-print]'), null);
    await clickText(page, 'ثبت مرجوعی', 'article button');
    await page.waitForSelector('dialog[open] #customer-return-reason', { visible: true });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    assert.match(await page.$eval('.buyer-filter [aria-pressed="true"]', node => node.textContent ?? ''), /تحویل‌شده/);
  }));
