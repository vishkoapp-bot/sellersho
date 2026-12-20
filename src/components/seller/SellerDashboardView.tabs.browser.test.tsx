import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText } from '../../../scripts/fixtures/catalog/batch8-browser';
import { SELLER_DASHBOARD_TABS } from '../../utils/routing';

const visit = batch8Browser({
  extraStyles: [
    '/src/components/storefront/templates/showcase.css',
    '/src/components/storefront/templates/modern.css',
  ],
});
const menuButton = 'button[aria-label="باز کردن منوی پنل"]';
const mobileMenu = 'dialog[open][aria-labelledby="seller-menu-title"]';

async function selectSection(page: Page, id: string, onMobile: boolean) {
  if (onMobile) {
    await page.click(menuButton);
    await page.waitForSelector(mobileMenu, { visible: true });
  }
  const link = await page.waitForSelector(`${onMobile ? mobileMenu : 'aside'} a[data-section="${id}"]`);
  assert.ok(link);
  const group = await link.evaluateHandle(link => {
    const details = link.closest('details');
    return details && !details.open ? details.querySelector('summary') : null;
  });
  const summary = group.asElement();
  if (summary) await (await summary.toElement('summary')).click();
  await link.click();
  await page.waitForSelector(`aside a[aria-current="page"][data-section="${id}"]`);
  if (onMobile) await page.waitForSelector(mobileMenu, { hidden: true });
}

test('mobile seller menu supports keyboard navigation, direct links and store switching', { timeout: 180000 }, () =>
  visit('/?panel=seller&tab=discount-codes&seller&multi-store&membership', 320, async page => {
    await page.waitForSelector('#seller-page-title');
    assert.equal(await page.$eval('#seller-page-title', heading => heading.textContent), 'کدهای تخفیف');
    await page.focus(menuButton);
    await page.keyboard.press('Enter');
    await page.waitForSelector(mobileMenu, { visible: true });
    assert.ok(await page.$(`${mobileMenu} a[aria-current="page"][data-section="discount-codes"]`));
    await page.keyboard.press('Escape');
    await page.waitForSelector(mobileMenu, { hidden: true });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'باز کردن منوی پنل');
    await page.click(menuButton);
    const picker = await page.waitForSelector(`${mobileMenu} select`, { visible: true });
    assert.ok(picker);
    await picker.select('fixture-second-store');
    await page.waitForFunction(() => document.querySelector('header p')?.textContent === 'فروشگاه دوم');
    await page.focus(`${mobileMenu} a[data-section="support"]`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'پشتیبانی' && document.activeElement?.id === 'seller-main');
    await page.goBack();
    await page.waitForSelector('aside a[aria-current="page"][data-section="discount-codes"]');
    await page.goForward();
    await page.waitForSelector('aside a[aria-current="page"][data-section="support"]');
    await selectSection(page, 'overview', true);
    await page.waitForSelector('section[aria-label="کارهای امروز"]');
    const bell = 'header button[aria-label^="اعلان‌ها"]';
    await page.focus(bell);
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog[open][aria-labelledby="seller-notifications-title"]', { visible: true });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open][aria-labelledby="seller-notifications-title"]', { hidden: true });
    assert.equal(await page.evaluate(selector => document.activeElement?.matches(selector), bell), true);
    await page.click('main a[href*="work=follow-up"]');
    await page.waitForSelector('aside a[aria-current="page"][data-section="orders"]');
    assert.equal(new URL(page.url()).searchParams.get('work'), 'follow-up');
    await page.waitForFunction(() => document.querySelector('main [aria-label="وضعیت سفارش"] button[aria-pressed="true"]')?.textContent?.includes('نیازمند پیگیری'));
    await page.goBack();
    await page.waitForSelector('aside a[aria-current="page"][data-section="overview"]');
    await selectSection(page, 'subscription', true);
    await clickText(page, 'مدیریت فروشگاه‌ها', 'main button');
    await page.waitForFunction(() => {
      const summary = document.activeElement;
      return summary?.tagName === 'SUMMARY' && summary.textContent?.includes('فروشگاه‌های من') &&
        summary.parentElement?.hasAttribute('open');
    });
    const create = await page.waitForFunction(() => [...document.querySelectorAll<HTMLButtonElement>('main details[open] button')]
      .find(button => button.innerText.trim() === 'ساخت فروشگاه جدید'));
    const createButton = create.asElement();
    assert.ok(createButton);
    await (await createButton.toElement('button')).focus();
    await page.keyboard.press('Enter');
    const createDialog = 'dialog[open][aria-labelledby="seller-create-store-title"]';
    await page.waitForSelector(createDialog, { visible: true });
    await page.click(`${createDialog} input[type="checkbox"]`);
    await page.click(`${createDialog} button[type="submit"]`);
    await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'name');
    await page.keyboard.press('Escape');
    await page.waitForSelector(createDialog, { hidden: true });
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'ساخت فروشگاه جدید');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));

test('all seller sections open from the same grouped navigation on mobile and desktop', { timeout: 180000 }, () =>
  visit('/seller?seller', 320, async page => {
    await page.waitForSelector('#seller-page-title');
    const sections = await page.$$eval('aside a[data-section]', links => links.map(link => (link as HTMLElement).dataset.section!));
    assert.deepEqual([...sections].sort(), [...SELLER_DASHBOARD_TABS].sort());
    for (const width of [320, 1440]) {
      await page.setViewport({ width, height: 820 });
      for (const section of sections) {
        await selectSection(page, section, width < 1024);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${section} overflows at ${width}px`);
      }
    }
  }));

test('old page-builder links open Appearance and the retired subscriber link opens the overview', async () => {
  for (const [retired, current] of [['builder', 'template'], ['subscribers', 'overview']]) {
    await visit(`/?panel=seller&tab=${retired}&seller`, 390, async page => {
      await page.waitForSelector('#seller-page-title');
      assert.equal(await page.$('aside a[data-section="builder"]'), null);
      assert.equal(await page.$('aside a[data-section="subscribers"]'), null);
      assert.ok(await page.$(`aside a[aria-current="page"][data-section="${current}"]`));
    });
  }
});

test('the appearance preview uses device breakpoints and reflects the unsaved draft', () =>
  visit('/?panel=seller&tab=template&seller&template=modern&appearance-fixture', 1440, async page => {
    const previewFrame = async () => {
      const iframe = await page.waitForSelector('main iframe', { visible: true, timeout: 5000 });
      assert.ok(iframe);
      const frame = await iframe.contentFrame();
      assert.ok(frame);
      await frame.waitForSelector('.fashion-product-grid', { visible: true });
      return frame;
    };
    const columns = async () => (await previewFrame()).$eval('.fashion-product-grid', element =>
      getComputedStyle(element).gridTemplateColumns.split(' ').length);

    assert.equal(await columns(), 2, 'phone layout inside a desktop dashboard');
    await clickText(page, 'دسکتاپ', 'main button');
    await page.setViewport({ width: 320, height: 760 });
    assert.equal(await columns(), 4, 'desktop layout inside a narrow dashboard');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await clickText(page, 'موبایل', 'main button');
    const frame = await previewFrame();
    assert.equal(await frame.evaluate(() => document.documentElement.dir), 'rtl');
    assert.equal(await columns(), 2);

    const item = '#products [data-testid="product-item"]';
    assert.ok(await frame.$$eval(item, cards => cards.length > 2));
    await frame.click('header a[aria-label="جست‌وجو در ویترین"]');
    await frame.waitForSelector('input[type="search"]', { visible: true });
    await frame.type('input[type="search"]', 'کالای دیجیتال نمونه');
    await page.keyboard.press('Enter');
    await frame.waitForFunction(selector => document.querySelectorAll(selector).length === 2, {}, item);
    assert.equal(new URL(page.url()).hash, '');
    await frame.click(`${item} a.product-title-link`);
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'template');

    await page.click('button[aria-label="ویرایش نوار اطلاع‌رسانی"]');
    await page.locator('::-p-aria([name="متن اطلاع‌رسانی"][role="textbox"])').fill('پیام تازه فروشگاه');
    await frame.waitForSelector('[data-testid="store-announcement"]', { visible: true });
    assert.equal(await frame.$eval('[data-testid="store-announcement"]', node => node.textContent), 'پیام تازه فروشگاه');

    await page.click('button[role="switch"][aria-label*="همه کالاها"]');
    await frame.waitForSelector('.fashion-product-grid', { hidden: true });
    assert.ok(await page.$('#seller-page-title'));
  }));

test('invalid seller terms do not block existing stores or ask for impossible renewal', () =>
  visit('/seller?seller&renew-contract&seller-contract-invalid', 390, async page => {
    await page.waitForSelector('#seller-main');
    assert.equal(await page.$('dialog[open][aria-labelledby="seller-renew-contract-title"]'), null);
    assert.doesNotMatch(await page.$eval('#seller-main', node => node.textContent ?? ''), /قرارداد همکاری را تأیید کن/);
    await selectSection(page, 'catalog', true);
    assert.ok(await page.$('#seller-main'));
  }));

test('renewed seller contract is accepted in the shared keyboard-accessible dialog', { timeout: 180000 }, () =>
  visit('/seller?seller&renew-contract', 390, async page => {
    const modal = 'dialog[open][aria-labelledby="seller-renew-contract-title"]';
    await page.waitForSelector(modal, { visible: true });
    await page.keyboard.press('Escape');
    assert.ok(await page.$(modal));
    await page.focus(`${modal} input[type="checkbox"]`);
    await page.keyboard.press('Space');
    await page.focus(`${modal} button[type="submit"]`);
    await page.keyboard.press('Enter');
    await page.waitForSelector(modal, { hidden: true });
    await page.waitForSelector('#seller-main', { visible: true });
  }));

test('seller renewal reloads the newly published text and requires fresh consent', () =>
  visit('/seller?seller&renew-contract', 390, async page => {
    const modal = 'dialog[open][aria-labelledby="seller-renew-contract-title"]';
    const approval = `${modal} input[type="checkbox"]`;
    const submit = `${modal} button[type="submit"]`;
    const terms = `${modal} [aria-label="متن قرارداد همکاری"]`;
    await page.waitForSelector(terms, { visible: true });
    await page.click(approval);
    await page.evaluate(() => { (window as any).batch8Fixture.activeSellerContractVersion = 3; });
    await page.click(submit);
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent?.includes('متن تازه قرارداد ویترین'), { timeout: 5000 }, terms);
    assert.equal(await page.$eval(approval, input => (input as HTMLInputElement).checked), false);
    assert.equal(await page.$eval(submit, button => (button as HTMLButtonElement).disabled), true);
    await page.click(approval);
    await page.click(submit);
    await page.waitForSelector(modal, { hidden: true });
  }));
