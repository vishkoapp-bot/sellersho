import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
const loginMobile = '#supplier-sign-in-mobile';
const signup = '#supplier-form button[type="submit"]';
const code = '#supplier-sign-in-otp';

for (const initialRole of ['seller', 'customer'] as const) {
  test(`${initialRole} adds supplier access and keeps the existing account`, () =>
    visit(`/become-supplier?multi-role&access-fixture-role=${initialRole}&access-fixture-caps=${initialRole}#supplier-form`, 360, async page => {
      await page.waitForSelector('#supplier-form input[type="checkbox"]:enabled');
      assert.equal(await page.$('#supplier-form input[name="phone"]'), null);
      assert.ok(await page.$(signup + ':disabled'));
      await fillInput(page, 'input[name="companyName"]', 'شرکت آزمایشی');
      await fillInput(page, 'input[name="managerName"]', 'مالک نمونه');
      await fillInput(page, 'input[name="email"]', 'owner@example.test');
      await fillInput(page, 'input[name="warehouseCity"]', 'تهران');
      await page.click('#supplier-form input[type="checkbox"]');
      await page.click(signup);
      await page.waitForSelector('[data-panel-workspace="supplier"]', { visible: true });
      const current = await page.evaluate(() => JSON.parse(localStorage.getItem('drup_current_user')!));
      assert.equal(current.role, initialRole);
      assert.deepEqual(current.capabilities, [initialRole, 'supplier']);
      assert.equal(await page.$(code), null);
    }));
}

test('a guest verifies an existing seller number and returns to the same supplier form', () =>
  visit('/become-supplier?multi-role&supplier-signup=duplicate&fixture-otp-wire&access-fixture-role=seller&access-fixture-caps=seller&access-fixture-otp#supplier-form', 360, async page => {
    await fillInput(page, 'input[name="companyName"]', 'شرکت آزمایشی');
    await fillInput(page, 'input[name="managerName"]', 'مالک نمونه');
    await fillInput(page, 'input[name="email"]', 'owner@example.test');
    await fillInput(page, 'input[name="warehouseCity"]', 'تهران');
    await fillInput(page, 'input[name="phone"]', '09123456789');
    await page.waitForSelector('#supplier-form input[type="checkbox"]:enabled');
    await page.click('#supplier-form input[type="checkbox"]');
    await page.click(signup);
    await waitText(page, 'این شماره موبایل قبلاً ثبت شده است');
    await page.click(signup);
    await fillInput(page, code, '1234');
    await page.click(signup);
    await waitText(page, 'افزودن نقش تأمین‌کننده');
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[name="companyName"]')?.value === 'شرکت آزمایشی');
    await page.click('#supplier-form input[type="checkbox"]');
    await page.click(signup);
    await page.waitForSelector('[data-panel-workspace="supplier"]', { visible: true });
  }));

test('supplier sees progress during a slow SMS send and one registration despite repeated submits', () =>
  visit('/become-supplier?supplier-signup=success&fixture-otp-wire#supplier-form', 360, async page => {
    await fillInput(page, 'input[name="companyName"]', 'شرکت آزمایشی');
    await fillInput(page, 'input[name="managerName"]', 'مالک نمونه');
    await fillInput(page, 'input[name="email"]', 'owner@example.test');
    await fillInput(page, 'input[name="warehouseCity"]', 'تهران');
    await fillInput(page, 'input[name="phone"]', '۰۹۱۲۳۴۵۶۷۸۹');
    await page.waitForSelector('#supplier-form input[type="checkbox"]:enabled');
    await page.click('#supplier-form input[type="checkbox"]');
    await page.evaluate(() => {
      const base = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const result = await base(input, init);
        if (String(input).endsWith('/auth/otp/send')) {
          await new Promise<void>(resolve => { (window as any).finishSend = resolve; });
        }
        return result;
      };
    });
    await page.click(signup);
    await page.waitForFunction(() => !!(window as any).finishSend);
    const login = 'form:has(#supplier-sign-in-mobile)';
    await page.$eval(login, form => (form as HTMLFormElement).requestSubmit());
    assert.match(await page.$eval(login + ' button[type="submit"]:disabled', e => e.textContent ?? ''), /پیامک/);
    await page.evaluate(() => (window as any).finishSend());
    await page.waitForSelector(code, { visible: true });
    assert.match(await page.$eval('form:has(#supplier-sign-in-otp)', e => e.innerText), /حساب تأمین‌کننده ثبت شد/);
    assert.deepEqual(await page.evaluate(() => {
      const f = (window as any).batch8Fixture;
      return [f.supplierSignupRequests, f.supplierSignupMessages];
    }), [1, 1]);
  }));

for (const state of ['duplicate', 'response-lost', 'older'] as const) {
  test(`supplier signup recovers from ${state} with one SMS request at a time and no second registration`, () =>
    visit(`/become-supplier?supplier-signup=${state}&fixture-otp-wire#supplier-form`, 360, async page => {
      await fillInput(page, 'input[name="companyName"]', 'شرکت آزمایشی');
      await fillInput(page, 'input[name="managerName"]', 'مالک نمونه');
      await fillInput(page, 'input[name="email"]', 'owner@example.test');
      await fillInput(page, 'input[name="warehouseCity"]', 'تهران');
      await fillInput(page, 'input[name="phone"]', '۰۹۱۲۳۴۵۶۷۸۹');
      await page.waitForSelector('#supplier-form input[type="checkbox"]:enabled');
      await page.click('#supplier-form input[type="checkbox"]');
      const counters = () => page.evaluate(() => {
        const f = (window as any).batch8Fixture;
        return [f.supplierSignupRequests, f.supplierSignupMessages];
      });
      await page.evaluate(scenario => {
        if (scenario === 'older') {
          Object.defineProperty(AbortSignal, 'timeout', { value: undefined });
          Object.defineProperty(AbortSignal, 'any', { value: undefined });
        }
        if (scenario === 'response-lost') {
          const base = window.fetch.bind(window);
          let lost = false;
          window.fetch = async (input, init) => {
            const response = await base(input, init);
            if (!lost && String(input).endsWith('/auth/otp/send')) {
              lost = true;
              throw new TypeError('Fixture lost the response');
            }
            return response;
          };
        }
      }, state);
      await page.click(signup);
      if (state === 'duplicate') {
        await waitText(page, 'این شماره موبایل قبلاً ثبت شده است');
        assert.deepEqual(await counters(), [1, 0]);
        assert.match(await page.$eval(signup, el => el.innerText), /دریافت کد ورود برای همین شماره/);
        await page.click(signup);
      }
      await page.waitForSelector(code, { visible: true, timeout: 4000 });
      assert.deepEqual(await counters(), [1, 1]);
      assert.equal(await page.$eval(code, el => document.activeElement === el), true);
      if (state !== 'response-lost') return;
      await waitText(page, 'اگر پیامک را دریافت کرده‌اید، همان کد را وارد کنید.');
      assert.doesNotMatch(await page.$eval('body', el => el.innerText), /ثبت‌نام انجام شد. کد پیامکی را وارد کنید/);
      const resend = 'button[aria-label="ارسال مجدد کد"]';
      assert.equal(await page.$(resend + ':enabled'), null);
      await page.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 31_000;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForSelector(resend + ':enabled', { timeout: 2000 });
      assert.deepEqual(await counters(), [1, 1]);
      assert.ok(await page.$(code + ':enabled'));
      await page.click(resend);
      await page.waitForFunction(() => (window as any).batch8Fixture.supplierSignupMessages === 2);
      await page.waitForSelector('form[aria-busy="false"] #supplier-sign-in-otp');
      assert.deepEqual(await counters(), [1, 2]);
      assert.doesNotMatch(await page.$eval('form', e => e.innerText), /اگر پیامک را دریافت/);
    }));
}

for (const state of ['success', 'duplicate', 'stale']) {
  test(`mobile supplier signup continues to OTP after ${state}`, () =>
    visit(`/become-supplier?supplier-signup=${state}`, 390, async page => {
      await fillInput(page, 'input[name="companyName"]', 'شرکت آزمایشی');
      await fillInput(page, 'input[name="managerName"]', 'مالک نمونه');
      await fillInput(page, 'input[name="email"]', 'owner@example.test');
      await fillInput(page, 'input[name="warehouseCity"]', 'تهران');
      await fillInput(page, 'input[name="phone"]', '۰۹۱۲۳۴۵۶۷۸۹');
      const checkbox = '#supplier-form input[type="checkbox"]';
      const submit = '#supplier-form button[type="submit"]';
      await page.waitForSelector(`${checkbox}:enabled`);
      await page.click(checkbox);
      if (state === 'stale') await page.evaluate(() => { (window as any).batch8Fixture.activeSupplierContractVersion = 3; });
      await page.click(submit);
      if (state === 'stale') {
        await page.waitForFunction(() => document.querySelector('#supplier-form details p')?.textContent?.includes('متن تازه قرارداد تأمین‌کننده'), { timeout: 5000 });
        assert.equal(await page.$eval(checkbox, input => (input as HTMLInputElement).checked), false);
        assert.equal(await page.$eval('input[name="companyName"]', input => (input as HTMLInputElement).value), 'شرکت آزمایشی');
        await page.click(checkbox);
        await page.click(submit);
      }
      if (state === 'duplicate') {
        await waitText(page, 'این شماره موبایل قبلاً ثبت شده است');
        await clickText(page, 'ثبت‌نام با شمارهٔ دیگر', '#supplier-form button');
        assert.equal(await page.$eval(checkbox, input => (input as HTMLInputElement).checked), false);
        assert.equal(await page.$eval('input[name="companyName"]', input => (input as HTMLInputElement).value), 'شرکت آزمایشی');
        await fillInput(page, 'input[name="phone"]', '۰۹۱۲۳۴۵۶۷۸۹');
        await clickText(page, 'ورود به پنل تأمین‌کننده', '#supplier-form button');
      }
      await page.waitForSelector(loginMobile, { visible: true });
      assert.equal(await page.$eval(loginMobile, input => (input as HTMLInputElement).value), '09123456789');
      assert.equal(await page.evaluate(() => sessionStorage.getItem('supplier:registered-mobile')), null);
      if (state === 'duplicate') await page.click('form:has(#supplier-sign-in-mobile) button[type="submit"]');
      await page.waitForSelector('#supplier-sign-in-otp', { visible: true });
    }));
}
