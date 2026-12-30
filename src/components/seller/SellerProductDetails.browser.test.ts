import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true });
const slug = 'batch-eight-store';
const dialog = 'dialog[open]:has(.seller-detail-head)';

for (const width of [390, 1440]) {
  test(`seller inspects a candidate, retries, changes photos and models without saving at ${width}`, () =>
    visit('/?panel=seller&seller&tab=catalog&drp3132=picker&inspect-product&fail-first', width, async page => {
      await page.locator('button[aria-label="همهٔ کالاها"]').click();
      const link = '.seller-inspect-row .seller-inspect[aria-label*="اسپیکر"]';
      await page.waitForSelector(link);
      await page.$eval(link, el => el.scrollIntoView({ block: 'center' }));
      // The product image and the title open the same inspection dialog.
      const photoBox = await page.$eval(link, el => {
        const rect = el.closest('.seller-inspect-row')!.querySelector('img')!.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      await page.mouse.click(photoBox.x, photoBox.y);
      await waitText(page, 'جزئیات این کالا دریافت نشد.');
      await page.click(dialog + ' [role=alert] button');
      await waitText(page, '۱۲ ماه ضمانت');
      const facts = await page.$eval(dialog, d => (d as HTMLElement).innerText);
      assert.match(facts, /۲۰ وات/);
      assert.doesNotMatch(facts, /۶۳۸٬۵۹۸|638598|سهم پلتفرم/);
      assert.equal(await page.$eval(dialog, d => d.scrollWidth > d.clientWidth), false);
      const photo = dialog + ' .seller-detail-media > img';
      const first = await page.$eval(photo, n => n.getAttribute('src'));
      await page.click(dialog + ' button[aria-label="تصویر ۲"]');
      await page.waitForFunction((q, src) => document.querySelector(q)?.getAttribute('src') !== src, {}, photo, first);
      await page.select(dialog + ' select', 'm1');
      await waitText(page, '۴۱۰ گرم');
      assert.equal(await page.$eval(dialog + ' [role=status]', p => p.textContent), 'به‌زودی');
      await page.keyboard.press('Escape');
      await page.waitForSelector(dialog, { hidden: true });
      assert.equal(await page.evaluate(q => document.activeElement?.matches(q), link), true);
      assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.productsPuts), []);
    }));

  test(`choose variants in a draft before saving at ${width}`, () =>
    visit('/?panel=seller&seller&tab=catalog&drp3132=picker&inspect-product&choose-models', width, async page => {
      await page.locator('button[aria-label="همهٔ کالاها"]').click();
      await page.locator('button[aria-label^="افزودن به ویترین، اسپیکر"]').click();
      const picker = dialog + ' .seller-variant-pick';
      const apply = picker + ' > button';
      await page.waitForSelector(apply);
      assert.equal(await page.$$eval(picker + ' input:checked', inputs => inputs.length), 2);
      await page.click(picker + ' div button');
      assert.equal(await page.$eval(apply, el => el.matches(':disabled')), true);
      await page.click(picker + ' label:first-child input');
      assert.equal(await page.$eval(dialog, d => d.scrollWidth > d.clientWidth), false);
      await page.click(apply);
      await page.waitForSelector(dialog, { hidden: true });
      assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.productsPuts), []);
      await page.locator('.seller-inspect-row .seller-inspect[aria-label*="اسپیکر"]').click();
      await page.waitForSelector(apply);
      assert.equal(await page.$$eval(picker + ' input:checked', inputs => inputs.length), 1);
      await page.keyboard.press('Escape');
      await page.waitForSelector(dialog, { hidden: true });
      await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'تأیید و ذخیره')!.click());
      await page.waitForFunction(() => (window as any).batch8Fixture.productsPuts.length === 1);
      assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.selectedVariantIds), { 'drp32-speaker': ['m0'] });
    }));

  test(`saved product inspection requests the current store at ${width}`, () =>
    visit('/?panel=seller&seller&tab=catalog&drp3132=topics&three-saved&inspect-product', width, async page => {
      const selector = '.seller-stock-line .seller-inspect';
      await page.waitForSelector(selector);
      await page.focus(selector);
      await page.keyboard.press('Enter');
      await waitText(page, '۱۲ ماه ضمانت');
      assert.equal(await page.evaluate(() => (window as any).batch8Fixture.detailCalls[0].store), slug);
      await page.click(dialog + ' button[aria-label="بستن جزئیات کالا"]');
      await page.waitForSelector(dialog, { hidden: true });
    }));
}
