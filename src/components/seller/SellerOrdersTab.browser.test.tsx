import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

for (const { item, title, name } of [
  { item: 'flat', title: 'دستبند طلا ۱۸ عیار', name: 'order detail renders a raw live order title' },
  { item: 'missing', title: 'کالای سفارشی', name: 'order detail renders a fallback for a title-less item' },
]) {
  test(name, () => visit('/', 390, async page => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.waitForFunction(() => typeof (window as any).batch8Fixture?.showOrder === 'function');
    await page.evaluate(kind => (window as any).batch8Fixture.showOrder(0, true, kind), item);
    await page.waitForFunction(expected =>
      Array.from(document.querySelectorAll('#fixture-order span.truncate'))
        .some(span => span.textContent === expected), {}, title);
    assert.ok(await page.$('#fixture-order [data-order-invoice]'));
    assert.match(await page.$eval('#fixture-order', el => el.textContent ?? ''), /چاپ فاکتور/);
    assert.deepEqual(errors, []);
  }));
}

test('seller order preview shows live titles and uses the fallback for a deleted product', () =>
  visit('/?panel=seller&tab=orders&seller&fixture-orders', 390, async page => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.waitForFunction(() =>
      document.body.innerText.includes('دستبند طلا ۱۸ عیار — ساده') &&
      document.body.innerText.includes('کالای سفارشی'));
    await clickText(page, 'دیدن جزئیات');
    await page.waitForFunction(() => document.body.innerText.includes('جزئیات کامل سفارش'));
    assert.doesNotMatch(await page.$eval('main', el => el.innerText), /حفظ حریم خصوصی|مقصد|گیرنده|تماس|نام خریدار|چاپ فاکتور/);
    assert.equal(await page.$('dialog[data-merchant-order] [data-order-invoice]'), null);
    assert.deepEqual(errors, []);
  }));

test('a follow-up link selects the matching order filter and the keyboard can return to all orders', () =>
  visit('/?panel=seller&tab=orders&work=follow-up&seller&fixture-orders', 390, async page => {
    const group = '[role="group"][aria-label="وضعیت سفارش"]';
    await page.waitForSelector(group, { timeout: 2500 });
    const filters = await page.$$(`${group} button`);
    assert.equal(filters.length, 2);
    assert.equal(await filters[1].evaluate(button => button.getAttribute('aria-pressed')), 'true');
    await filters[0].focus();
    await page.keyboard.press('Enter');
    assert.equal(await filters[0].evaluate(button => button.getAttribute('aria-pressed')), 'true');
    assert.equal(await filters[1].evaluate(button => button.getAttribute('aria-pressed')), 'false');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  }));
