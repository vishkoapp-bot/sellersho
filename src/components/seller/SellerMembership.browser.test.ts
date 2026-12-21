import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true, extraStyles: ['/src/components/views/partner-campaign.css'], paidSellerPlans: true });
const writes = (page:Page) => page.evaluate(() => (window as any).membershipWrites as Record<string, unknown>[]);
async function fits(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => {
    return [document.documentElement, ...document.querySelectorAll('dialog[open]')].some(element => element.scrollWidth > element.clientWidth + 1);
  }), false, name);
  if (process.env.MEMBERSHIP_SHOTS) {
    const path = `${process.env.MEMBERSHIP_SHOTS}/${name}.png` as const;
    if (name.startsWith('offers')) await (await page.$('#plans'))!.screenshot({path});
    else await page.screenshot({path});
  }
}

test('membership, plan limits and annual terms are available in the seller dashboard on mobile', () =>
  visit('/?panel=seller&seller&tab=subscription&membership', 360, async page => {
    await waitText(page, 'اشتراک فعلی: طلایی');
    await waitText(page, '۲۷ از ۱٬۰۰۰');
    await waitText(page, 'فقط سالانه');
    await fits(page, 'plan');
    await page.click('[data-plan="platinum"]');
    await waitText(page,'تأیید طرح پلاتینیوم');
    await waitText(page,'۱۴٬۹۰۰٬۰۰۰ تومان');
    await fits(page, 'confirm');
    await clickText(page,'انصراف','dialog button');
    assert.deepEqual(await writes(page), []);
  }));

test('domain instructions and the seller seal form accept only the two values for this shop', () =>
  visit('/?panel=seller&tab=store-setup&seller&membership', 390, async page => {
    await clickText(page, 'دامنهٔ اختصاصی و HTTPS', 'summary');
    await waitText(page, '203.0.113.8');
    await waitText(page, 'shop.example.com');
    // Another shop already occupies the second slot. The older account
    // response says 1, but the newer domain list covers both stores.
    assert.match(await page.$eval('main', el => el.innerText), /دامنه‌های حساب · ۲ از ۲/);
    await waitText(page, 'ظرفیت دامنه‌های حساب تکمیل شده است.');
    assert.equal(await page.$('input[placeholder="shop.example.com"]'), null);
    assert.doesNotMatch(await page.$eval('main', el => el.innerText), /other\.example\.com/);
    await clickText(page, 'نشان سلرشو و اینماد','summary');
    await page.waitForSelector('[name="enamadId"]');
    assert.deepEqual(await page.$$eval('[aria-label="نشان‌های اعتماد"] option', opts => opts.map(el => el.textContent)), ['shop.example.com']);
    await fillInput(page, 'input[name="enamadId"]', '۱۲۳۴۵۶');
    await fillInput(page, 'input[name="sealCode"]', '<script>1234</script>');
    await clickText(page,'ارسال اینماد برای بررسی');
    await waitText(page,'پیوند یا کد HTML پذیرفته نمی‌شود.');
    assert.deepEqual(await writes(page), []);
    await fillInput(page, 'input[name="sealCode"]', 'ABCD1234567');
    await clickText(page,'ارسال اینماد برای بررسی');
    await waitText(page,'تغییرات نشان‌ها ذخیره شد.');
    assert.deepEqual(await writes(page), [{action:'submit',revision:0,domain:'shop.example.com',enamadId:'123456',code:'ABCD1234567'}]);
    await fits(page, 'owner');
  }));

test('domain refresh checks shared capacity again and fails closed if the profile is unavailable', () =>
  visit('/?panel=seller&tab=store-setup&seller&membership', 360, async page => {
    await clickText(page, 'دامنهٔ اختصاصی و HTTPS', 'summary');
    await waitText(page, 'ظرفیت دامنه‌های حساب تکمیل شده است.');
    const field = 'input[placeholder="shop.example.com"]';
    assert.equal(await page.$(field), null);

    // Another shop releases its domain while this session is open.
    await page.evaluate(() => {
      const fixture = (window as any).membershipDomains;
      fixture.otherStatus = 'disabled';
      fixture.profileUnavailable = true;
    });
    await clickText(page, 'به‌روزرسانی دامنه‌ها', 'details button:enabled');
    const warning = 'دریافت ظرفیت حساب انجام نشد.';
    await page.waitForFunction(text => document.body.innerText.includes(text), { timeout: 5000 }, warning);
    assert.equal(await page.$(field + ':enabled'), null);
    await page.evaluate(() => { (window as any).membershipDomains.profileUnavailable = false; });
    await clickText(page, 'به‌روزرسانی دامنه‌ها', 'details button:enabled');
    await waitText(page, 'دامنه‌های حساب · ۱ از ۲');
    await page.waitForSelector(field + ':enabled', {visible: true});
    assert.doesNotMatch(await page.$eval('main', el => el.innerText), /ظرفیت دامنه‌های حساب تکمیل شده|other\.example\.com/);
    await fits(page, 'domain-available');
    assert.deepEqual(await writes(page), []);
  }));

test('admin reviews the official seal before approval and separately confirms the platform badge', () =>
  visit('/admin?admin=super&section=stores&membership', 360, async page => {
    const opener = 'button[aria-label="مشاهده پرونده ویترین نمونه"]';
    await page.waitForSelector(opener);
    await page.click(opener);
    const group = '[aria-label="نشان‌های اعتماد"]';
    await page.waitForSelector(group+' a');
    assert.equal(await page.$eval(group+' a', el => new URL((el as HTMLAnchorElement).href).origin),'https://trustseal.enamad.ir');
    await clickText(page,'تأیید اینماد',group+' button');
    assert.deepEqual(await writes(page), []);
    await page.click(group+' input[type=checkbox]');
    await clickText(page,'تأیید اینماد',group+' button');
    await waitText(page,'تغییرات نشان‌ها ذخیره شد.');
    await clickText(page,'اعطای نشان سلرشو',group+' button');
    await clickText(page,'تأیید',group+' button');
    await waitText(page,'برداشتن نشان');
    assert.deepEqual(await writes(page),[{action:'approve',revision:0},{action:'verify',revision:1}]);
    await fits(page, 'verify');
  }));

test('admin plan editing converts Persian digits and commits only after confirmation', () =>
  visit('/admin?admin=super&section=campaigns&membership', 390, async page => {
    await page.waitForSelector('[aria-label="ویرایش طرح برنز"]');
    await page.click('[aria-label="ویرایش طرح برنز"]');
    await fillInput(page,'dialog input[name=price]','۲۵۰٬۰۰۰');
    await clickText(page,'مرور تغییرات');
    await waitText(page,'تأیید و انتشار تغییرات');
    await fits(page, 'price');
    assert.deepEqual(await writes(page),[]);
    await clickText(page,'تأیید و انتشار تغییرات');
    await waitText(page,'۲۵۰٬۰۰۰ تومان ماهانه');
    const requests = await writes(page);
    assert.equal(requests.length,1);
    assert.equal(requests[0].price,250000);
    assert.equal(requests[0].id,'bronze');
  }));

test('public landing matches all five plans without overflow on small and large screens', () =>
  visit('/become-seller?membership', 1440, async page => {
    await page.waitForSelector('.partner-plans li:nth-child(5)');
    const labels = await page.$$eval('.partner-plans h3', els => els.map(el=>el.textContent));
    assert.deepEqual(labels, ['پایه','برنز','نقره‌ای','طلایی','پلاتینیوم']);
    assert.match(await page.$eval('.partner-plans li:last-child', el => el.textContent ?? ''), /حوزه‌های فروش نامحدود/);
    assert.equal(await page.$('#plans [role=status]'), null);
    for (const width of [1920, 1440, 1280, 1024, 768, 390, 360, 320]) {
      await page.setViewport({width,height:800});
      await page.$eval('#plans', el => el.scrollIntoView({block:'start'}));
      await fits(page, 'offers'+width);
    }
  }));

test('enabled public offers can retry and still exclude unpublished plans', () =>
  visit('/become-seller?campaign-offers=retry', 390, async page => {
    await waitText(page, '۳۷ کالا');
    assert.equal(await page.$('#plans li'), null);
    await clickText(page, 'تلاش دوباره', '#plans button');
    await waitText(page, 'اشتراک منتشرشده');
    assert.equal(await page.$$eval('#plans li', plans => plans.length), 1);
    assert.doesNotMatch(await page.$eval('#plans', plans => plans.textContent ?? ''), /اشتراک خصوصی/);
  }));
