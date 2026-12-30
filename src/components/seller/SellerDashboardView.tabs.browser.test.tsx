import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText, fillInput } from '../../../scripts/fixtures/catalog/batch8-browser';
import { SELLER_DASHBOARD_TABS } from '../../utils/routing';

const visit = batch8Browser({
  extraStyles: [
    '/src/components/storefront/templates/showcase.css',
    '/src/components/storefront/templates/modern.css',
  ],
});
// Both the mobile dock and the desktop sidebar open the same searchable directory.
const menuButton = 'nav[aria-label="ناوبری اصلی فروشنده"] button[aria-label="بیشتر"]';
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
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'بیشتر');
    const picker = await page.waitForSelector('header select', { visible: true });
    assert.ok(picker);
    await picker.select('fixture-second-store');
    await page.waitForFunction(() => document.querySelector('header p')?.textContent === 'فروشگاه دوم');
    assert.equal(new URL(page.url()).searchParams.get('shop'), 'fixture-second-store');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('header p')?.textContent === 'فروشگاه نمونه');
    await page.goForward();
    await page.waitForFunction(() => document.querySelector('header p')?.textContent === 'فروشگاه دوم');
    await page.click(menuButton);
    await page.focus(`${mobileMenu} a[data-section="support"]`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'پشتیبانی' && document.activeElement?.id === 'seller-main');
    await page.goBack();
    await page.waitForSelector('aside a[aria-current="page"][data-section="discount-codes"]');
    assert.equal(new URL(page.url()).searchParams.get('shop'), 'fixture-second-store');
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
    await page.evaluate(() => history.replaceState({ ...history.state,
      sellerOrderQuery: { shop: new URL(location.href).searchParams.get('shop'), term: 'stale-search' } }, ''));
    await page.click('main a[href*="work=follow-up"]');
    await page.waitForSelector('aside a[aria-current="page"][data-section="orders"]');
    assert.equal(new URL(page.url()).searchParams.get('work'), 'follow-up');
    assert.equal(await page.$eval('input[name="orderSearch"]', input => input.value), '');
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

test('work links keep the right shop, restore the active filter and exit without a back loop', () =>
  visit('/seller?shop=fixture-second-store&seller&multi-store&membership', 390, async page => {
    await page.waitForFunction(() => document.querySelector('header p')?.textContent === 'فروشگاه دوم');
    const storefront = 'main a[target="_blank"][aria-label*="فروشگاه عمومی"]';
    await page.waitForSelector(storefront, { visible: true });
    const overviewStorefront = await page.$eval(storefront, link => (link as HTMLAnchorElement).pathname);
    assert.equal(overviewStorefront, '/store/second-store');
    const orderLink = 'main a[href*="work=follow-up"]';
    await page.waitForSelector(orderLink, { visible: true });
    const scopedLink = await page.$eval(orderLink, link => (link as HTMLAnchorElement).search);
    assert.equal(new URLSearchParams(scopedLink).get('shop'), 'fixture-second-store');
    await page.click(orderLink);
    await page.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'سفارش‌های نیازمند پیگیری');
    await clickText(page, 'همه سفارش‌ها', 'main [aria-label="وضعیت سفارش"] button');
    assert.equal(new URL(page.url()).searchParams.get('work'), null);
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'خانه');
    await page.goForward();
    await page.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'سفارش‌ها');

    const direct = await page.openFixture('/seller?tab=catalog&work=attention&shop=fixture-second-store&seller&multi-store&membership', 1280);
    await direct.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'کالاهای نیازمند رسیدگی');
    await clickText(direct, 'بازگشت به کاتالوگ', 'main button');
    const backAddress = new URL(direct.url());
    assert.equal(backAddress.searchParams.get('work'), null);
    assert.equal(backAddress.searchParams.get('shop'), 'fixture-second-store');
    const reloaded = await page.openFixture(`${backAddress.pathname}${backAddress.search}&seller&multi-store&membership`, 390);
    await reloaded.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'انتخاب کالا' &&
      document.querySelector('header p')?.textContent === 'فروشگاه دوم');
    await clickText(reloaded, 'افزودن محصول', 'main button');
    await reloaded.waitForSelector('[aria-label="قدم‌های افزودن محصول"]', { visible: true });
    assert.equal(new URL(reloaded.url()).searchParams.get('flow'), 'add');
    await reloaded.goBack();
    await reloaded.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'انتخاب کالا');
    assert.equal(new URL(reloaded.url()).searchParams.get('shop'), 'fixture-second-store');
    const search = 'main input[type="search"][aria-label*="پلتفرم"]';
    await reloaded.click('button[aria-label="همهٔ کالاها"]');
    await fillInput(reloaded, search, 'اسپیکر');
    await selectSection(reloaded, 'pricing', true);
    await reloaded.goBack();
    await reloaded.waitForFunction(selector => (document.querySelector(selector) as HTMLInputElement)?.value === 'اسپیکر' && !!document.querySelector<HTMLElement>(selector)?.offsetHeight, {}, search);
  }));

test('an unavailable shop link shows recovery instead of the wrong shop workspace', () =>
  visit('/seller?tab=orders&seller&multi-store&shop=unavailable-store', 390, async page => {
    await page.waitForSelector('#seller-shop-unavailable', { visible: true });
    assert.equal(await page.$('main [aria-label="وضعیت سفارش"]'), null);
    assert.equal(await page.$('aside a[target="_blank"]'), null);
    await clickText(page, 'خانه فروشگاه «فروشگاه نمونه»', 'main button');
    await page.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'خانه');
    await page.click(menuButton);
    await fillInput(page, `${mobileMenu} input[type="search"]`, 'مرسوله شماره');
    await page.waitForSelector(`${mobileMenu} a[data-section="orders"]`, { visible: true });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#seller-page-title')?.textContent === 'سفارش‌ها');
    assert.equal(new URL(page.url()).searchParams.get('shop'), 'fixture-store');
  }));

test('live store result shows the reason and opens seller notifications', () =>
  visit('/seller?tab=store-setup&seller&multi-store&membership&live-store-result', 390, async page => {
    const banner = 'aside[role="status"] button';
    await page.waitForSelector(banner, { visible: true, timeout: 12000 });
    assert.match(await page.$eval(banner, el => el.textContent ?? ''), /نشانی تکراری/);
    await page.click(banner);
    await page.waitForFunction(() => document.body.innerText.includes('اعلان‌های فروشگاه') &&
      document.body.innerText.includes('نشانی تکراری') && !document.querySelector('aside[role="status"]'));
  }));

test('switching shops and returning to settings restores only that shop’s unfinished edits', () =>
  visit('/seller?tab=store-setup&seller&multi-store&membership', 390, async page => {
    const tagline = '#seller-store-tagline';
    await fillInput(page, tagline, 'شعار تازه برای فروشگاه اول');
    const picker = await page.waitForSelector('header select', { visible: true });
    assert.ok(picker);
    await picker.select('fixture-second-store');
    await page.waitForFunction(() => document.querySelector('header p')?.textContent === 'فروشگاه دوم');
    assert.notEqual(await page.$eval(tagline, node => (node as HTMLInputElement).value), 'شعار تازه برای فروشگاه اول');
    await page.goBack();
    await page.waitForFunction(selector => (document.querySelector(selector) as HTMLInputElement)?.value === 'شعار تازه برای فروشگاه اول', {}, tagline);
    await clickText(page, 'کنار گذاشتن تغییرات', 'main form button');
    await selectSection(page, 'links', true);
    await page.goBack();
    await page.waitForSelector(tagline, { visible: true });
    assert.notEqual(await page.$eval(tagline, node => (node as HTMLInputElement).value), 'شعار تازه برای فروشگاه اول');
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

test('a shop with visits but no sales has a useful report and a catalog action', () =>
  visit('/?panel=seller&tab=analytics&seller&views-only', 390, async page => {
    await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('۱۴۵ بازدید'));
    await clickText(page, 'بررسی کالاها', 'main button');
    await page.waitForSelector('aside a[aria-current=page][data-section=catalog]');
  }));

test('pricing opens the correct product editor on mobile and desktop', () =>
  visit('/?panel=seller&tab=pricing&seller&drp33=unset', 390, async page => {
    for (const width of [390, 1440]) {
      await page.setViewport({ width, height: 844 });
      await page.waitForSelector('main input[type=search]');
      await fillInput(page, 'main input[type=search]', 'تنوع‌دار');
      await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('کالای تنوع‌دار DRP-33'));
      await page.click('main button[aria-label="تنظیم سود کالای تنوع‌دار DRP-33"]');
      await page.waitForSelector('input[aria-label="درصد سود تنوع تنوع نمونه"]', { visible: true });
      await page.keyboard.press('Escape');
      await page.waitForSelector('input[aria-label="درصد سود تنوع تنوع نمونه"]', { hidden: true });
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
    const summary = `${modal} details > summary`;
    const terms = `${modal} details > p`;
    await page.waitForSelector(summary, { visible: true });
    await page.click(summary);
    await page.waitForSelector(terms, { visible: true });
    await page.click(approval);
    await page.evaluate(() => { (window as any).batch8Fixture.activeSellerContractVersion = 3; });
    await page.click(submit);
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent?.includes('متن تازه قرارداد ویترین'), { timeout: 5000 }, terms);
    if (await page.$(`${modal} details:not([open]) > summary`)) await page.click(summary);
    await page.waitForSelector(terms, { visible: true });
    assert.equal(await page.$eval(approval, input => (input as HTMLInputElement).checked), false);
    assert.equal(await page.$eval(submit, button => (button as HTMLButtonElement).disabled), true);
    await page.click(approval);
    await page.click(submit);
    await page.waitForSelector(modal, { hidden: true });
  }));

test('direct entry into the add flow: confirmed discard really leaves the flow', () =>
  visit('/?panel=seller&tab=catalog&flow=add&seller&drp3132=picker', 390, async page => {
    const flowInput = 'input[aria-label="جست‌وجو در کالاهای کاتالوگ"]';
    await page.waitForSelector(flowInput, { visible: true, timeout: 10000 });
    await fillInput(page, flowInput, 'اسپیکر بلوتوثی تست');
    const flowSwitch = 'button[role="switch"][aria-label="انتخاب اسپیکر بلوتوثی تست برای فروشگاه"]';
    await page.waitForSelector(flowSwitch, { visible: true, timeout: 10000 });
    await page.$eval(flowSwitch, button => (button as HTMLButtonElement).click());
    await page.waitForFunction(selector =>
      document.querySelector(selector)?.getAttribute('aria-checked') === 'true', {}, flowSwitch);
    // The flow is the first history entry: browser back pops only the
    // guard sentinel and asks; confirming must exit, not strand the
    // seller in the draft (history.go(-2) has nowhere to go).
    await page.goBack();
    await clickText(page, 'دور بینداز و برو', 'dialog button');
    await page.waitForFunction(() =>
      document.querySelector('#seller-page-title')?.textContent === 'خانه');
    assert.equal(new URL(page.url()).searchParams.get('flow'), null);
    assert.equal(await page.$(flowInput), null);
  }));

test('desktop directory searches the complete menu and preserves the selected shop', () =>
  visit('/seller?seller&tab=overview&multi-store&membership', 1240, async page => {
    await page.waitForSelector('header select');
    await page.select('header select', 'fixture-second-store');
    await page.waitForFunction(() => document.querySelector('header p')?.textContent === 'فروشگاه دوم');
    await page.click('aside .seller-sections');
    await page.waitForSelector(mobileMenu, { visible: true });
    assert.equal(await page.$$eval(mobileMenu + ' a[data-section]', links => links.length), SELLER_DASHBOARD_TABS.length);
    await fillInput(page, mobileMenu + ' input[type=search]', 'تیکت');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.seller-help', { visible: true });
    assert.equal(await page.$eval('header select', node => (node as HTMLSelectElement).value), 'fixture-second-store');
  }));

test('seller help handles Persian and Arabic searches without submitting a ticket', () =>
  visit('/seller?seller&tab=support', 390, async page => {
    const search = 'input[aria-label="جست‌وجو در راهنما"]';
    await fillInput(page, search, 'اولين كالا');
    await page.waitForFunction(() => document.querySelectorAll('.seller-help summary').length === 1);
    await page.click('.seller-help summary');
    await page.waitForSelector('.seller-help details[open] p', { visible: true });
    await fillInput(page, search, 'بدون نتیجه');
    await page.waitForSelector('.seller-help [role=status]');
    await page.click('main .merchant-compose summary');
    await page.waitForSelector('main .merchant-compose textarea', { visible: true });
  }));

test('seller report filters totals, days and orders together without changing lifetime totals', () =>
  visit('/seller?seller&tab=overview', 1240, async page => {
    await page.waitForSelector('aside a[data-section=analytics]');
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = (input, init) => {
        if (!String(input).includes('/seller/analytics')) return original(input, init);
        const daily = Array.from({ length: 30 }, (_, i) => ({
          date: '2026-11-' + String(i + 1).padStart(2, '0'), orders: 1, revenue: 10,
        }));
        return Promise.resolve(Response.json({
          daily, orderCount: 35, totalRevenue: 350, sellerProfit: 0, avgOrderValue: 10, views: 100,
        }));
      };
    });
    await page.click('aside a[data-section=analytics]');
    await page.waitForSelector('.seller-period');
    const read = () => page.$eval('.seller-period', section => [
      section.querySelector('.seller-sales-total')?.textContent,
      section.querySelectorAll('svg rect').length,
      section.querySelector('.merchant-meta')?.textContent,
    ]);
    assert.deepEqual(await read(), ['۷۰', 7, '۷ سفارش در این بازه']);
    await clickText(page, '۳۰ روز اخیر', '.seller-period button');
    assert.deepEqual(await read(), ['۳۰۰', 30, '۳۰ سفارش در این بازه']);
    await clickText(page, 'انتخاب بازه', '.seller-period button');
    await page.select('.seller-period label:first-child select', '12');
    await page.select('.seller-period label:last-child select', '14');
    assert.deepEqual(await read(), ['۳۰', 3, '۳ سفارش در این بازه']);
    assert.match(await page.$eval('.seller-metrics', el => el.textContent || ''), /۳۵۰/);
  }));
