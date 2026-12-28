import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput } from '../../../scripts/fixtures/catalog/batch8-browser';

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

for (const width of [390, 1440]) {
  test(`store management stays visible as the dashboard fills in at ${width}`, () =>
    visit('/?panel=seller&seller&tab=subscription&membership&drp3132=picker', width, async page => {
      await clickText(page, 'مدیریت فروشگاه‌ها', 'main button');
      await page.waitForFunction(() => document.activeElement?.tagName === 'SUMMARY'
        && document.activeElement.textContent?.includes('فروشگاه‌های من'));
      await page.waitForSelector('main .merchant-leading bdi, main .merchant-issue');
      const reached = await page.evaluate(() => {
        const list = document.activeElement?.closest('details');
        const create = Array.from(list?.querySelectorAll('button') ?? []).find(button => button.innerText.trim() === 'ساخت فروشگاه جدید');
        if (!list?.open || !create) return false;
        const rect = create.getBoundingClientRect();
        const bar = document.querySelector('.merchant-dock');
        const limit = bar?.getClientRects().length ? bar.getBoundingClientRect().top : innerHeight;
        return rect.y >= 0 && rect.bottom <= limit
          && create.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      });
      assert.equal(reached, true);
      await page.waitForSelector('main details[open] .merchant-primary');
      assert.deepEqual(await page.$$eval('main .merchant-primary', buttons => buttons.map(el => (el as HTMLElement).innerText.trim())), ['ساخت فروشگاه جدید']);
      await clickText(page, 'ساخت فروشگاه جدید', 'main details[open] button');
      await page.waitForSelector('dialog[open][aria-labelledby="seller-create-store-title"]', { visible: true });
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog[open]', { hidden: true });
      await page.click('main .seller-store-list summary');
      await page.waitForSelector('main .seller-home .merchant-primary', { visible: true });
      assert.equal(await page.$$eval('main .merchant-primary', buttons => buttons.length), 1);
    }));
}

test('an empty product search has one recovery action and keeps an existing selection available to save', () =>
  visit('/?panel=seller&seller&tab=catalog&flow=add&drp3132=picker&no-niches', 390, async page => {
    const search = 'main input[type="search"]';
    const empty = () => page.waitForFunction(() => document.querySelector('main')?.innerText.includes('کالایی با این جست‌وجو پیدا نشد.'));
    const choice = 'main button[role="switch"]';
    const save = 'main .merchant-savebar .merchant-primary';
    await page.waitForSelector(choice, { visible: true });
    await fillInput(page, search, 'عبارت بدون هیچ نتیجه');
    await empty();
    assert.equal(await page.$(save), null);
    await clickText(page, 'پاک کردن جست‌وجو', 'main button.merchant-primary');
    await page.waitForSelector(choice, { visible: true });
    await page.click(choice);
    await page.waitForSelector(save + ':enabled');
    await fillInput(page, search, 'عبارت بدون هیچ نتیجه');
    await empty();
    assert.deepEqual(await page.$$eval('main .merchant-primary', buttons => buttons.map(el => el.textContent)), ['افزودن ۱ کالا به فروشگاهم']);
    assert.ok(await page.$(save + ':enabled'));
  }));
