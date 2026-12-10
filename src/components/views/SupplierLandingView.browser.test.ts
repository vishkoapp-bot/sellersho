import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
const loginMobile = '#supplier-sign-in-mobile';

for (const state of ['success', 'duplicate']) {
  test(`mobile supplier signup continues to OTP after ${state}`, () =>
    visit(`/become-supplier?supplier-signup=${state}`, 390, async page => {
      await fillInput(page, 'input[name="companyName"]', 'شرکت آزمایشی');
      await fillInput(page, 'input[name="phone"]', '۰۹۱۲۳۴۵۶۷۸۹');
      await page.click('#supplier-form input[type="checkbox"]');
      await page.click('#supplier-form button[type="submit"]');
      if (state === 'duplicate') {
        await waitText(page, 'این شماره موبایل قبلاً ثبت شده است');
        await clickText(page, 'ورود به پنل تأمین‌کننده', '#supplier-form button');
      }
      await page.waitForSelector(loginMobile, { visible: true });
      assert.equal(await page.$eval(loginMobile, input => (input as HTMLInputElement).value), '09123456789');
      assert.equal(await page.evaluate(() => sessionStorage.getItem('supplier:registered-mobile')), null);
      await page.click('form:has(#supplier-sign-in-mobile) button[type="submit"]');
      await page.waitForSelector('#supplier-sign-in-otp', { visible: true });
    }));
}
