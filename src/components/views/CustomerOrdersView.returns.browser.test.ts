import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

test('mobile customers quote selected quantities, file, ship and cancel returns', () =>
  visit('/account/orders?access-fixture-role=customer&access-fixture-caps=customer&customer-return-flow', 320, async page => {
    await clickText(page, 'ثبت مرجوعی');
    await page.click('dialog[open] input[id^="return-line-"]');
    const quantity = 'dialog[open] input[aria-label="تعداد دستبند آزمایشی"]';
    await fillInput(page, quantity, '3');
    await waitText(page, 'برآورد هزینهٔ ارسال دریافت نشد.');
    await fillInput(page, quantity, '2');
    await page.waitForFunction(() => /۴۲.?۰۰۰/.test(document.querySelector('dialog[open]')?.textContent ?? ''));
    await page.type('dialog[open] textarea', 'آسیب در بسته');
    await clickText(page, 'ثبت درخواست مرجوعی');
    await waitText(page, 'آسیب در بسته');
    await waitText(page, 'خیابان آزمایشی، پلاک ۱۴');
    assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.filedQuantities), [2]);

    await clickText(page, 'ثبت ارسال مرجوعی');
    const dialog = 'dialog[open]';
    await page.waitForSelector(dialog);
    assert.equal(await page.$eval(dialog + ' button[type="submit"]', button => (button as HTMLButtonElement).disabled), true);
    await page.type(dialog + ' input[dir="ltr"]', 'POST-001');
    await page.click(dialog + ' input[type="checkbox"]');
    await clickText(page, 'تأیید ارسال', dialog + ' button');
    await waitText(page, 'POST-001');
    assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.shipments), [{ tracking_number: 'POST-001', prepaid: true }]);

    await clickText(page, 'لغو درخواست');
    await clickText(page, 'تأیید لغو درخواست', dialog + ' button');
    await waitText(page, 'لغو شده');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  }));

test('a mobile customer can safely retry a return after losing the server response', () =>
  visit('/account/orders?access-fixture-role=customer&access-fixture-caps=customer&customer-return-flow&customer-return-retry', 360, async page => {
    await clickText(page, 'ثبت مرجوعی');
    await page.click('dialog[open] input[id^="return-line-"]');
    await page.type('dialog[open] textarea', 'آسیب در بسته');
    await clickText(page, 'ثبت درخواست مرجوعی');
    await waitText(page, 'پاسخ سرور کامل دریافت نشد');
    await clickText(page, 'ثبت درخواست مرجوعی');
    await page.waitForSelector('dialog[open]', { hidden: true });
    await waitText(page, 'آسیب در بسته');

    const { submissionKeys, filedQuantities } = await page.evaluate(() => (window as any).batch8Fixture);
    assert.match(submissionKeys[0], /^[\da-f-]{36}$/);
    assert.deepEqual(submissionKeys, [submissionKeys[0], submissionKeys[0]]);
    assert.deepEqual(filedQuantities, [1]);
  }));

test('a mobile customer recovers the same return after a page reload and can subsequently file a new one', () =>
  visit('/account/orders?access-fixture-role=customer&access-fixture-caps=customer&customer-return-flow&customer-return-retry', 360, async page => {
    const reason = 'بستهٔ مرجوعی آسیب دیده است';
    const submit = async () => {
      await clickText(page, 'ثبت مرجوعی');
      await page.click('dialog[open] input[id^="return-line-"]');
      await page.type('dialog[open] textarea', reason);
      await clickText(page, 'ثبت درخواست مرجوعی');
    };
    const filings = () => page.evaluate(() => {
      const { submissionKeys, filedQuantities } = (window as any).batch8Fixture;
      return { submissionKeys, filedQuantities };
    });

    await submit();
    await waitText(page, 'پاسخ سرور کامل دریافت نشد');
    const first = await filings();
    const storedAttempt = await page.evaluate(() => Object.entries(sessionStorage)
      .filter(([key]) => key.startsWith('sellersho.customer-return.pending.')));
    await page.reloadFixture();
    await submit();
    await page.waitForSelector('dialog[open]', { hidden: true });
    await waitText(page, reason);
    assert.deepEqual(await filings(), { submissionKeys: [first.submissionKeys[0], first.submissionKeys[0]], filedQuantities: [1] });
    assert.equal(storedAttempt.length, 1);
    assert.equal(storedAttempt[0][1], first.submissionKeys[0]);
    assert.doesNotMatch(JSON.stringify(storedAttempt), /بسته|fixture-order|return-line-fixture/);

    await page.reloadFixture();
    await submit();
    await page.waitForSelector('dialog[open]', { hidden: true });
    const fresh = await filings();
    assert.notEqual(fresh.submissionKeys[2], first.submissionKeys[0]);
    assert.deepEqual(fresh.filedQuantities, [1, 1]);
  }));

test('the mobile returns list loads older requests directly even when the order is absent from the orders list', () =>
  visit('/account/orders?access-fixture-role=customer&access-fixture-caps=customer&customer-return-flow&customer-return-pages#returns', 390, async page => {
    await waitText(page, 'درخواست تأییدشده');
    assert.doesNotMatch(await page.$eval('#returns', element => element.textContent ?? ''), /ORD-OLD-212/);
    await clickText(page, 'نمایش مرجوعی‌های بیشتر');
    await waitText(page, 'ORD-OLD-212');
    assert.match(await page.$eval('#returns', element => element.textContent ?? ''), /درخواست قدیمی.*خیابان آزمایشی، پلاک ۱۴/s);
    assert.match(await page.$eval('#returns', element => element.textContent ?? ''), /درخواست تأییدشده/);
  }));
