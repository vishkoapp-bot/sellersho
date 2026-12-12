import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ entryPoint: 'scripts/fixtures/catalog/historical-reconciliation.provider.tsx', inlineVazirmatn: true });

test('filters all goods, opens independent review drafts, and saves without leaving the current result page', () =>
  visit('/reconciliation', 360, async page => {
    await waitText(page, 'کالای اول');
    assert.equal(await page.evaluate(() => document.body.innerText.includes('کالای صفحه دوم')), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await page.type('input[type="search"]', 'صفحه دوم');
    await page.select('form[aria-label] select:nth-of-type(1)', 'EVIDENCE_INSUFFICIENT');
    await clickText(page, 'اعمال فیلترها');
    await waitText(page, 'کالای صفحه دوم');
    assert.equal(await page.evaluate(() => document.body.innerText.includes('کالای اول')), false);
    assert.deepEqual(await page.evaluate(() => (window as any).historicalFixture.reports.at(-1)), {
      limit: '50', query: 'صفحه دوم', classification: 'EVIDENCE_INSUFFICIENT',
    });
    await clickText(page, 'پاک کردن فیلترها');
    await waitText(page, 'کالای اول');

    await clickText(page, 'باز کردن پرونده');
    await page.waitForSelector('dialog[open]');
    await waitText(page, 'صورت‌جلسه قبلی انبار');
    await page.select('dialog select', 'awaiting_evidence');
    await page.type('dialog textarea', 'دلیل فقط برای کالای اول');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog', { hidden: true });

    await clickText(page, 'نمایش موارد بیشتر');
    await waitText(page, 'کالای صفحه دوم');
    await page.click('article:nth-child(2) button');
    await page.waitForSelector('dialog[open]');
    await waitText(page, '۲ ردیف از ۵۳ ردیف شواهد نمایش داده شده است.');
    assert.equal(await page.$eval('dialog textarea', input => (input as HTMLTextAreaElement).value), '');
    assert.equal(await page.$eval('dialog select', input => (input as HTMLSelectElement).value), '');
    assert.equal(await page.$eval('dialog button[type="submit"]', button => (button as HTMLButtonElement).disabled), true);
    assert.equal(await page.$eval('dialog', element => element.scrollWidth <= element.clientWidth), true);

    await page.select('dialog select', 'approved_for_correction');
    await page.type('dialog textarea', 'شمارش پرونده دوم بررسی شد');
    await page.click('dialog button[type="submit"]');
    await page.waitForSelector('dialog', { hidden: true });
    await waitText(page, 'تصمیم برای این کالا ثبت شد.');
    assert.equal(await page.$eval('article:nth-child(2)', article => article.textContent?.includes('تأیید برای اصلاح')), true);
    assert.deepEqual(await page.evaluate(() => (window as any).historicalFixture.decisions), [{
      id: 'second-product', status: 'approved_for_correction', reason: 'شمارش پرونده دوم بررسی شد', evidence: ['receipt-2'],
    }]);
    assert.equal(await page.evaluate(() => (window as any).historicalFixture.reports.at(-1).cursor), 'page-two');
  }));
