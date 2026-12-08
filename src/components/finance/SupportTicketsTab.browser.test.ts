import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ entryPoint: 'scripts/fixtures/catalog/support-tickets.provider.tsx', inlineVazirmatn: true });

test('finds older tickets, pages messages, separates note and reply drafts, and updates ticket status', () =>
  visit('/admin?section=support-tickets', 320, async page => {
    await waitText(page, 'آخرین تیکت فروشنده');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.type('input[type="search"]', 'SH-220');
    await page.select('form[aria-label="جست‌وجوی تیکت‌ها"] select', 'open');
    await clickText(page, 'اعمال فیلتر');
    await waitText(page, 'پیگیری محموله قدیمی');
    assert.equal(await page.evaluate(() => document.body.innerText.includes('آخرین تیکت فروشنده')), false);
    assert.deepEqual(await page.evaluate(() => (window as any).supportFixture.listCalls.at(-1)), { limit: '25', query: 'SH-220', status: 'open' });

    await clickText(page, 'پاک کردن فیلترها');
    await waitText(page, 'آخرین تیکت فروشنده');
    await clickText(page, 'نمایش تیکت‌های بیشتر');
    await waitText(page, 'پیگیری محموله قدیمی');
    await page.click('article:nth-child(2) button');
    await page.waitForSelector('dialog[open]');
    await waitText(page, 'آخرین پیام درخواست‌دهنده');
    await clickText(page, 'نمایش پیام‌های قدیمی‌تر');
    await waitText(page, 'پیام آغاز تیکت');
    assert.equal(await page.$eval('dialog', element => element.scrollWidth <= element.clientWidth), true);

    await page.type('dialog textarea', 'پاسخ عمومی مشتری');
    await clickText(page, 'یادداشت داخلی', 'dialog [aria-pressed]');
    assert.equal(await page.$eval('dialog textarea', element => (element as HTMLTextAreaElement).value), '');
    await page.type('dialog textarea', 'یادداشت خصوصی تیم');
    await clickText(page, 'پاسخ به درخواست‌دهنده', 'dialog [aria-pressed]');
    assert.equal(await page.$eval('dialog textarea', element => (element as HTMLTextAreaElement).value), 'پاسخ عمومی مشتری');
    await clickText(page, 'یادداشت داخلی', 'dialog [aria-pressed]');
    await clickText(page, 'ثبت یادداشت داخلی');
    await waitText(page, 'یادداشت داخلی ثبت شد.');
    assert.equal(await page.$eval('dialog select', element => (element as HTMLSelectElement).value), 'open');
    await clickText(page, 'پاسخ به درخواست‌دهنده', 'dialog [aria-pressed]');
    await clickText(page, 'ارسال پاسخ به درخواست‌دهنده');
    await waitText(page, 'پاسخ برای درخواست‌دهنده ثبت شد.');
    assert.equal(await page.$eval('dialog select', element => (element as HTMLSelectElement).value), 'assigned');
    assert.deepEqual(await page.$$eval('dialog article p', elements => elements.map(element => element.textContent)), [
      'پیام آغاز تیکت', 'آخرین پیام درخواست‌دهنده', 'یادداشت خصوصی تیم', 'پاسخ عمومی مشتری',
    ]);

    await page.select('dialog select', 'resolved');
    await clickText(page, 'ثبت وضعیت');
    await waitText(page, 'وضعیت تیکت به‌روز شد.');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog', { hidden: true });
    assert.equal(await page.$eval('article:nth-child(2)', element => element.textContent?.includes('حل‌شده')), true);
    assert.deepEqual(await page.evaluate(() => (window as any).supportFixture.actions), [
      { id: 'ticket-old', body: 'یادداشت خصوصی تیم', isInternal: true },
      { id: 'ticket-old', body: 'پاسخ عمومی مشتری', isInternal: false },
      { id: 'ticket-old', status: 'resolved' },
    ]);
    assert.equal(await page.evaluate(() => (window as any).supportFixture.listCalls.at(-1).cursor), 'older-ticket-page');
  }));
