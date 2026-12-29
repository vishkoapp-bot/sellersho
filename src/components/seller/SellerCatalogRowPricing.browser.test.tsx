import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
const selector = 'input[aria-label="درصد سود تنوع تنوع نمونه"]';
const rowTitle = 'کالای تنوع‌دار DRP-33';
const plainTitle = 'کالای ساده DRP-33';

type Page = Parameters<Parameters<typeof visit>[2]>[0];

const rowText = (page: Page, title: string) => page.evaluate(value =>
  [...document.querySelectorAll('h4')].find(heading => heading.textContent === value)
    ?.parentElement?.parentElement?.parentElement?.textContent ?? '', title);

const waitRow = (page: Page, pct: string) => page.waitForFunction((title, value) =>
  [...document.querySelectorAll('h4')].find(heading => heading.textContent === title)
    ?.parentElement?.textContent?.includes(value), {}, rowTitle, pct);

const withCatalog = (scenario: string, run: (page: Page) => Promise<void>) =>
  visit('/?panel=seller&tab=catalog&seller&drp33=' + scenario, 900, async page => {
    await page.waitForFunction(() => (window as any).batch8Fixture.effectiveMarginReads > 0);
    await waitText(page, rowTitle);
    await run(page);
  });

async function openModal(page: Page) {
  await page.evaluate(title => {
    const row = [...document.querySelectorAll('h4')].find(heading => heading.textContent === title)
      ?.parentElement?.parentElement?.parentElement;
    row?.querySelector<HTMLButtonElement>('button[title="تنظیم سود این کالا"]')?.click();
  }, rowTitle);
  await page.waitForSelector(selector, { visible: true });
}

test('the product default radio names the variant and stays selectable on mobile', () =>
  withCatalog('unset', async page => {
    await page.setViewport({ width: 390, height: 844 });
    await openModal(page);
    const radio = 'input[name="store-default-variant"][aria-label="مقدار پیش‌فرض کالا: تنوع نمونه"]';
    await page.waitForSelector(radio, { visible: true });
    assert.equal(await page.$eval(radio, el => el.closest('label')?.textContent?.trim()), 'مقدار پیش‌فرض کالا');
    await page.locator(radio).click();
    assert.ok(await page.$eval(radio, el => (el as HTMLInputElement).checked));
    assert.ok(await page.$eval('dialog', el => el.scrollWidth <= el.clientWidth));
  }));

test('Escape closes the price dialog and returns focus to the product action', () =>
  withCatalog('unset', async page => {
    await page.evaluate(title => {
      const row = [...document.querySelectorAll('h4')].find(heading => heading.textContent === title)
        ?.parentElement?.parentElement?.parentElement;
      row?.querySelector<HTMLButtonElement>('button[title="تنظیم سود این کالا"]')?.focus();
    }, rowTitle);
    await page.keyboard.press('Enter');
    await page.waitForSelector(selector, { visible: true });
    await page.focus(selector);
    await page.keyboard.press('Escape');
    await page.waitForSelector(selector, { hidden: true });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('title')), 'تنظیم سود این کالا');
  }));

test('unset variant uses 5% before discounts while the plain product keeps its 15% override', () =>
  withCatalog('unset', async page => {
    await waitRow(page, '۵٪');
    const row = await rowText(page, rowTitle);
    assert.match(row, /پیش از تخفیف/);
    assert.match(row, /۱۰۵٬۰۰۰/);
    assert.match(row, /۵٬۰۰۰/);
    assert.match(await rowText(page, plainTitle), /۱۵٪/);
    await openModal(page);
    assert.equal(await page.$eval(selector, field => (field as HTMLInputElement).placeholder), '۵');
    const modal = await page.$eval(selector, field => ({
      variant: field.parentElement?.parentElement?.textContent,
      numericInputs: field.closest('form')?.querySelectorAll('input[type="number"]').length,
    }));
    assert.match(modal.variant ?? '', /۱۰۵٬۰۰۰/);
    assert.equal(modal.numericInputs, 1);
  }));

test('explicit variant override displays 15% and saving or clearing it refreshes the row', () =>
  withCatalog('override', async page => {
    await waitRow(page, '۱۵٪');
    await openModal(page);
    await page.waitForFunction(query => document.querySelector<HTMLInputElement>(query)?.value === '15', {}, selector);
    await fillInput(page, selector, '20');
    await page.keyboard.press('Enter');
    await waitText(page, 'تنظیمات تنوع‌ها ذخیره شد.');
    await clickText(page, 'بستن');
    await waitRow(page, '۲۰٪');

    await openModal(page);
    await page.waitForFunction(query => document.querySelector<HTMLInputElement>(query)?.value === '20', {}, selector);
    await fillInput(page, selector, '');
    await clickText(page, 'ذخیره تنظیمات تنوع‌ها');
    await page.waitForFunction(() => (window as any).batch8Fixture.variantOverrideClears === 1);
    await page.waitForFunction(() => [...document.querySelectorAll('button')]
      .some(button => button.textContent?.trim() === 'ذخیره تنظیمات تنوع‌ها' && !button.disabled));
    await clickText(page, 'بستن');
    await waitRow(page, '۵٪');
  }));

test('product ceiling bounds edits while automatic pricing stays at five percent', () =>
  withCatalog('ceiling', async page => {
    await waitRow(page, '۵٪');
    assert.match(await rowText(page, rowTitle), /۱۰۵٬۰۰۰/);
    await openModal(page);
    const field = await page.$eval(selector, input => ({
      placeholder: (input as HTMLInputElement).placeholder,
      value: (input as HTMLInputElement).value,
      preview: input.parentElement?.parentElement?.textContent,
      copy: input.parentElement?.parentElement?.parentElement?.textContent,
    }));
    assert.equal(field.placeholder, '۵');
    assert.equal(field.value, '');
    assert.match(field.preview ?? '', /۱۰۵٬۰۰۰/);
    assert.match(field.copy ?? '', /۲۵٪/);
  }));

test('variant margin above the global max saves within the product ceiling', () =>
  withCatalog('ceiling-high', async page => {
    await waitRow(page, '۵٪');
    await openModal(page);
    await fillInput(page, selector, '38');
    await clickText(page, 'ذخیره تنظیمات تنوع‌ها');
    await waitText(page, 'تنظیمات تنوع‌ها ذخیره شد.');
    await clickText(page, 'بستن');
    await waitRow(page, '۳۸٪');
  }));

test('admin-locked variant displays the endpoint margin even with a conflicting saved override', () =>
  withCatalog('locked', async page => {
    await waitRow(page, '۱۸٪');
    assert.match(await rowText(page, rowTitle), /۱۱۸٬۰۰۰/);
    await openModal(page);
    assert.match(await page.$eval(selector, input => input.parentElement?.parentElement?.textContent ?? ''), /۱۱۸٬۰۰۰/);
    assert.equal(await page.$('dialog[open] input[type="range"]'), null);
  }));

for (const scenario of ['failure', 'missing']) {
  test(`variant margin ${scenario} uses the automatic rate with an unverified label`, () =>
    withCatalog(scenario, async page => {
      await waitRow(page, '۵٪');
      const row = await rowText(page, rowTitle);
      assert.match(row, /تأیید نشده/);
      assert.doesNotMatch(row, /۱۵٪/);
    }));
}

test('a variable product with all variants hidden never shows its parent margin or editor', () =>
  withCatalog('hidden', async page => {
    assert.doesNotMatch(await rowText(page, rowTitle), /۱۵٪/);
    await openModal(page);
    const form = await page.$eval(selector, field => {
      const modal = field.closest('form');
      return { text: modal?.textContent, numericInputs: modal?.querySelectorAll('input[type="number"]').length };
    });
    assert.doesNotMatch(form.text ?? '', /۱۵٪/);
    assert.equal(form.numericInputs, 1);
  }));

test('seller variant workspace previews native Excel edits and updates the price on mobile', () =>
  visit('/?panel=seller&tab=catalog&seller&drp33=workspace', 390, async page => {
    await clickText(page, 'مدل‌های فروشگاه نمونه');
    await waitText(page, 'پنهان در فروشگاه');
    await clickText(page, 'ورود از Excel یا CSV');
    const workbook = await readFile(new URL('../../../scripts/fixtures/catalog/variant-bulk-upload.xlsx', import.meta.url));
    await page.$eval('input[type="file"]', (input, bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], 'changes.xlsx'));
      (input as HTMLInputElement).files = data.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, Array.from(workbook));
    await waitText(page, 'مدل در این پنل پیدا نشد.');
    await clickText(page, 'ثبت ۱ سطر');
    await waitText(page, 'درصد سود ثبت شد.');
    await waitText(page, '۱۱۵٬۰۰۰ تومان');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  }));

test('mobile pricing opens the real product list first and previews a preset without changing the showcase', () =>
  visit('/?panel=seller&tab=pricing&seller&drp33=override', 390, async page => {
    await waitText(page, 'ماشین‌حساب سود');
    assert.ok(await page.$('details:not([open]) #seller-price-calculator'));
    const action = `button[aria-label="تنظیم سود ${plainTitle}"]`;
    await page.waitForSelector(action, { visible: true, timeout: 5000 });
    assert.equal(await page.$('section[aria-labelledby="seller-saved-products"] [role=switch]'), null);
    await page.click(action);
    const preset = 'dialog button[aria-label="انتخاب سود ۲۰ درصد"]';
    await page.waitForSelector(preset, { visible: true, timeout: 5000 });
    await page.click(preset);
    assert.equal(await page.$eval('#seller-product-margin', field => (field as HTMLInputElement).value), '20');
    const preview = await page.$eval('dialog [aria-live="polite"]', node => node.textContent);
    assert.match(preview ?? '', /۱۲۰٬۰۰۰/);
    assert.match(preview ?? '', /۲۰٬۰۰۰/);
    await page.click('dialog button[aria-label="سود خودکار"]');
    assert.equal(await page.$eval('#seller-product-margin', field => (field as HTMLInputElement).value), '');
    await fillInput(page, '#seller-product-margin', '99');
    assert.equal(await page.$('dialog [aria-live="polite"]'), null);
    assert.ok(await page.$('dialog button[type="submit"]:disabled'));
    await page.keyboard.press('Escape');
    assert.match(await rowText(page, plainTitle), /۱۵٪/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));

test('quick variant margins respect the ceiling and preview profit per sale', () =>
  withCatalog('ceiling', async page => {
    await openModal(page);
    const preset = 'dialog button[aria-label="انتخاب سود ۲۰ درصد"]';
    assert.ok(await page.$(preset));
    assert.equal(await page.$('dialog button[aria-label="انتخاب سود ۳۰ درصد"]'), null);
    await page.click(preset);
    assert.equal(await page.$eval(selector, input => (input as HTMLInputElement).value), '20');
    assert.match(await page.$eval(selector, input => input.parentElement?.parentElement?.textContent ?? ''), /۲۰٬۰۰۰ تومان/);
    await page.keyboard.press('Escape');
    await waitRow(page, '۵٪');
  }));

test('the pricing tab saves a product preset once and leaves the calculator independent', () =>
  visit('/?panel=seller&tab=pricing&seller&drp33=override', 390, async page => {
    const action = `button[aria-label="تنظیم سود ${plainTitle}"]`;
    await page.waitForSelector(action, { visible: true, timeout: 5000 });
    await page.evaluate(() => {
      const original = window.fetch;
      (window as any).priceWrites = [];
      window.fetch = async (input, init) => {
        if (String(input).endsWith('/stores/batch-eight-store/pricing') && init?.method === 'PUT') {
          (window as any).priceWrites.push(JSON.parse(String(init.body)));
          await new Promise(resolve => setTimeout(resolve, 300));
          return Response.json({ success: true, storeId: 'fixture-store' });
        }
        return original(input, init);
      };
    });
    await page.click('#seller-price-calculator');
    const calculator = 'details[open] input[inputmode=decimal]';
    await fillInput(page, calculator, '10');
    assert.equal(await page.evaluate(() => (window as any).priceWrites.length), 0);
    await page.click('#seller-price-calculator');
    await page.click(action);
    await page.waitForSelector('dialog button[aria-label="انتخاب سود ۲۰ درصد"]');
    await page.click('dialog button[aria-label="انتخاب سود ۲۰ درصد"]');
    await page.$eval('dialog button[type=submit]', button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await page.waitForSelector('dialog[open]', { hidden: true, timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => (window as any).priceWrites), [
      { type: 'product', targetId: 'batch8-product-1', value: 20, action: 'set', mode: 'percent' },
    ]);
    assert.match(await rowText(page, plainTitle), /۱۲۰٬۰۰۰/);
  }));

test('a receipt for another store cannot change the displayed price or close the editor', () =>
  visit('/?panel=seller&tab=pricing&seller&drp33=override', 390, async page => {
    const action = `button[aria-label="تنظیم سود ${plainTitle}"]`;
    await page.waitForSelector(action, { visible: true });
    const before = await rowText(page, plainTitle);
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = async (input, init) => String(input).endsWith('/stores/batch-eight-store/pricing') && init?.method === 'PUT'
        ? Response.json({ success: true, storeId: 'another-store' })
        : original(input, init);
    });
    await page.click(action);
    await page.waitForSelector('dialog button[aria-label="انتخاب سود ۲۰ درصد"]');
    await page.click('dialog button[aria-label="انتخاب سود ۲۰ درصد"]');
    await page.click('dialog button[type=submit]');
    await page.waitForFunction(() => document.body.textContent?.includes('ذخیره انجام نشد'));
    assert.ok(await page.$('dialog[open]'));
    assert.equal(await rowText(page, plainTitle), before);
  }));

test('an invalid variant percentage names the limit and cannot save an unintended price', () =>
  withCatalog('ceiling', async page => {
    await openModal(page);
    await fillInput(page, selector, '26');
    assert.equal(await page.$eval(selector, input => input.getAttribute('aria-invalid')), 'true');
    assert.ok(await page.$('dialog button[type=submit]:disabled'));
    await fillInput(page, selector, '20');
    assert.equal(await page.$('dialog button[type=submit]:disabled'), null);
  }));

test('a seller sees five percent by default for a plain product and when clearing a variant', () =>
  withCatalog('override', async page => {
    await openModal(page);
    await fillInput(page, selector, '');
    assert.equal(await page.$eval(selector, input => (input as HTMLInputElement).placeholder), '۵');
    assert.match(await page.$eval(selector, input => input.parentElement?.parentElement?.textContent ?? ''), /۱۰۵٬۰۰۰/);
    await page.keyboard.press('Escape');
    await page.click(`button[aria-label="تنظیم سود ${plainTitle}"]`);
    await page.waitForSelector('#seller-product-margin', { visible: true });
    await page.click('dialog button[aria-label="سود خودکار"]');
    assert.match(await page.$eval('dialog [aria-live="polite"]', node => node.textContent ?? ''), /۱۰۵٬۰۰۰/);
  }));

const slider = 'dialog[open] input[type="range"]';
const plainAction = `button[aria-label="تنظیم سود ${plainTitle}"]`;
const recentRow = '[data-last-priced="true"]';

test('zero profit is saved as a product override and auto restores five percent', () =>
  visit('/?panel=seller&tab=pricing&seller&drp33=override', 390, async page => {
    await page.waitForSelector(plainAction, { visible: true });
    await page.evaluate(() => {
      const original = window.fetch;
      (window as any).priceWrites = [];
      window.fetch = async (input, init) => {
        if (String(input).endsWith('/stores/batch-eight-store/pricing') && init?.method === 'PUT') {
          (window as any).priceWrites.push(JSON.parse(String(init.body)));
          return Response.json({ success: true, storeId: 'fixture-store' });
        }
        return original(input, init);
      };
    });
    await page.click(plainAction);
    await page.waitForSelector(slider, { visible: true, timeout: 4000 });
    await fillInput(page, '#seller-product-margin', '-1');
    assert.ok(await page.$('dialog button[type=submit]:disabled'));
    await page.click('dialog button[aria-label="انتخاب سود ۲۰ درصد"]');
    assert.equal(await page.$eval(slider, el => (el as HTMLInputElement).value), '20');
    await fillInput(page, '#seller-product-margin', '2.75');
    assert.equal(await page.$eval(slider, el => (el as HTMLInputElement).value), '2.75');
    await page.focus(slider);
    await page.keyboard.press('Home');
    assert.equal(await page.$eval('#seller-product-margin', el => (el as HTMLInputElement).value), '0');
    assert.match(await page.$eval('dialog [aria-live="polite"]', el => el.textContent ?? ''), /۱۰۰٬۰۰۰.*۰ تومان.*۰٪/s);
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('dialog[open]', { hidden: true, timeout: 5000 });
    assert.match(await rowText(page, plainTitle), /\(۰٪\)/);
    assert.ok(await page.$(recentRow + ' ' + plainAction));
    await page.click(plainAction);
    await page.waitForSelector(slider);
    assert.equal(await page.$eval(slider, el => (el as HTMLInputElement).value), '0');
    await page.click('dialog button[aria-label="سود خودکار"]');
    assert.equal(await page.$eval(slider, el => (el as HTMLInputElement).value), '5');
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('dialog[open]', { hidden: true });
    assert.match(await rowText(page, plainTitle), /\(۵٪\)/);
    assert.deepEqual(await page.evaluate(() => (window as any).priceWrites.map(({ value, action }: any) => [value, action])), [[0, 'set'], [0, 'clear']]);
  }));

test('zero variant margin persists independently of automatic pricing and respects the product ceiling', () =>
  withCatalog('ceiling', async page => {
    await openModal(page);
    await page.waitForSelector(slider, { visible: true, timeout: 3000 });
    const track = await page.$eval(slider, el => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y + r.height / 2, width: r.width };
    });
    await page.mouse.move(track.x + track.width * 0.8, track.y);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * 0.28, track.y, { steps: 8 });
    await page.mouse.up();
    const drag = await page.$eval(selector, el => Number((el as HTMLInputElement).value));
    assert.ok(drag > 10 && drag < 25);
    await page.focus(slider);
    await page.keyboard.press('End');
    assert.equal(await page.$eval(selector, el => (el as HTMLInputElement).value), '25');
    await fillInput(page, selector, '0');
    assert.match(await page.$eval(selector, el => el.parentElement?.parentElement?.textContent ?? ''), /۱۰۰٬۰۰۰ تومان/);
    await clickText(page, 'ذخیره تنظیمات تنوع‌ها');
    await waitText(page, 'تنظیمات تنوع‌ها ذخیره شد.');
    await clickText(page, 'بستن');
    await waitRow(page, '۰٪');
    assert.match(await rowText(page, rowTitle), /\(۰٪\)/);
    await openModal(page);
    await page.waitForFunction(query => document.querySelector<HTMLInputElement>(query)?.value === '0', {}, selector);
    await page.click('dialog button[aria-label="سود خودکار"]');
    await clickText(page, 'ذخیره تنظیمات تنوع‌ها');
    await page.waitForFunction(() => (window as any).batch8Fixture.variantOverrideClears === 1);
    await clickText(page, 'بستن');
    await waitRow(page, '۵٪');
  }));

test('closing a price dialog marks only the last viewed product without toggling its showcase switch', () =>
  withCatalog('override', async page => {
    const switches = () => page.$$eval('[role="switch"]', nodes => nodes.map(n => n.getAttribute('aria-checked')));
    const before = await switches();
    assert.equal(await page.$(recentRow), null);
    await openModal(page);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    assert.ok(await page.$(recentRow + ' [title="تنظیم سود این کالا"]'));
    await page.click(plainAction);
    await page.waitForSelector('#seller-product-margin');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    assert.equal((await page.$$(recentRow)).length, 1);
    assert.ok(await page.$(recentRow + ' ' + plainAction));
    assert.deepEqual(await switches(), before);
  }));
