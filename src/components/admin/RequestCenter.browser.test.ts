import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({entryPoint:'scripts/fixtures/catalog/admin-mobile.provider.tsx',inlineVazirmatn:true});
test('center keeps rejection reason on a mismatched receipt and refetches on decision', () =>
  visit('/admin?admin=super&supplier-edit&revision&section=approvals',390, async page => {
    await waitText(page, 'مقایسه و بررسی تغییر');
    await clickText(page, 'همهٔ صف‌ها و سوابق');
    await waitText(page, 'برداشت زودهنگام');
    const panel = 'section[aria-label="مرکز درخواست‌ها"]';
    await page.click(panel + ' li button');
    await waitText(page, 'challenge-31');
    for (const width of [390,1280]) {
      await page.setViewport({width,height:880});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      if (process.env.CENTER_SCREENSHOTS) {
        await page.evaluate(() => window.scrollTo(0,0));
        await page.screenshot({ path: process.env.CENTER_SCREENSHOTS + '/after-' + width + '.png' });
      }
    }
    await clickText(page,'رد درخواست');
    await page.type(panel + ' textarea','نیاز به اصلاح');
    await clickText(page,'ثبت رد درخواست');
    await waitText(page,'ثبت تصمیم تأیید نشد');
    assert.equal(await page.$eval(panel + ' textarea', el => (el as HTMLTextAreaElement).value),'نیاز به اصلاح');
    await clickText(page,'ثبت رد درخواست');
    await waitText(page,'رد درخواست ثبت شد');
    await waitText(page,'۲ درخواست نیازمند رسیدگی');
    assert.equal(await page.$(panel + ' textarea'),null);
  }));

test('super admin can follow a direct notification and return to inbox', () =>
  visit('/admin?admin=super&section=approvals&request=center%3Aearly%3Aearly-9',390,async page => {
    await waitText(page,'early-9');
    await clickText(page,'بازگشت به صندوق تأییدها');
    await waitText(page,'صندوق تأیید درخواست‌ها');
  }));
