import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
const storefront = '/store/batch-eight-store';
const timedDeals = '[data-testid="store-timed-deals"]';

test('seller schedules an amazing deal for a published product', () =>
  visit('/?panel=seller&tab=ads&seller&promotion-widget=seller', 430, async page => {
    const product = 'کالای اختصاصی پیشنهاد';
    await page.waitForSelector(`input[aria-label="انتخاب ${product}"]`, { visible: true });
    await page.click(`input[aria-label="انتخاب ${product}"]`);
    await fillInput(page, 'input[aria-label="عنوان بخش پیشنهاد ویژه"]', 'پیشنهاد محلی فروشگاه');
    await fillInput(page, 'input[aria-label="مدت پیشنهاد (ساعت)"]', '2');
    await fillInput(page, `input[aria-label="درصد تخفیف ${product}"]`, '15');
    await clickText(page, 'ذخیره پیشنهاد ویژه');
    await page.waitForFunction(() => document.body.innerText.includes('تنظیمات ذخیره‌شده: پیشنهاد محلی فروشگاه'));
    assert.equal(await page.$eval(`input[aria-label="درصد تخفیف ${product}"]`, input => input.value), '15');
  }));

test('an active timed deal renders its selected product beyond the first catalogue page', () =>
  visit(`${storefront}?template=modern&promotion-widget=active`, 430, async page => {
    await page.waitForSelector(timedDeals, { visible: true });
    const content = await page.$eval(timedDeals, section => section.textContent ?? '');
    assert.match(content, /پیشنهاد محلی فروشگاه/);
    assert.match(content, /کالای اختصاصی پیشنهاد/);
    assert.match(content, /۱۳۵[٬,]۰۰۰/);
    assert.match(content, /[۰-۹]{2}:[۰-۹]{2}:[۰-۹]{2}/);
    assert.equal(await page.$eval('#products', products => products.textContent?.includes('کالای اختصاصی پیشنهاد')), false);
  }));

test('an expired timed deal is omitted from the storefront', () =>
  visit(`${storefront}?template=modern&promotion-widget=expired`, 430, async page => {
    await page.waitForSelector('#products [data-testid="product-item"]', { visible: true });
    assert.equal(await page.$(timedDeals), null);
    assert.equal(await page.evaluate(() => document.body.innerText.includes('پیشنهاد محلی فروشگاه')), false);
  }));

test('shopping cart quotes a seller coupon and clears the saving when the code changes', () =>
  visit(`${storefront}?template=modern&pdp-flow&promotion-checkout&access-fixture-role=customer&access-fixture-caps=customer`, 430, async page => {
    await page.waitForSelector('#products button[aria-label^="انتخاب مدل"]', { visible: true });
    await page.click('#products button[aria-label^="انتخاب مدل"]');
    await clickText(page, 'سبز', '.fashion-pdp button');
    await page.click('.fashion-pdp button[title="افزودن کالا به سبد خرید"]');
    await clickText(page, 'ادامه به نشانی و ارسال');
    await fillInput(page, '#checkout-discount-code', 'save10');
    await clickText(page, 'اعمال کد');
    await page.waitForSelector('[data-testid="checkout-coupon-saving"]', { visible: true });
    await fillInput(page, '#checkout-discount-code', 'USED');
    await page.waitForSelector('[data-testid="checkout-coupon-saving"]', { hidden: true });
    await clickText(page, 'اعمال کد');
    await page.waitForFunction(() => document.body.innerText.includes('سقف استفادهٔ حساب شما از این کد تخفیف پر شده است.'));
  }));
