import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

test('discount campaign lists the published catalog with a blank search and searches Persian text', async () => {
  await visit('/?panel=seller&tab=discount-campaigns&seller&promotion-catalog', 430, async page => {
    await clickText(page, 'ساخت کمپین تخفیف', 'summary');
    const search = 'input[aria-label="جستجوی کالای کمپین"]';
    await page.waitForFunction(() => document.body.innerText.includes('کتاب فارسی ویژه'));
    assert.equal(await page.$eval(search, input => input.value), '');
    assert.equal(await page.evaluate(() => document.body.innerText.includes('کالای دیجیتال نمونه 0')), false);
    await fillInput(page, search, '  كتاب فارسي ويژه  ');
    await page.waitForFunction(() => document.body.innerText.includes('کتاب فارسی ویژه'));
    await fillInput(page, search, 'پیدا نمی‌شود');
    await page.waitForFunction(() => !document.body.innerText.includes('کتاب فارسی ویژه'));
    await fillInput(page, search, '');
    await page.waitForFunction(() => document.body.innerText.includes('کتاب فارسی ویژه'));
  });
});
