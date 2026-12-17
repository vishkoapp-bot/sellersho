import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
const loginMobile = '#supplier-sign-in-mobile';

for (const state of ['success', 'duplicate', 'stale']) {
  test(`mobile supplier signup continues to OTP after ${state}`, () =>
    visit(`/become-supplier?supplier-signup=${state}`, 390, async page => {
      await fillInput(page, 'input[name="companyName"]', 'شرکت آزمایشی');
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
        await clickText(page, 'ورود به پنل تأمین‌کننده', '#supplier-form button');
      }
      await page.waitForSelector(loginMobile, { visible: true });
      assert.equal(await page.$eval(loginMobile, input => (input as HTMLInputElement).value), '09123456789');
      assert.equal(await page.evaluate(() => sessionStorage.getItem('supplier:registered-mobile')), null);
      if (state === 'duplicate') await page.click('form:has(#supplier-sign-in-mobile) button[type="submit"]');
      await page.waitForSelector('#supplier-sign-in-otp', { visible: true });
    }));
}
