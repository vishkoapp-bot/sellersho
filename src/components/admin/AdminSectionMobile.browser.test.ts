import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';
import { adminNavigationFor } from './AdminNavigation';

const visit = batch8Browser({ entryPoint: 'scripts/fixtures/catalog/admin-mobile.provider.tsx', inlineVazirmatn: true });
const sections = adminNavigationFor('super_admin').flatMap(group => group.items);
test('super admin groups preserve the full menu and warehouse restrictions', () => {
  assert.equal(adminNavigationFor('super_admin').length, 7);
  assert.equal(sections.length, 37);
  assert.equal(new Set(sections.map(item => item.id)).size, 37);
  const scoped = adminNavigationFor('super_admin', true).flatMap(group => group.items.map(item => item.id));
  assert.deepEqual(sections.filter(item => !scoped.includes(item.id)).map(item => item.id).sort(),
    ['historical-reconciliation', 'operations', 'warehouses']);
});

const menuButton = 'button[aria-label="باز کردن منوی پنل"]';
test('supplier price rules and cumulative approval fit mobile', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=supplier-prices', 390, async page => {
    await waitText(page,'بالاتر از سقف');
    await page.$eval('#admin-main fieldset', el=>el.closest('details')!.querySelector('summary')!.click());
    await page.select('#admin-main fieldset select','cat-test');
    await fillInput(page,'#admin-main input[inputmode=numeric]','۱۴');
    await fillInput(page,'#admin-main input[inputmode=decimal]','٧٫٥');
    assert.equal(await page.$eval('#admin-main fieldset select',el=>(el as HTMLSelectElement).value),'cat-test');
    await clickText(page,'ذخیره برای این دسته');
    await waitText(page,'سقف جدید ذخیره شد');
    assert.equal(await hasOverflow(page),false);
    await clickText(page,'تأیید و اعمال');
    await waitText(page,'قیمت تأیید و اعمال شد');
    await waitText(page,'تأیید مدیر');
    assert.equal(await hasOverflow(page),false);
  }));
const fixtureReference = 'FIXTURE-REFERENCE-' + '7'.repeat(90);

const hasOverflow = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('#admin-main')!;
  return main.scrollWidth - main.clientWidth > 1 || document.documentElement.scrollWidth > innerWidth;
});

test('every admin section opens from the mobile menu and fits at 320px and 390px', { timeout: 180000 }, () =>
  visit('/admin?admin=super', 320, async page => {
    await page.waitForSelector('#admin-main');
    const issues: string[] = [];
    for (const width of [320, 390]) {
      await page.setViewport({ width, height: 760 });
      for (const { id, label } of sections) {
        await page.evaluate(() => { delete window.__sellershoLastError; });
        await page.tap(menuButton);
        const link = `dialog[open] a[data-section="${id}"]`;
        await page.waitForSelector(link);
        await page.$eval(link, item => {
          const group = item.closest('details');
          if (group && !group.open) group.querySelector('summary')?.click();
          item.scrollIntoView({ block: 'nearest' });
        });
        await page.tap(link);
        await page.waitForSelector(`aside a[data-section="${id}"][aria-current="page"]`);
        assert.equal(await page.$eval('#admin-page-title', heading => heading.textContent), label);
        await page.evaluate(async () => { await document.fonts.ready; });
        const renderError = await page.evaluate(() => window.__sellershoLastError?.message);
        if (renderError) issues.push(`${width}px/${id} render error: ${renderError}`);
        if (await hasOverflow(page)) issues.push(`${width}px/${id}`);
      }
    }
    assert.deepEqual(issues, [], 'admin sections that extend beyond the viewport');
  }));

test('failed callback history can be reloaded and long gateway references wrap on a phone', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=finance-callback-retries&fail-first', 320, async page => {
    await waitText(page, 'خطای نمونه هنگام دریافت پرداخت‌های ناموفق');
    await page.waitForSelector('#admin-main [role="alert"]', { timeout: 2500 });
    await clickText(page, 'تلاش دوباره');
    await waitText(page, fixtureReference);
    assert.equal(await hasOverflow(page), false);
    assert.equal(await page.$('#admin-main [role="alert"]'), null);
    const search = '.admin-list-search input';
    await fillInput(page, search, '۷٧7');
    assert.ok(await page.$eval('#admin-main', el => el.textContent?.includes('FIXTURE-REFERENCE')));
    await fillInput(page, search, 'missing-record');
    await waitText(page, 'نتیجه‌ای پیدا نشد.');
    await page.click('.admin-list-search button');
    await waitText(page, fixtureReference);
  }));

test('super-admin can page, find a registration by business name and open its profile on mobile', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=users', 320, async page => {
    const section = '[aria-labelledby="admin-users-title"]';
    const list = `${section} ul[aria-label="حساب‌های کاربری"]`;
    await waitText(page, 'مینا کیان');
    assert.match(await page.$eval(list, node => node.textContent ?? ''), /مشتری، دراپ‌شیپر/);
    await clickText(page, 'نمایش بیشتر', `${section} button`);
    await waitText(page, 'آوا رضایی');
    assert.equal(await page.$$eval(`${list} li`, rows => rows.length), 2);
    await fillInput(page, `${section} input[type="search"]`, 'شرکت کیان');
    await page.waitForFunction(selector => document.querySelectorAll(`${selector} li`).length === 1 &&
      document.querySelector(selector)?.textContent?.includes('آوا رضایی'), {}, list);
    await page.click(`${list} button`);
    await waitText(page, 'directory-fixture@example.invalid');
    const dialog = 'dialog[aria-labelledby="admin-user-profile-title"]';
    await page.click(`${dialog} details summary`);
    assert.match(await page.$eval(dialog, node => node.textContent ?? ''), /شرکت کیان.*نسخهٔ ثبت‌شدهٔ قرارداد۴.*قم/s);
    assert.match(await page.$eval(`${dialog} details`, node => node.textContent ?? ''), /۳.*ارسال مستقیم.*فعال.*تأمین کالای دیجیتال/s);
    assert.equal(await page.$eval(dialog, node => node.scrollWidth - node.clientWidth > 1), false);
    await page.keyboard.press('Escape');
    await page.waitForSelector(dialog, { hidden: true });
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.includes('آوا رضایی')), true);
    await fillInput(page, `${section} input[type="search"]`, 'بدون نتیجه');
    await waitText(page, 'حسابی با این جست‌وجو پیدا نشد.');
    await clickText(page, 'پاک کردن فیلترها', `${section} button`);
    await waitText(page, 'مینا کیان');
    assert.equal(await hasOverflow(page), false);
  }));

test('central Tapin test, save and saved connection on mobile', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=warehouses', 320, async page => {
    const section = '[aria-labelledby="central-tapin"]';
    await page.waitForSelector(section + ' input');
    await fillInput(page, section + ' input', 'central');
    await fillInput(page, section + ' input[type=password]', 'mock-value');
    await clickText(page, 'تست اتصال', section + ' button');
    await waitText(page, 'هنوز ذخیره نشده است');
    await clickText(page, 'بررسی و ذخیره', section + ' button');
    await waitText(page, 'تنظیمات ذخیره شد');
    assert.equal(await page.$eval(section + ' input[type=password]', el => (el as HTMLInputElement).value), '');
    await clickText(page, 'تست اتصال', section + ' button');
    await waitText(page, 'اتصال ذخیره‌شده برقرار است');
    assert.equal(await hasOverflow(page), false);
  }));

test('user profile reveals its storefront and opens the public link', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=users', 320, async page => {
    await waitText(page, 'مینا کیان');
    await page.click('[aria-labelledby="admin-users-title"] ul[aria-label="حساب‌های کاربری"] button');
    const dialog = 'dialog[aria-labelledby="admin-user-profile-title"]';
    await page.waitForSelector(`${dialog} details`);
    await page.click(`${dialog} details summary`);
    const link = `${dialog} a[href="/store/kian-shop"]`;
    assert.equal(await page.$eval(link, node => (node as HTMLAnchorElement).target), '_blank');
    assert.match(await page.$eval(`${dialog} details`, node => node.textContent ?? ''), /ویترین کیان.*۳.*پیشنهادهای منتخب/s);
    assert.equal(await page.$eval(dialog, node => node.scrollWidth - node.clientWidth > 1), false);
  }));

test('warehouse capacity load can be retried and a failed update is reported as a failure', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=warehouses&fail-first', 320, async page => {
    await waitText(page, 'ظرفیت واقعی جایگاه‌ها');
    await page.waitForSelector('#admin-main [role="alert"]', { timeout: 2500 });
    await clickText(page, 'تلاش دوباره');
    await waitText(page, 'MOBILE-BIN-01');
    assert.equal(await hasOverflow(page), false);
    await clickText(page, 'ذخیره ظرفیت');
    await waitText(page, 'خطای نمونه هنگام ذخیره ظرفیت');
    assert.match(await page.$eval('#admin-main [role="alert"]', element => element.textContent ?? ''), /خطای نمونه هنگام ذخیره ظرفیت/);
  }));

test('a warehouse return address can be edited with Persian postal digits on a phone', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=warehouses', 320, async page => {
    const section = '[aria-labelledby="warehouse-return-address-title"]';
    await waitText(page, 'انبار مرکزی نمونه');
    await page.click(`${section} summary`);
    await page.type(`${section} textarea`, 'نشانی آزمایشی، پلاک ۱۴');
    await fillInput(page, `${section} input`, '۳۷۱۸۶۱۲۳۴۵');
    await clickText(page, 'ذخیرهٔ نشانی', `${section} button`);
    await waitText(page, 'نشانی ارسال مرجوعی ذخیره شد.');
    assert.equal(await page.$eval(`${section} input`, (input: HTMLInputElement) => input.value), '3718612345');
    const saved = await page.evaluate(() => (window as any).adminMobileFixture.warehouseReturnAddress);
    assert.equal(saved.returnAddress, 'نشانی آزمایشی، پلاک ۱۴');
    assert.equal(saved.returnPostalCode, '3718612345');
    assert.equal(await hasOverflow(page), false);
  }));

test('storage fee calculation requires loaded settings and explicit confirmation', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=storage-fee-settings&fail-first', 320, async page => {
    await waitText(page, 'خطای نمونه هنگام دریافت تعرفه‌ها');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('#admin-main button')]
      .find(node => node.textContent?.trim() === 'اجرای محاسبه هزینه انبارداری')?.disabled), true);
    await clickText(page, 'تلاش دوباره');
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLButtonElement>('#admin-main button')]
      .some(node => node.textContent?.trim() === 'اجرای محاسبه هزینه انبارداری' && !node.disabled));
    await clickText(page, 'اجرای محاسبه هزینه انبارداری');
    await page.waitForSelector('dialog[open]', { visible: true });
    assert.equal(await page.evaluate(() => (window as any).adminMobileFixture.storageRuns.length), 0);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    assert.equal(await page.evaluate(() => (window as any).adminMobileFixture.storageRuns.length), 0);
    await clickText(page, 'اجرای محاسبه هزینه انبارداری');
    await clickText(page, 'تأیید و اجرای محاسبه', 'dialog[open] button');
    await waitText(page, 'محاسبه هزینه انبارداری اجرا شد.');
    assert.equal(await page.evaluate(() => (window as any).adminMobileFixture.storageRuns.length), 1);
  }));

test('the box editor waits for a successful catalogue read before enabling writes', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=warehouses&fail-tapin', 320, async page => {
    await waitText(page, 'خطای نمونه هنگام دریافت کاتالوگ جعبه‌ها');
    const saveText = 'ذخیره کاتالوگ جعبه‌ها';
    assert.doesNotMatch(await page.$eval('#admin-main', main => main.textContent ?? ''), new RegExp(saveText));
    await clickText(page, 'تلاش دوباره');
    const title = await page.waitForFunction(() => [...document.querySelectorAll<HTMLInputElement>('#admin-main input')]
      .some(input => input.value === 'جعبه نمونه'));
    assert.ok(title);
    assert.equal(await hasOverflow(page), false);
    assert.match(await page.$eval('#admin-main', main => main.textContent ?? ''), new RegExp(saveText));
  }));

test('connected payouts show real queue failures and hide illustrative transfers', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=finance-payouts&fail-first', 390, async page => {
    await page.waitForSelector('#admin-main');
    assert.doesNotMatch(await page.$eval('#admin-main', element => element.textContent ?? ''), /PAY-701|PAY-702/);
    await page.waitForSelector('#admin-main [role="alert"]', { timeout: 2500 });
    await clickText(page, 'تلاش دوباره');
    await waitText(page, 'گیرنده یک');
    assert.equal(await hasOverflow(page), false);
  }));

test('a pending transfer keeps its bank reference attached to the chosen recipient', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=finance-payouts', 320, async page => {
    await waitText(page, 'گیرنده یک');
    await clickText(page, 'ثبت انتقال بانکی');
    const input = '#admin-main input[placeholder="شماره پیگیری انتقال بانکی"]';
    await fillInput(page, input, 'REF-FIRST');
    await clickText(page, 'تأیید واریز و ثبت سند');
    await page.waitForFunction(() => (window as any).adminMobileFixture.pendingTransfers.length === 1);
    await clickText(page, 'ثبت انتقال بانکی');
    assert.equal(await page.$eval(input, node => (node.closest('article') ?? node.parentElement?.parentElement)?.textContent?.includes('گیرنده یک')), true);
    await page.evaluate(() => (window as any).adminMobileFixture.finishTransfer());
    await waitText(page, 'خطای نمونه هنگام ثبت واریز');
    assert.equal(await page.$eval(input, node => node.value), 'REF-FIRST');
    await clickText(page, 'ثبت انتقال بانکی');
    assert.equal(await page.$eval(input, node => node.value), '');
  }));

test('finance specialists can read approved payouts without a transfer confirmation control', { timeout: 60000 }, () =>
  visit('/admin?admin=finance&section=finance-payouts', 390, async page => {
    await waitText(page, 'گیرنده یک');
    assert.doesNotMatch(await page.$eval('#admin-main', element => element.textContent ?? ''), /ثبت انتقال بانکی/);
  }));

test('a payout is not removed from the queue without acknowledgement for that payout', () =>
  visit('/admin?admin=super&section=finance-payouts&truncated-transfer', 390, async page => {
    await waitText(page, 'گیرنده یک');
    await clickText(page, 'ثبت انتقال بانکی');
    const input = '#admin-main input[placeholder="شماره پیگیری انتقال بانکی"]';
    await fillInput(page, input, 'REF-CONFIRM');
    await clickText(page, 'تأیید واریز و ثبت سند');
    await page.waitForFunction(() => (window as any).adminMobileFixture.pendingTransfers.length === 1);
    await page.evaluate(() => (window as any).adminMobileFixture.finishTransfer());
    await waitText(page, 'تأیید ثبت واریز دریافت نشد.');
    assert.equal(await page.$eval(input, node => node.value), 'REF-CONFIRM');
    await waitText(page, 'گیرنده یک');
  }));

test('banner edits retain their new placement, content and visibility', () =>
  visit('/admin?admin=super&section=banners&seed-banners', 320, async page => {
    await waitText(page, 'بنر نمونه برای ویرایش');
    await page.click('button[aria-label="ویرایش بنر نمونه برای ویرایش"]');
    await page.waitForSelector('dialog[open] form');
    await fillInput(page, 'dialog input[name="bannerTitle"]', 'بنر ویرایش‌شده');
    await page.select('dialog select[name="bannerPosition"]', 'promo');
    await page.click('dialog input[type="checkbox"]');
    await clickText(page, 'ذخیره بنر');
    await waitText(page, 'بنر ذخیره شد.');
    await waitText(page, 'بنر ویرایش‌شده');
    await waitText(page, 'غیرفعال');
    assert.equal(await page.$eval('#admin-main select', select => select.value), 'promo');
    assert.equal(await hasOverflow(page), false);
  }));

test('the live anti-fraud report does not show the sample widget publishing controls', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=ad-network', 320, async page => {
    await waitText(page, 'کمپین نمونه');
    assert.doesNotMatch(await page.$eval('#admin-main', element => element.textContent ?? ''), /تعریف بنر آماده جدید/);
    const reportWindow = await page.waitForSelector('select[aria-label="بازهٔ گزارش"]', { visible: true });
    assert.ok(reportWindow);
    await reportWindow.select('30');
    await waitText(page, 'کمپین نمونه');
    assert.equal(await hasOverflow(page), false);
  }));

test('the connected reconciliation view never offers a simulated Shaparak lookup', { timeout: 60000 }, () =>
  visit('/admin?admin=finance&section=finance-reconciliation', 390, async page => {
    await page.waitForSelector('#admin-main');
    assert.equal(await page.$('#admin-main form'), null);
    assert.doesNotMatch(await page.$eval('#admin-main', element => element.textContent ?? ''), /TXN-88091/);
    assert.ok(await page.$('#admin-main a[href="/admin?section=finance-pending-payments"]'));
    assert.equal(await page.$('#admin-main a[href="/admin?section=finance-callback-retries"]'), null);
    await page.tap('#admin-main a[href="/admin?section=finance-pending-payments"]');
    await waitText(page, fixtureReference);
  }));

test('connected campaigns and warehouses do not offer simulated settings writes', { timeout: 60000 }, async () => {
  await visit('/admin?admin=super&section=campaigns', 320, async page => {
    await page.waitForSelector('#admin-main');
    assert.doesNotMatch(await page.$eval('#admin-main', element => element.textContent ?? ''), /ذخیره بودجه|ذخیره سهمیه|حذف طرح/);
    assert.equal(await page.$('#admin-main form'), null);
  });
  await visit('/admin?admin=super&section=warehouses', 390, async page => {
    await waitText(page, 'MOBILE-BIN-01');
    assert.doesNotMatch(await page.$eval('#admin-main', element => element.textContent ?? ''), /WH-TEH-01|به‌روزرسانی تعرفه خدمات انبار/);
    await waitText(page, 'پیش‌نمایش فهرست پست تاپین');
  });
});

test('connected storefronts show real records and the approval inbox without local-only actions', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=stores', 320, async page => {
    await waitText(page, 'ویترین در انتظار');
    assert.equal(await page.$eval('a[aria-label="مشاهده ویترین فروشگاه مرکزی در تب جدید"]', link => link.getAttribute('href')), '/');
    assert.equal(await page.$('button[aria-label="مشاهده پرونده فروشگاه مرکزی"]'), null);
    assert.equal(await page.$eval('a[aria-label="مشاهده ویترین ویترین نمونه در تب جدید"]', link => link.getAttribute('href')), '/store/sample-shop');
    assert.equal(await page.$('a[aria-label="مشاهده ویترین ویترین در انتظار در تب جدید"]'), null);
    const search = '#admin-main input[aria-label="جست‌وجوی نام، نامک یا مالک ویترین"]';
    await fillInput(page, search, 'مالک دوم');
    assert.equal(await page.$eval(search, input => (input as HTMLInputElement).value), 'مالک دوم');
    await page.waitForFunction(() => !document.querySelector('#admin-main a[href="/store/sample-shop"]') &&
      document.querySelector('#admin-main')?.textContent?.includes('ویترین در انتظار'));
    await page.select('#admin-main select', 'active');
    await waitText(page, 'ویترینی با این فیلترها پیدا نشد.');
    assert.doesNotMatch(await page.$eval('#admin-main', main => main.textContent ?? ''), /تعلیق فروشگاه|پلن: طلایی|شناسنامه ویترین|NaN/);
    await clickText(page, 'صندوق تأییدها');
    await waitText(page, 'درخواست تغییر نام ویترین نمونه');
    assert.match(await page.$eval('#admin-main [aria-label="نوع درخواست"] [aria-pressed=true]', node => node.textContent ?? ''), /تغییرات فروشگاه/);
    assert.equal(await hasOverflow(page), false);
    await clickText(page, 'تأیید و اعمال');
    await waitText(page, 'درخواستی در این صف وجود ندارد.');
  }));

const storeChanges = '#admin-main a[href="/admin?section=approvals&filter=stores"]';
test('live approval banner and previously read drawer notice target only the exact request', () =>
  visit('/admin?admin=super&mixed-inbox&live-notice', 360, async page => {
    await waitText(page, 'درخواست جدید تغییر نشانی');
    await page.click('aside[role=status] button');
    await waitText(page, 'mountain-shop');
    assert.equal(new URL(page.url()).searchParams.get('request'), 'address');
    assert.equal(await page.$$eval('#admin-main article', rows => rows.length), 1);
    await clickText(page, 'مشاهدهٔ کل صندوق');
    await waitText(page, 'عنوان جدید');
    await page.click('header button[aria-label^="اعلان‌ها"]');
    await waitText(page, 'بررسی همین درخواست');
    await clickText(page, 'بررسی همین درخواست');
    await waitText(page, 'درخواست انتخاب‌شده از اعلان');
    await waitText(page, 'mountain-shop');
    assert.equal(await page.$$eval('#admin-main article', rows => rows.length), 1);
    assert.equal(await hasOverflow(page), false);
  }));

test('an old approval URL never falls back to another request', () =>
  visit('/admin?admin=super&mixed-inbox&section=approvals&request=finished', 320, async page => {
    await waitText(page, 'این درخواست دیگر در صف بررسی نیست.');
    assert.equal(await page.$('#admin-main article'), null);
  }));
const filters = '#admin-main [aria-label="نوع درخواست"]';

for (const [role, width] of [['super', 320], ['admin', 1366]] as const) {
  test(`store changes shortcut and visible approval menu for ${role} at ${width}px`, { timeout: 60000 }, () =>
    visit(`/admin?admin=${role}&mixed-inbox`, width, async page => {
      await page.waitForSelector(storeChanges, { visible: true });
      await page.waitForFunction(selector => /[۴4] در انتظار تأیید/.test(document.querySelector(selector)?.textContent ?? ''), {}, storeChanges);
      assert.ok(await page.$eval(storeChanges, node => node.getBoundingClientRect().bottom <= innerHeight));
      assert.equal(await hasOverflow(page), false);
      if (width === 320) await page.click(menuButton);
      const menu = width === 320 ? 'dialog[open]' : 'aside';
      const entry = menu + ' a[data-section="approvals"]';
      await page.waitForSelector(entry, { visible: true });
      assert.equal(await page.$eval(entry, node => node.closest('details')), null, 'the approvals shortcut should be a top-level link');
      if (width === 320) await page.keyboard.press('Escape');
      await page.click(storeChanges);
      await waitText(page, 'عنوان جدید');
      await waitText(page, 'برای همین تغییر باز است');
      await waitText(page, 'فروشگاه کوهستان');
      await waitText(page, 'old-shop');
      await waitText(page, 'shop.example.invalid');
      const mainText = () => page.$eval('#admin-main', node => node.textContent ?? '');
      assert.doesNotMatch(await mainText(), /پیشنهاد کالای جداگانه/);
      assert.match(await page.$eval(filters + ' [aria-pressed=true]', el => el.textContent ?? ''), /تغییرات فروشگاه/);
      assert.equal(await hasOverflow(page), false);
      await fillInput(page, 'input[aria-label="جستجوی درخواست‌ها"]', 'old-shop');
      assert.doesNotMatch(await mainText(), /عنوان جدید/);
      await waitText(page, 'mountain-shop');
      await fillInput(page, 'input[aria-label="جستجوی درخواست‌ها"]', '');
      await page.click(filters + ' button:first-child');
      await waitText(page, 'پیشنهاد کالای جداگانه');
      assert.equal(new URL(page.url()).searchParams.has('filter'), false);
      await page.click(filters + ' button:nth-child(2)');
      assert.equal(new URL(page.url()).searchParams.get('filter'), 'stores');
      await clickText(page, 'تأیید و اعمال');
      await page.waitForFunction(() => !document.querySelector('#admin-main')?.textContent?.includes('عنوان جدید'));
      assert.doesNotMatch(await mainText(), /برای همین تغییر باز است/);
      await page.goBack();
      await page.waitForFunction(selector => /[۳3] در انتظار تأیید/.test(document.querySelector(selector)?.textContent ?? ''), {}, storeChanges);
      await page.goForward();
      await waitText(page, 'نام دوم');
      assert.doesNotMatch(await mainText(), /پیشنهاد کالای جداگانه/);
    }));
}

test('store changes can be opened even if overview counts fail', () =>
  visit('/admin?admin=super&mixed-inbox&failed-alerts', 390, async page => {
    await waitText(page, 'هشدارهای مدیریت دریافت نشدند');
    await page.click(storeChanges);
    await waitText(page, 'عنوان جدید');
  }));

test('finance account cannot open store changes by a direct link', () =>
  visit('/admin?admin=finance&mixed-inbox&section=approvals&filter=stores', 390, async page => {
    await waitText(page, 'این بخش برای حساب شما در دسترس نیست');
    assert.equal(await page.$('a[data-section="approvals"], ' + storeChanges + ', ' + filters), null);
    assert.doesNotMatch(await page.$eval('#admin-main', node => node.textContent ?? ''), /فروشگاه کوهستان/);
  }));

test('admin menu search and alert open the store changes even without individual notices', () =>
  visit('/admin?admin=super&mixed-inbox', 390, async page => {
    await page.locator(menuButton).click();
    const menu = 'dialog[open][aria-labelledby="admin-menu-title"]';
    await fillInput(page, menu + ' input', 'تغییر نام فروشگاه');
    await page.waitForSelector(menu + ' a[data-section="approvals"]', { visible: true });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForSelector(menu, { hidden: true });
    await page.click('header button[aria-label^="اعلان‌ها"]');
    const alert = 'dialog[open] section[aria-label="هشدارهای نیازمند رسیدگی"] button';
    await page.waitForSelector(alert, { visible: true });
    await page.click(alert);
    await waitText(page, 'عنوان جدید');
    assert.match(page.url(), /section=approvals&filter=stores/);
    assert.doesNotMatch(await page.$eval('#admin-main', n => n.textContent ?? ''), /پیشنهاد کالای جداگانه/);
  }));

test('store review details, filter, rejection reason and cancellation on a phone', () =>
  visit('/admin?admin=super&section=approvals&filter=stores&mixed-inbox&test-rejection&long-address', 320, async page => {
    await waitText(page, 'عنوان جدید');
    const type = 'select[aria-label="فیلتر نوع درخواست"]';
    await page.select(type, 'store_slug');
    await waitText(page, 'mountain-shop');
    assert.equal(await hasOverflow(page), false);
    assert.doesNotMatch(await page.$eval('#admin-main', n => n.textContent ?? ''), /عنوان جدید/);
    await page.select(type, 'store_name');
    await page.click('button[aria-label="مشاهده جزئیات تغییر نام اول"]');
    await waitText(page, 'شناسهٔ درخواست');
    assert.ok(await page.$eval('dialog[open]', d => d.scrollWidth <= d.clientWidth + 1));
    await page.keyboard.press('Escape');
    await clickText(page, 'رد درخواست');
    await clickText(page, 'انصراف');
    await waitText(page, 'عنوان جدید');
    await clickText(page, 'رد درخواست');
    await fillInput(page, 'dialog[open] textarea', 'نام تکراری است');
    await clickText(page, 'ثبت رد درخواست');
    await page.waitForFunction(() => !document.querySelector('#admin-main')?.textContent?.includes('عنوان جدید'));
    await waitText(page, 'نام دوم');
    assert.equal(await hasOverflow(page), false);
  }));

test('super admin opens a store change directly and retries a mismatched receipt', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=approvals&wrong-receipt', 320, async page => {
    await waitText(page, 'نام پیشین');
    await waitText(page, 'ویترین تازه');
    assert.equal(await hasOverflow(page), false);
    await clickText(page, 'تأیید و اعمال');
    await waitText(page, 'ثبت تصمیم تأیید نشد');
    await waitText(page, 'ویترین تازه');
    await clickText(page, 'تأیید و اعمال');
    await waitText(page, 'درخواستی در این صف وجود ندارد.');
  }));

test('unpaid order details and manual-payment action fit on the same phone-width card', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=finance-pending-payments', 320, async page => {
    await waitText(page, fixtureReference);
    const summary = await page.waitForSelector('#admin-main [aria-labelledby=unpaid-order-heading] summary', { visible: true });
    assert.ok(summary);
    const geometry = await summary.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return { visible: rect.left >= 0 && rect.right <= innerWidth, height: rect.height };
    });
    assert.ok(geometry.visible && geometry.height >= 44, JSON.stringify(geometry));
    await summary.tap();
    await waitText(page, 'نوع مدرک موردنیاز هنوز از طرف مالک مشخص نشده است');
    assert.equal(await hasOverflow(page), false);
    assert.equal(await page.$eval('details button[type="submit"]', button => button.disabled), true);
  }));


test('audit history displays server rows, retries failures and filters the server records on mobile', () =>
  visit('/admin?admin=super&section=audit-logs&fail-audit', 320, async page => {
    await waitText(page, 'خطای نمونه هنگام دریافت سوابق');
    await clickText(page, 'تلاش دوباره');
    await waitText(page, 'ثبت نمونه از سرور');
    assert.equal(await hasOverflow(page), false);
    await page.select('select[aria-label="دستهٔ رویداد"]', 'catalog');
    await waitText(page, 'سابقه‌ای مطابق فیلتر ثبت نشده است.');
    assert.doesNotMatch(await page.$eval('#admin-main', main => main.textContent ?? ''), /ثبت نمونه از سرور/);
  }));

test('SMS settings cannot overwrite server configuration until an acknowledged read', () =>
  visit('/admin?admin=super&section=sms&fail-sms', 320, async page => {
    await waitText(page, 'خطای نمونه هنگام دریافت تنظیمات پیامک');
    assert.equal(await page.$('#sms-settings-save'), null);
    assert.deepEqual(await page.evaluate(() => (window as any).adminMobileFixture.smsWrites), []);
    await clickText(page, 'تلاش دوباره');
    await page.waitForSelector('#sms-settings-save');
    await waitText(page, 'اعتبار در دسترس نیست');
    await page.click('#sms-settings-save');
    await waitText(page, 'تنظیمات ذخیره شد.');
    assert.deepEqual(await page.evaluate(() => (window as any).adminMobileFixture.smsWrites), [{
      enabled: true, baseUrl: 'https://provider.example', sender: '+983000505', patternCode: 'fixture-pattern',
    }]);
    assert.equal(await hasOverflow(page), false);
  }));

test('super admin compares the published product with its amendment before approving it', { timeout: 60000 }, () =>
  visit('/admin?admin=super&supplier-edit&section=approvals', 390, async page => {
    await waitText(page, 'مقایسه و بررسی تغییر');
    await clickText(page, 'مقایسه و بررسی تغییر');
    await waitText(page, 'نام قبلی کالا');
    await waitText(page, 'نام پیشنهادی کالا');
    assert.equal(await page.$eval('dialog[open]', d => d.scrollWidth > d.clientWidth), false);
    await clickText(page, 'تأیید درخواست');
    await page.waitForSelector('dialog[open]', { hidden: true });
    await page.waitForFunction(() => !document.querySelector('#admin-main article'));
    assert.equal(await hasOverflow(page), false);
  }));

test('super admin sees grouped SKU stock and price in one review', { timeout: 60000 }, () =>
  visit('/admin?admin=super&supplier-edit&revision&section=approvals', 390, async page => {
    await waitText(page, 'مقایسه و بررسی تغییر');
    await clickText(page, 'مقایسه و بررسی تغییر');
    await waitText(page, 'کیف آبی');
    await waitText(page, 'شمارش');
    await waitText(page, '۱۲٬۰۰۰');
    const current = 'dialog [aria-current="true"].review-difference';
    await page.waitForSelector(current + ':focus');
    assert.match(await page.$eval(current, el => el.textContent ?? ''), /کیف آبی/);
    assert.match(await page.$eval(current + ' .review-proposed', el => el.textContent ?? ''), /۰/);
    await page.click('dialog [aria-label="تغییر بعدی"]');
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent?.includes('۱۲٬۰۰۰'), {}, current);
    assert.ok(await page.$('dialog [aria-label="تغییر بعدی"]:disabled'));
    await page.click('dialog [aria-label="تغییر قبلی"]');
    assert.ok(await page.$('dialog [aria-label="تغییر قبلی"]:disabled'));
    assert.equal(await page.$eval('dialog[open]', d => d.scrollWidth > d.clientWidth), false);
    await clickText(page, 'تأیید درخواست');
    await page.waitForSelector('dialog[open]', { hidden: true });
    await page.waitForFunction(() => !document.querySelector('#admin-main article'));
  }));

test('amendment comparison pairs old and proposed photos and filters unchanged fields', { timeout: 60000 }, () =>
  visit('/admin?admin=super&supplier-edit&photos&section=approvals', 390, async page => {
    await clickText(page, 'مقایسه و بررسی تغییر');
    await waitText(page, 'حذف تنوع · مدل سبز');
    await waitText(page, 'افزودن تنوع · مدل مشکی');
    assert.equal(await page.$eval('dialog[open]', d => d.textContent?.includes('مشترک')), false);
    assert.equal(await page.$$eval('dialog[open] img', nodes => nodes.length), 4);
    for (const width of [320, 390, 1440]) {
      await page.setViewport({ width, height: 900 });
      assert.equal(await page.$eval('dialog[open]', d => d.scrollWidth > d.clientWidth), false);
    }
    const jump = 'dialog [aria-label="رفتن به تغییر"]';
    const last = await page.$eval(jump + ' option:last-child', option => (option as HTMLOptionElement).value);
    await page.select(jump, last);
    await page.waitForSelector('.review-difference:last-child:focus');
    assert.ok(await page.$('dialog [aria-label="تغییر بعدی"]:disabled'));
    await clickText(page, 'رد درخواست');
    await page.waitForSelector('dialog textarea');
  }));

for (const central of [true, false]) test('super admin edits published catalog item ' + (central ? 'central' : 'supplier'), { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=catalog&edit-catalog' + (central ? '&central' : ''), 390, async page => {
    await clickText(page, 'ویرایش کالا');
    const field = '.supply-proposal input[id$="-title"]';
    await page.waitForSelector(field);
    assert.equal(await hasOverflow(page), false);
    await page.focus(field);
    await page.keyboard.press('End');
    await page.keyboard.sendCharacter(' جدید');
    await page.click('.supply-progress li:nth-child(2) button');
    await page.waitForSelector('.proposal-editor fieldset');
    assert.equal(await page.$eval('.proposal-editor', el => el.textContent?.includes('قیمت پیشنهادی شما')), !central);
    if (!central) {
      await clickText(page, 'بسته‌بندی، محدودیت خرید و تخفیف', 'summary');
      const weight = '.proposal-editor details[open] input';
      await page.focus(weight);
      await page.keyboard.down('Control');
      await page.keyboard.press('a');
      await page.keyboard.up('Control');
      await page.keyboard.sendCharacter('۴۵۰');
    }
    assert.equal(await hasOverflow(page), false);
    await page.click('.supply-progress li:last-child button');
    await clickText(page, 'ذخیره و انتشار تغییرات');
    await page.waitForSelector('.supply-proposal', { hidden: true });
    const writes = await page.evaluate(() => (window as any).adminMobileFixture.productWrites);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].version, 'snapshot1');
    if (!central) assert.deepEqual(writes[0].edits[1].changes, { weightGrams: 450 });
    assert.equal(writes[0].edits[0].changes.title, 'کیف چرمی دستی جدید');
  }));

test('desktop administration opens each permitted section and the searchable directory', { timeout: 120000 }, () =>
  visit('/admin?admin=super', 1240, async page => {
    await page.waitForSelector('#admin-main');
    for (const { id } of sections) {
      await page.$eval(`.panel-sidebar a[data-section="${id}"]`, link => (link as HTMLElement).click());
      await page.waitForSelector(`[data-admin-section="${id}"] .office-heading h1`, { visible: true });
      assert.equal(await hasOverflow(page), false, id);
      assert.equal(await page.evaluate(() => window.__sellershoLastError?.message), undefined, id);
    }
    await page.click('.office-sections');
    const menu = 'dialog[open][aria-labelledby="admin-menu-title"]';
    await page.waitForSelector(menu + ' .office-recent button');
    assert.equal(await page.$$eval(menu + ' a[data-section]', links => links.length), sections.length);
    await fillInput(page, menu + ' input[type="search"]', 'شاپرک');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-admin-section="finance-reconciliation"]');
    assert.equal(await page.$(menu), null);
    await page.click('.office-help');
    await page.waitForSelector('dialog[open] .office-guide');
    await page.keyboard.press('Escape');
    assert.equal(await page.$('dialog[open]'), null);
  }));

test('store preview follows records and filters, opens the existing dossier and leaves mobile controls intact', { timeout: 60000 }, () =>
  visit('/admin?admin=super&section=stores', 1240, async page => {
    const preview = '.office-record';
    await page.waitForSelector(preview, { visible: true });
    assert.equal(await page.$eval(preview + ' h3', el => el.textContent), 'ویترین نمونه');
    await page.click(preview + ' button[aria-label="مورد بعدی"]');
    assert.equal(await page.$eval(preview + ' h3', el => el.textContent), 'ویترین در انتظار');
    await page.click(preview + ' button[aria-label="مورد قبلی"]');
    await page.click(preview + ' .office-cta');
    await waitText(page, 'owner@example.invalid');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    await fillInput(page, '#admin-main input[type="search"]', 'مالک دوم');
    await page.waitForFunction(() => document.querySelector('.office-record h3')?.textContent === 'ویترین در انتظار');
    assert.equal(await page.$(preview + ' .office-pager'), null);
    await page.setViewport({ width: 390, height: 760 });
    await page.waitForSelector(preview, { hidden: true });
    await page.waitForSelector('.admin-dock', { visible: true });
    await waitText(page, 'ویترین در انتظار');
    assert.equal(await hasOverflow(page), false);
  }));


test('settlement search totals the matching transfers and locks the recipient while recording payment', () =>
  visit('/admin?admin=super&section=finance-payouts', 1240, async page => {
    const search = '.admin-list-search input';
    await page.waitForSelector(search);
    await fillInput(page, search, 'IR۸۸۰۱۲');
    assert.equal(await page.$eval('.office-record h3', el => el.textContent), 'گیرنده دو');
    assert.equal(await page.$$eval('.office-results article', rows => rows.length), 1);
    assert.match(await page.$eval('.office-hero strong', el => el.textContent ?? ''), /[۲2][۰0][۰0]/);
    await fillInput(page, search, '');
    await page.click('.office-results article:nth-of-type(2) button');
    assert.equal(await page.$eval(search, input => input.matches(':disabled')), true);
    assert.equal(await page.$eval('.office-record h3', el => el.textContent), 'گیرنده دو');
    assert.equal(await page.$('.office-pager'), null);
    await page.setViewport({ width: 320, height: 760 });
    await page.waitForSelector('.office-results .office-hero', { visible: true });
    assert.equal(await hasOverflow(page), false);
    assert.ok(await page.$('.office-results article:nth-of-type(2) form'));
  }));
