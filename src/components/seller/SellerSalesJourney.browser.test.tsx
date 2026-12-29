import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ entryPoint: 'scripts/fixtures/catalog/seller-sales.provider.tsx' });

test('seller searches older orders by Persian digits and sees the postal number and actual shipment status', () =>
  visit('/?panel=seller&tab=orders&seller', 360, async page => {
    await waitText(page, 'ORDER-101');
    assert.doesNotMatch(await page.$eval('main', element => element.innerText), /در حال آماده‌سازی در انبار|کد رهگیری پستی/);
    await fillInput(page, '[aria-label="جستجوی سفارش‌ها"]', 'order-۱۰۰');
    await clickText(page, 'جستجو');
    await waitText(page, 'ORDER-100');
    assert.doesNotMatch(await page.$eval('main', element => element.innerText), /ORDER-101/);
    await waitText(page, '1234567890');
    assert.equal(await page.$eval('.shop-order-list .shop-columns', el => getComputedStyle(el).display), 'none');
    await page.click('.shop-order-heading h3 button');
    await waitText(page, 'جزئیات کامل سفارش');
    await page.goBack();
    await page.waitForFunction(() => !document.body.innerText.includes('جزئیات کامل سفارش'));
    await waitText(page, 'ORDER-100');
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'orders');
    await page.goForward();
    await waitText(page, 'جزئیات کامل سفارش');
    assert.doesNotMatch(await page.$eval('main', element => element.innerText), /پردازش انبار/);
    assert.doesNotMatch(await page.$eval('dialog[open]', el => el.innerText), /گیرنده|تماس|مقصد|تهران|چاپ|TRK-/i);
    assert.equal(await page.$('[data-order-invoice]'), null);
    await clickText(page, 'رهگیری');
    await waitText(page, 'پست نمونه');
    await waitText(page, 'در مسیر تحویل');
    assert.doesNotMatch(await page.$eval('dialog[open]', el => el.innerText), /تهران|TRK-/i);
    assert.equal(await page.$$eval('dialog[open] dt', fields => fields.some(el => el.textContent === 'گیرنده')), false);
    assert.equal(await page.$('dialog .tracking-search'), null);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360));
  }));

test('seller copies the displayed short tracking code without losing the raw order reference', () =>
  visit('/?panel=seller&tab=orders&seller', 390, async page => {
    await waitText(page, 'ORDER-101');
    assert.equal(await page.$eval('.shop-order-route bdi', el => el.textContent), '101');
    assert.doesNotMatch(await page.$eval('main', el => el.innerText), /مقصد|تهران|TRK-/i);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { async writeText(value: string) { document.body.dataset.copied = value; } },
    }));
    await page.click('.shop-order-heading h3 button');
    await page.waitForSelector('dialog[open] [aria-label="کپی کد پیگیری"]');
    await page.click('dialog[open] [aria-label="کپی کد پیگیری"]');
    assert.equal(await page.evaluate(() => document.body.dataset.copied), '101');
    assert.doesNotMatch(await page.$eval('dialog[open]', el => el.innerText), /TRK-|چاپ|گیرنده|تهران/i);
  }));

test('seller can retry loading older orders without losing current results', () =>
  visit('/?panel=seller&tab=orders&seller', 360, async page => {
    await clickText(page, 'بارگذاری سفارش‌های قدیمی‌تر');
    await waitText(page, 'دریافت صفحهٔ سفارش‌ها انجام نشد.');
    await waitText(page, 'ORDER-101');
    await clickText(page, 'تلاش دوباره');
    await waitText(page, 'ORDER-100');
    await waitText(page, 'ORDER-101');
    assert.equal(await page.evaluate(() => Array.from(document.querySelectorAll('article h3')).filter(node => node.textContent?.includes('ORDER-101')).length), 1);
  }));

test('seller can track a shipped return, retry older pages and search by return code', () =>
  visit('/?panel=seller&tab=returns&seller', 360, async page => {
    await waitText(page, 'RET-101');
    await waitText(page, 'در مسیر مرجوعی');
    await waitText(page, '987654321');
    await waitText(page, 'کیف آزمایشی');
    await clickText(page, 'بارگذاری مرجوعی‌های قدیمی‌تر');
    await waitText(page, 'دریافت صفحهٔ مرجوعی‌ها انجام نشد.');
    await waitText(page, 'RET-101');
    await clickText(page, 'تلاش دوباره');
    await waitText(page, 'RET-100');
    await fillInput(page, '[aria-label="جستجوی مرجوعی‌ها"]', 'RET-۱۰۰');
    await clickText(page, 'جستجو');
    await page.waitForFunction(() => !document.body.innerText.includes('RET-101'));
    await clickText(page, 'جزئیات بازپرداخت و هزینهٔ مرجوعی', 'summary');
    await waitText(page, 'واریز خالص به کیف پول مشتری');
    await clickText(page, 'پشتیبانی مرجوعی');
    await page.waitForSelector('dialog[open] textarea');
    await page.type('dialog[open] textarea', 'پیگیری بازپرداخت');
    await clickText(page, 'فرستادن پیام');
    await waitText(page, 'TICKET-101');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360));
  }));
