import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText, fillInput } from '../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
const productPath = '/product/batch8-product-0?pdp-flow&spnc=PDP-STONE';
const addressDialog = 'dialog[open]';
const savedAddress = {
  id: 'existing-address',
  receiverFullName: 'تحویل‌گیرنده نمونه',
  receiverPhone: '09120000000',
  provinceName: 'قم',
  cityName: 'قم',
  postalCode: '3712345678',
  addressDetail: 'خیابان نمونه، پلاک ۳',
  isDefault: true,
};

async function stubAddresses(page: Page, empty = false) {
  await page.evaluate(({ empty, savedAddress }) => {
    const fetchDefault = window.fetch.bind(window);
    const fixture = {
      reads: 0,
      saved: [] as Array<Partial<typeof savedAddress>>,
      cityRequests: [] as string[],
      releaseFirstCity: undefined as (() => void) | undefined,
    };
    (window as any).buyNowFixture = fixture;
    window.fetch = async (input, init) => {
      const { pathname, searchParams } = new URL(String(input), location.origin);
      if (pathname === '/api/v1/customer/addresses') {
        if (init?.method === 'POST') {
          fixture.saved.push(JSON.parse(String(init.body)));
          return Response.json({ success: true, id: 'saved-address' }, { status: 201 });
        }
        fixture.reads += 1;
        const addresses = empty
          ? fixture.saved.map(form => ({ ...form, id: 'saved-address' }))
          : [savedAddress];
        return Response.json({ addresses });
      }
      if (pathname === '/api/v1/geo/provinces') {
        return Response.json({ available: true, provinces: [{ code: 1, name: 'تهران' }, { code: 2, name: 'قم' }] });
      }
      if (pathname === '/api/v1/geo/cities') {
        const province = searchParams.get('province') ?? '';
        fixture.cityRequests.push(province);
        if (province === '1') {
          await new Promise<void>(resolve => { fixture.releaseFirstCity = resolve; });
          return Response.json({ available: true, cities: [{ code: 101, name: 'پردیس' }] });
        }
        return Response.json({ available: true, cities: [{ code: 202, name: 'قم' }] });
      }
      return fetchDefault(input, init);
    };
  }, { empty, savedAddress });
}

async function signInForBuyNow(page: Page) {
  const otpDialog = '[role="dialog"]';
  await fillInput(page, `${otpDialog} [name="mobile"]`, savedAddress.receiverPhone);
  await clickText(page, 'دریافت کد تأیید', `${otpDialog} button`);
  await fillInput(page, `${otpDialog} [name="one-time-code"]`, '1234');
  await clickText(page, 'تأیید و ورود', `${otpDialog} button`);
  await page.waitForFunction(() => (window as any).batch8Fixture.state().userId === 'fixture-user', { timeout: 5000 });
}

test('mobile buy now resumes the exact model and quantity after OTP', async () => {
  await visit(productPath, 390, async page => {
    await stubAddresses(page);
    await page.waitForSelector('.central-pdp-secondary', { visible: true });
    await page.click('.central-pdp-stepper button[aria-label="افزایش تعداد"]');
    await page.click('.central-pdp-secondary');
    await signInForBuyNow(page);
    await page.waitForFunction(({ addressDialog, recipient }) => {
      const text = document.querySelector(addressDialog)?.textContent || '';
      return text.includes(recipient) && text.includes('سنگی') && text.includes('تعداد: ۳');
    }, { timeout: 7000 }, { addressDialog, recipient: savedAddress.receiverFullName });
    assert.equal(await page.evaluate(() => (window as any).buyNowFixture.reads), 1);
    await clickText(page, 'ادامه و خرید با این آدرس', `${addressDialog} button`);
    await page.waitForFunction(() => document.getElementById('cart-drawer-title')?.textContent === 'تکمیل سفارش');
    assert.equal(await page.$eval('#cart-checkout-address', input => (input as HTMLInputElement).value), savedAddress.addressDetail);
    assert.match(await page.$eval('[aria-labelledby="cart-drawer-title"]', drawer => drawer.textContent ?? ''), /۳ عدد · خرید فوری/);
  });
});

test('storefront buy now stays in the same storefront when the customer also has admin access', async () => {
  const storefront = '/store/batch-eight-store';
  await visit(storefront + productPath + '&access-fixture-role=admin&access-fixture-caps=customer,admin&access-fixture-otp=1', 390, async page => {
    await stubAddresses(page);
    const buyButton = 'button[title="خرید فوری بدون سبد خرید"]';
    await page.waitForSelector(buyButton, { visible: true });
    await page.click(buyButton);
    await signInForBuyNow(page);
    await page.waitForFunction(recipient => document.body.innerText.includes(recipient), { timeout: 7000 }, savedAddress.receiverFullName);
    assert.ok(new URL(page.url()).pathname.startsWith(storefront + '/product/'));
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.state().storeSlug), 'batch-eight-store');
    assert.equal(await page.evaluate(() => (window as any).buyNowFixture.reads), 1);
    await clickText(page, 'ادامه و خرید با این آدرس');
    await page.waitForSelector('#cart-checkout-address');
    assert.equal(await page.$eval('#cart-checkout-address', input => (input as HTMLInputElement).value), savedAddress.addressDetail);
  });
});

test('address creation ignores a city list returned for the previous province', async () => {
  await visit(productPath + '&access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
    await stubAddresses(page, true);
    await page.waitForFunction(() => (window as any).batch8Fixture.state().userId === 'fixture-user');
    await page.waitForSelector('.central-pdp-secondary', { visible: true });
    await page.click('.central-pdp-secondary');
    await clickText(page, 'افزودن آدرس جدید', `${addressDialog} button`);
    const province = `${addressDialog} select[id$="-province"]`;
    const city = `${addressDialog} select[id$="-city"]`;
    await page.waitForSelector(`${province} option[value="1"]`);
    await page.select(province, '1');
    await page.waitForFunction(() => Boolean((window as any).buyNowFixture.releaseFirstCity));
    await page.select(province, '2');
    await page.waitForSelector(`${city} option[value="202"]`);
    await page.evaluate(async () => {
      (window as any).buyNowFixture.releaseFirstCity();
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    assert.deepEqual(await page.$$eval(`${city} option`, options => options.map(option => (option as HTMLOptionElement).value)), ['', '202']);
    await page.select(city, '202');
    await fillInput(page, `${addressDialog} [id$="-recipient"]`, savedAddress.receiverFullName);
    await fillInput(page, `${addressDialog} [id$="-phone"]`, savedAddress.receiverPhone);
    await fillInput(page, `${addressDialog} [id$="-postal"]`, savedAddress.postalCode);
    await page.type(`${addressDialog} textarea[id$="-address"]`, savedAddress.addressDetail);
    await clickText(page, 'ذخیره آدرس و انتخاب آن', `${addressDialog} button`);
    await page.waitForSelector(`${addressDialog} button[aria-pressed="true"]`);
    assert.deepEqual(await page.evaluate(() => (window as any).buyNowFixture.saved.map(({ provinceName, cityName }: typeof savedAddress) => [provinceName, cityName])), [['قم', 'قم']]);
    await clickText(page, 'ادامه و خرید با این آدرس', `${addressDialog} button`);
    await page.waitForFunction(() => (document.getElementById('cart-checkout-address') as HTMLInputElement)?.value === 'خیابان نمونه، پلاک ۳');
  });
});
