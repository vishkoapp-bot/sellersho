import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

test('mobile account keeps both partner links and orders in the first screen', () =>
  visit('/account?access-fixture-role=customer&access-fixture-caps=customer,seller,supplier', 390, async page => {
    const orders = 'button[data-account-section="orders"]';
    await page.waitForSelector(orders, { visible: true });
    const positions = await page.evaluate(selector => ({
      orders: document.querySelector(selector)!.getBoundingClientRect().top,
      dashboards: document.querySelector('nav[aria-labelledby="account-panels-title"]')!.getBoundingClientRect().bottom,
      screen: innerHeight,
    }), orders);
    assert.ok(positions.dashboards <= positions.orders && positions.orders < positions.screen);
    assert.deepEqual(await page.$$eval('nav[aria-labelledby="account-panels-title"] a', rows => rows.map(row => row.getAttribute('href'))),
      ['/seller', '/supplier']);
    await page.click(orders);
    await page.waitForSelector('.account-section-content', { visible: true });
    assert.equal(new URL(page.url()).searchParams.get('section'), 'orders');
  }));

test('returns are directly accessible from a central customer account even when empty', () =>
  visit('/account?access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
    await page.waitForSelector('#main-content h1');
    await waitText(page, 'پروفایل کاربری من');
    await clickText(page, 'مرجوعی‌های من', '#main-content nav button span.text-sm');
    await page.waitForSelector('#customer-returns-heading', { visible: true });
    await waitText(page, 'درخواستی برای مرجوعی ثبت نکرده‌اید.');
    assert.equal(new URL(page.url()).pathname, '/account');
    assert.equal(new URL(page.url()).searchParams.get('section'), 'returns');
    await clickText(page, 'مشاهدهٔ سفارش‌های تحویل‌شده');
    await page.waitForSelector('#customer-returns-heading', { hidden: true });
    assert.equal(new URL(page.url()).pathname, '/account');
    assert.equal(new URL(page.url()).searchParams.get('section'), 'orders');
    await page.locator('button[aria-label="بازگشت به منوی حساب"]').click();
    await page.waitForSelector('#main-content nav[aria-label="امکانات حساب"]', { visible: true });
    assert.equal(new URL(page.url()).pathname, '/account');
    assert.equal(new URL(page.url()).searchParams.has('section'), false);
    await page.waitForFunction(() =>
      document.activeElement?.textContent?.includes('مرجوعی‌های من'));
  }));
