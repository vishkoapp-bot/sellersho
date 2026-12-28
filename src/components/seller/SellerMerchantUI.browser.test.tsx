import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true, motion: 'reduce' });

test('seller number inputs accept Persian, Arabic, Latin and grouped paste at phone width', () =>
  visit('/?panel=seller&tab=discount-codes&seller&promotion-codes', 390, async page => {
    const amount = '#discount-code-value';
    const count = '#discount-code-max-uses';
    await page.waitForSelector(amount, { visible: true });
    const read = (selector: string) => page.$eval(selector, el => (el as HTMLInputElement).value);
    await page.type(amount, '۱٢٫۵');
    assert.equal(await read(amount), '12.5');
    await page.type(count, '4۵٦');
    assert.equal(await read(count), '456');
    await page.focus(count);
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.$eval(count, el => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '۱٬۲٣۴');
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    });
    assert.equal(await read(count), '1234');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.ok(await page.$eval(amount, el => parseFloat(getComputedStyle(el).fontSize) >= 16));
  }));

test('a seller can browse products immediately and open topic selection only when needed', () =>
  visit('/?panel=seller&tab=catalog&flow=add&seller&drp3132=picker&no-niches', 390, async page => {
    await page.waitForSelector('main [role="switch"]', { visible: true });
    const details = await page.$eval('main', el => ({
      viewport: innerWidth,
      total: document.documentElement.scrollWidth,
      primary: el.querySelectorAll('.merchant-primary').length,
      text: el.innerText,
    }));
    assert.ok(details.total <= details.viewport);
    assert.equal(details.primary, 1);
    assert.match(details.text, /انتخاب کالا و سود/);
    assert.doesNotMatch(details.text, /بدون انتخاب موضوع ادامه می‌دهم/);
  }));

test('the first selectable offer stays above the mobile dock on a short screen', () =>
  visit('/?panel=seller&tab=ads&seller&promotion-widget=seller', 390, async page => {
    const choice = '.seller-choose input[type="checkbox"]';
    await page.waitForSelector(choice, { visible: true });
    for (const width of [390, 430]) {
      // Preserve the in-memory store supplied by this fixture across resizes.
      await page.setViewport({ width, height: 760 });
      await page.waitForSelector(choice, { visible: true });
      const reachable = await page.$eval(choice, el => {
        const rect = el.getBoundingClientRect();
        const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        const bar = document.querySelector('.merchant-dock')?.getBoundingClientRect();
        return target === el && !!bar && rect.bottom <= bar.top;
      });
      assert.equal(reachable, true, `product choice is obstructed at ${width}`);
    }
    await page.tap(choice);
    await page.waitForSelector('input[aria-label^="درصد تخفیف "]', { visible: true });
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'ads');
  }));

test('model profit can return to its default and recover the typed value before preview', () =>
  visit('/?panel=seller&tab=catalog&seller&drp33=workspace', 390, async page => {
    const toggle = '.merchant-models button[aria-expanded]';
    await page.waitForSelector(toggle, { visible: true });
    await page.click(toggle);
    const edit = '.merchant-models li button[aria-label^="ویرایش"]';
    await page.waitForSelector(edit, { visible: true });
    await page.click(edit);
    const amount = '.merchant-models form input[inputmode=decimal]';
    const reset = '.merchant-models form input[type=checkbox]';
    const mainAction = () => page.$$eval('main .merchant-primary', buttons => {
      const primary = buttons.find(button => button.closest('.merchant-models'));
      if (!primary) return [];
      return buttons.filter(button => getComputedStyle(button).backgroundColor === getComputedStyle(primary).backgroundColor)
        .map(button => button.textContent?.trim());
    });
    await page.waitForSelector(amount, { visible: true });
    assert.deepEqual(await mainAction(), ['پیش‌نمایش تغییرات']);
    await page.type(amount, '۱٢');
    await page.click(reset);
    assert.equal(await page.$eval(amount, el => (el as HTMLInputElement).readOnly), true);
    await page.click(reset);
    assert.equal(await page.$eval(amount, el => (el as HTMLInputElement).value), '۱۲');
    await page.click('.merchant-models form button[type=submit]');
    await page.waitForSelector('.merchant-models ul[aria-live]', { visible: true, timeout: 4000 });
    assert.match(await page.$eval('.merchant-models ul[aria-live]', el => el.textContent || ''), /۱۲٪/);
    assert.deepEqual(await mainAction(), ['ثبت ۱ سطر']);
    await page.click(reset);
    assert.equal(await page.$('.merchant-models ul[aria-live]'), null);
    await page.click('.merchant-models form button[type=submit]');
    assert.match(await page.$eval('.merchant-models ul[aria-live]', el => el.textContent || ''), /پیش‌فرض/);
  }));
