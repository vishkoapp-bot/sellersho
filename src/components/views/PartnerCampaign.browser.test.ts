import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';
import { sellerJourneyArt, journeyModels, supplierImages } from '../../seo/partnerPages';

const visit = batch8Browser({
  inlineVazirmatn: true, extraStyles: ['/src/components/views/partner-campaign.css'], extraImages: [...Object.values(journeyModels), ...Object.values(supplierImages)],
  motion: 'no-preference',
});
const supplier = 'campaign-signup&current-supplier-contract&access-fixture-role=customer&access-fixture-caps=supplier';
const quick = 'nav[aria-label="دسترسی سریع پنل"]';
const menu = 'button[aria-label="باز کردن منوی پنل"]';
const search = 'dialog[open] [aria-label="جست‌وجو در منو"]';

async function checkIndependentEntry(page: Page) {
  assert.deepEqual(await page.evaluate(() => {
    const { publicStoreReads, catalogReads, supplierNotificationReads } = (window as any).batch8Fixture;
    return [publicStoreReads, catalogReads, supplierNotificationReads];
  }), [0, 0, 0], 'ad clicks and OTP do not require a shopping session, catalogue or private notifications');
}

async function checkLayout(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 1, `${name} overflowed by ${overflow}px`);
  if (process.env.PARTNER_SCREENSHOTS) {
    await page.waitForFunction(() => Array.from(document.querySelectorAll('[role="dialog"]'))
      .every(node => getComputedStyle(node).opacity === '1'));
    await page.screenshot({ path: `campaign-${name}.png` });
  }
}

test('a campaign home visit keeps the root URL, shows both CTAs, and skips the shopping bootstrap', () =>
  visit('/?campaign-signup&campaign-home&utm_source=launch', 360, async page => {
    await page.waitForSelector('main h1', { visible: true, timeout: 6000 });
    assert.equal(new URL(page.url()).pathname, '/');
    assert.deepEqual(await page.$$eval('.partner-actions a', links => links.map(link => link.getAttribute('href'))),
      ['/become-seller?utm_source=launch#start', '/become-supplier?utm_source=launch']);
    assert.equal(await page.$eval('.partner-copy .supplier-intro-link', link => link.getAttribute('href')),
      '/become-supplier?utm_source=launch');
    await page.waitForSelector('.partner-header a.partner-shop[href="/?shop=1"]');
    await checkCampaignHero(page);
    await waitForJourney(page, 'running');
    assert.equal(await page.$$eval('.seller-journey-nav button[aria-pressed]',buttons=>buttons.length),6);
    await page.click('.seller-journey-nav button:nth-child(2)');
    await waitText(page, 'محصول وارد ویترینت می‌شه');
    assert.equal(await page.$eval('[data-cue="added"]', el=>getComputedStyle(el).opacity),'1');
    await page.click('.seller-journey-nav button:nth-child(3)');
    await waitText(page, 'قیمت فروشت رو مشخص کن');
    await page.click('.seller-journey-nav button:first-child');
    await waitText(page, 'محصولت رو انتخاب کن');
    await checkIndependentEntry(page);
    await checkLayout(page, 'campaign-root');
  }));

async function checkCampaignHero(page: Page) {
  await page.waitForSelector('.seller-journey-play:enabled', { visible: true });
  const title = await page.$eval('.partner-hero h1', el => (el.textContent || '').replace(/\s+/g,' ').trim());
  if (new URL(page.url()).pathname === '/become-seller') assert.match(title, /فروشگاه/);
  else assert.equal(title, 'فروش آنلاین، بدون خرید کالا');
  assert.doesNotMatch(await page.$eval('.partner-hero', el => el.textContent!), /عمده‌فروش|خرید سنتی/);
  assert.equal(await page.$$eval('#comparison tbody tr', rows => rows.length), 6);
  assert.equal(await page.$$eval('.partner-hero .seller-journey-stage', nodes => nodes.length), 1);
}

async function waitForJourney(page: Page, state: 'running' | 'paused') {
  await page.waitForFunction(expected => {
    const animations = document.querySelector('.seller-journey-stage')?.getAnimations({ subtree: true });
    return animations?.length && animations.every(a => a.playState === expected);
  }, { timeout: 8000 }, state);
}

test('mobile sales example supports pausing, comparing, replaying and opening signup', () =>
  visit('/become-seller?campaign-signup', 360, async page => {
    await checkCampaignHero(page);
    await waitForJourney(page, 'running');
    await page.click('.seller-journey-play');
    await waitForJourney(page, 'paused');
    await page.click('.seller-journey-nav button:nth-child(5)');
    await waitText(page, 'سفارش مستقیم ارسال می‌شه');
    const visible = (name: string) => page.$eval(`[data-cue="${name}"]`, e => getComputedStyle(e).opacity === '1');
    assert.ok(await visible('van') && await visible('home'));
    await page.click('.seller-journey-nav button:first-child');
    await waitForJourney(page, 'paused');
    assert.ok(await visible('listing') && await visible('shop'));
    await page.focus('.seller-journey-play');
    await page.keyboard.press('Enter');
    await waitForJourney(page, 'running');
    await page.evaluate(() => document.querySelector('.seller-journey-stage')!
      .getAnimations({ subtree: true }).forEach(a => a.finish()));
    await page.waitForSelector('[aria-label="پخش دوبارهٔ مسیر فروش"]');
    await page.click('.seller-journey-play');
    await waitForJourney(page, 'running');
    await checkLayout(page, 'seller-story');
    await checkIndependentEntry(page);
    await page.click('.partner-actions .partner-cta');
    await page.waitForSelector('input[type="tel"]');
    await waitForJourney(page, 'paused');
  }));

test('seller story respects reduced motion and offscreen playback without hiding the CTA', () =>
  visit('/become-seller', 320, async page => {
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.reloadFixture();
    await checkCampaignHero(page);
    await waitForJourney(page, 'paused');
    await page.waitForSelector('.seller-journey-play[aria-label="پخش انیمیشن"]');
    await checkLayout(page, 'seller-static');
    await page.click('.seller-journey-play');
    await waitForJourney(page, 'running');
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
    await waitForJourney(page, 'paused');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await waitForJourney(page, 'running');
    const cdp = await page.createCDPSession();
    await cdp.send('Network.enable');
    await cdp.send('Network.setBlockedURLs', { urls: ['*' + sellerJourneyArt] });
    await page.reloadFixture();
    await page.waitForSelector('.partner-hero .partner-art');
    assert.match(await page.$eval('.seller-journey-example', el=>el.textContent || ''),/۲۰۰٬۰۰۰ تومان/);
    await page.waitForSelector('.partner-actions .partner-cta', { visible: true });
  }));

test('a limited device keeps a static sales example and loads motion on request', () =>
  visit('/become-seller', 320, async page => {
    await page.evaluateOnNewDocument(()=>{ Object.defineProperty(navigator,'hardwareConcurrency',{value:2}); });
    await page.reloadFixture();
    await page.waitForSelector('.seller-journey-play:enabled');
    assert.equal(await page.$$eval('.seller-journey-nav button[aria-pressed]:disabled',nodes=>nodes.length),6);
    assert.equal(await page.$eval('.seller-journey-stage',el=>el.getAnimations({subtree:true}).length),0);
    assert.match(await page.$eval('.seller-journey-example',el=>el.textContent || ''),/۲۰۰٬۰۰۰/);
    await page.click('.seller-journey-play');
    await waitForJourney(page,'running');
    await checkLayout(page,'seller-low-power');
  }));

test('shopping home links also open the shop in a new tab during the campaign', () =>
  visit('/?category=all', 390, async page => {
    await page.waitForSelector('.central-catalog nav a', { visible: true, timeout: 6000 });
    await page.waitForSelector('.central-footer .central-wordmark');
    const links = await page.$$eval('a.central-wordmark, .central-catalog nav[aria-label="مسیر صفحه"] a:first-child',
      links => links.map(link => link.getAttribute('href')));
    assert.deepEqual(links, ['/?shop=1', '/?shop=1', '/?shop=1']);
  }));

for (const member of [false, true]) {
  test(`join points ${member ? 'members to their panel' : 'visitors to the seller signup'} and introduces supplying separately`, () =>
    visit('/join' + (member ? '?access-fixture-role=customer&access-fixture-caps=seller,supplier' : ''), 360, async page => {
      await page.waitForSelector(member ? '.partner-actions [href="/seller"]' : '.partner-actions [href="/become-seller#start"]');
      const actions = await page.$$eval('.partner-actions a', links => links.map(link => link.getAttribute('href')));
      await checkCampaignHero(page);
      assert.deepEqual(actions, member ? ['/seller', '/become-supplier'] : ['/become-seller#start', '/become-supplier']);
      await page.waitForSelector('#guide-seller', { visible: true });
      assert.equal(await page.$eval('#supply .supplier-intro-link', link => link.getAttribute('href')), '/become-supplier');
      assert.equal(await page.$('#guide-supplier'), null);
      await checkLayout(page, member ? 'member' : 'visitor');
    }));
}

for (const guided of [true, false]) {
test('mobile seller opens a shop and saves the selected item using ' + (guided ? 'guided steps' : 'the catalogue'), () =>
  visit('/become-seller?campaign-signup&drp3132=picker&holdInitialProfile#start', 360, async page => {
    await page.evaluate(() => sessionStorage.setItem('sellersho:campaign:choice', JSON.stringify({id:'drp32-speaker',until:Date.now()+600000})));
    await fillInput(page, 'input[type="tel"][placeholder="۰۹۱۲۳۴۵۶۷۸۹"]', '۰۹۱۲۰۰۰۰۰۰۰');
    await checkIndependentEntry(page);
    await clickText(page, 'دریافت کد و ادامه');
    await fillInput(page, 'input[maxlength="4"]', '۱۲۳۴');
    await clickText(page, 'تأیید و ورود');
    await page.waitForFunction(() => (window as any).batch8Fixture.initialProfilePending());
    assert.equal(await page.$('#seller-details'), null, 'no transitory form while the verified account is still loading');
    await page.evaluate(() => (window as any).batch8Fixture.finishInitialProfile());
    await waitText(page, 'مرحله ۱ از ۲');
    assert.equal(await page.$eval('#onboarding-owner-name', field => (field as HTMLInputElement).value), 'کاربر نمونه');
    await fillInput(page, '#onboarding-store-name', 'فروشگاه نمونه');
    await fillInput(page, '#onboarding-store-slug', 'ab');
    await clickText(page, 'مرحله بعدی');
    await page.waitForSelector('#onboarding-store-slug-error');
    await page.waitForFunction(() => document.activeElement?.id === 'onboarding-store-slug');
    await fillInput(page, '#onboarding-store-slug', 'batch-eight-store');
    await page.waitForSelector('#slug-preview bdi');
    await checkLayout(page, 'seller-shop');
    await clickText(page, 'مرحله بعدی');
    await waitText(page, 'متن اولیه قرارداد ویترین');
    await checkLayout(page, 'seller-contract');
    await page.click('[role="dialog"] input[type="checkbox"]');
    await clickText(page, 'امضای دیجیتال و افتتاح فروشگاه');
    await page.waitForSelector('#seller-picker-list', { visible: true });
    assert.equal(await page.$('[aria-labelledby="seller-onboarding-title"]'), null);
    await waitText(page, 'اولین کالاهایت را انتخاب و ذخیره کن.');
    await checkLayout(page, 'seller-created');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        async writeText(value: string) { (window as any).copiedAddress = value; },
      } });
    });
    await page.click('[aria-label="کپی نشانی فروشگاه"]');
    await waitText(page, 'نشانی فروشگاه کپی شد');
    assert.equal(new URL(await page.evaluate(() => (window as any).copiedAddress)).pathname, '/store/batch-eight-store');
    const add = '[aria-label="افزودن به ویترین، اسپیکر بلوتوثی تست"]';
    await page.waitForSelector(add, { visible: true });
    await page.waitForSelector('[data-campaign-choice="drp32-speaker"]',{visible:true});
    assert.equal(await page.$('[aria-label="لغو انتخاب اسپیکر بلوتوثی تست"]'),null);
    assert.match(await page.$eval('#seller-picker-list button', button => button.getAttribute('aria-label')!), /اسپیکر/);
    const stockFilter = '#seller-picker-list input[type="checkbox"]';
    const outOfStock = '[aria-label="افزودن به ویترین، ساعت مچی تست"]';
    assert.equal(await page.$eval(stockFilter, input => (input as HTMLInputElement).checked), false);
    await page.waitForSelector(outOfStock + ':disabled', { visible: true });
    await checkLayout(page, 'seller-picker');
    // Bring the target above the fixed seller navigation before tapping.
    const tapCatalog = async (selector: string) => {
      await page.$eval(selector, node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.click(selector);
    };
    if (guided) {
      await clickText(page, 'افزودن محصول', 'main button');
      await page.waitForSelector('input[aria-label="جست‌وجو در کالاهای کاتالوگ"]', { visible: true });
      const speakerSwitch = 'button[role="switch"][aria-label="انتخاب اسپیکر بلوتوثی تست برای فروشگاه"]';
      await page.waitForSelector(speakerSwitch, { visible: true });
      assert.equal(await page.$eval(speakerSwitch, button => button.getAttribute('aria-checked')), 'false');
      await page.waitForSelector('button[role="switch"][aria-label="انتخاب ساعت مچی تست برای فروشگاه"]:disabled', { visible: true });
      await checkLayout(page, 'seller-add-flow');
      await page.$eval(speakerSwitch, button => (button as HTMLButtonElement).click());
      await page.waitForFunction(selector =>
        document.querySelector(selector)?.getAttribute('aria-checked') === 'true', {}, speakerSwitch);
      await clickText(page, 'افزودن ۱ کالا به فروشگاهم');
      await waitText(page, 'تمام شد؛ تغییرها ذخیره شدند');
    } else {
      await page.waitForSelector(outOfStock, { visible: true });
      assert.ok(await page.$eval(outOfStock, el => el.parentElement?.innerText.includes('به‌زودی')));
      assert.equal(await page.$eval(add, el => el.parentElement?.innerText.includes('به‌زودی')), false);
      await page.$eval('#seller-picker-list', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await checkLayout(page, 'seller-unfiltered');
      await fillInput(page, 'input[aria-label="جستجوی همه کالاهای پلتفرم"]', 'ساعت');
      await tapCatalog(stockFilter);
      await waitText(page, 'برای این جست‌وجو کالای موجودی پیدا نشد.');
      await clickText(page, 'نمایش همهٔ کالاها', '#seller-picker-list button');
      await page.waitForSelector(outOfStock, { visible: true });
      await tapCatalog(stockFilter);
      await fillInput(page, 'input[aria-label="جستجوی کالاهای موجود پلتفرم"]', '');
      await page.waitForSelector(add, { visible: true });
      await tapCatalog(add);
      await clickText(page, 'تأیید و ذخیره');
      await waitText(page, 'کالای موجود ذخیره شد.');
      await page.waitForFunction(() => document.activeElement?.textContent?.startsWith('کالای موجود ذخیره شد.'));
      assert.equal(await page.$eval('#seller-picker-list', list => (list as HTMLElement).hidden), true);
    }
    assert.deepEqual(await page.evaluate(() => {
      const fixture = (window as any).batch8Fixture;
      return [fixture.verifications, fixture.registrations, fixture.productsPuts.map((row: { productIds: string[] }) => row.productIds)];
    }), [1, 1, [['drp32-speaker']]]);
  }));
}

for (const width of [360, 1280]) {
  test(`seller offer deep link reaches the plans on first load at ${width}px`, () =>
    visit('/become-seller?campaign-signup&campaign-offers=empty#plans', width, async page => {
      await waitText(page, '۳۷ کالا');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => {
        const heading = document.querySelector('#plans h2')?.getBoundingClientRect();
        return heading && heading.top >= 0 && heading.bottom < innerHeight / 2;
      }, { timeout: 3000 });
      assert.deepEqual(await page.evaluate(() => [location.search, location.hash, document.activeElement?.id]),
        ['?campaign-signup&campaign-offers=empty', '#plans', 'plans']);
      assert.equal(await page.$('[role="dialog"] input[type="tel"]'), null);
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => document.activeElement?.matches('#plans .partner-cta')),
        'the first Tab from the linked plans must reach the seller signup button');
      await checkIndependentEntry(page);
    }));
}

for (const state of ['empty', 'published']) {
  test(`seller landing shows only the free start using the public quota: ${state}`, () =>
    visit('/become-seller?campaign-offers=' + state, 390, async page => {
      await waitText(page, '۳۷ کالا');
      assert.equal(await page.$('#plans .plan-options'), null);
      assert.equal(await page.$eval('#plans .partner-cta', button => button.textContent?.trim()), 'رایگان شروع کنید');
      assert.doesNotMatch(await page.$eval('#plans', plans => plans.textContent ?? ''), /اشتراک منتشرشده|تومان|ارتقا/);
      assert.equal(await page.evaluate(() => (window as any).batch8Fixture.planOfferReads), 0);
      const base = () => page.$eval('#partner-base', input => (input as HTMLInputElement).value);
      const startingBase = await base();
      const profit = () => page.$eval('#example-gross', node => node.textContent);
      const previous = await profit();
      await page.focus('#partner-margin');
      await page.keyboard.press('End');
      assert.notEqual(await profit(), previous);
      assert.equal(await base(), startingBase);
    }));
}

test('mobile supplier verifies the signup SMS directly, sees the next step and starts a proposal', () =>
  visit('/become-supplier?' + supplier + '&supplier-signup=success&access-fixture-otp&fixture-otp-wire#supplier-form', 390, async page => {
    await fillInput(page, 'input[name="companyName"]', 'برند فروشگاه');
    await fillInput(page, 'input[name="managerName"]', 'مالک نمونه');
    await fillInput(page, 'input[name="email"]', 'owner@example.test');
    await fillInput(page, 'input[name="warehouseCity"]', 'تهران');
    await fillInput(page, 'input[name="phone"]', '۰۹۱۲۳۴۵۶۷۸۹');
    const agreement = '#supplier-form input[type="checkbox"]:enabled';
    await page.waitForSelector(agreement);
    await page.click(agreement);
    await page.click('#supplier-form button[type="submit"]');
    await fillInput(page, '#supplier-sign-in-otp', '١٢٣٤');
    await checkLayout(page, 'supplier-otp');
    await checkIndependentEntry(page);
    await clickText(page, 'تأیید و ورود');
    await waitText(page, 'اولین کالایت را پیشنهاد بده');
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.verifications), 1);
    await page.waitForFunction(() => (window as any).batch8Fixture.supplierNotificationReads > 0);
    await checkLayout(page, 'supplier-overview');
    await page.click('.business-overview-next-action');
    await page.waitForSelector('section[aria-label="فرم پیشنهاد کالای جدید"]:not([hidden])');
    await checkLayout(page, 'supplier-proposal');
    await page.click(menu);
    await fillInput(page, search, 'نامرتبط');
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval(search, input => (input as HTMLInputElement).value), '');
    await fillInput(page, search, 'محموله');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.search.includes('section=inbound'));
  }));

test('a failed supplier SMS can be retried without registering twice', () =>
  visit('/become-supplier?' + supplier + '&supplier-signup=sms-retry&access-fixture-otp&fixture-otp-wire#supplier-form', 360, async page => {
    await fillInput(page, 'input[name="companyName"]', 'برند فروشگاه');
    await fillInput(page, 'input[name="managerName"]', 'مالک نمونه');
    await fillInput(page, 'input[name="email"]', 'owner@example.test');
    await fillInput(page, 'input[name="warehouseCity"]', 'تهران');
    await fillInput(page, 'input[name="phone"]', '۰۹۱۲۳۴۵۶۷۸۹');
    await page.waitForSelector('#supplier-form input[type="checkbox"]:enabled');
    await page.click('#supplier-form input[type="checkbox"]');
    await page.click('#supplier-form button[type="submit"]');
    await page.waitForSelector('#supplier-sign-in-mobile');
    assert.equal(await page.$eval('#supplier-sign-in-mobile', node => (node as HTMLInputElement).value), '09123456789');
    assert.equal(await page.$('#supplier-sign-in-otp'), null);
    assert.match(await page.$eval('form:has(#supplier-sign-in-mobile)', e => e.innerText), /حساب.*ثبت شد[\s\S]*پیامک/);
    assert.ok(!await page.$('a[href="/become-supplier#supplier-form"]'), 'a newly registered supplier needs an SMS retry, not another signup');
    await page.click('form:has(#supplier-sign-in-mobile) button[type="submit"]');
    await page.waitForSelector('#supplier-sign-in-otp');
    await checkIndependentEntry(page);
    assert.deepEqual(await page.evaluate(() => {
      const { supplierSignupRequests, supplierSignupMessages } = (window as any).batch8Fixture;
      return [supplierSignupRequests, supplierSignupMessages];
    }), [1, 2]);
  }));

test('leaving a cold campaign entry activates the catalogue and back reopens registration', () =>
  visit('/become-supplier?campaign-signup#supplier-form', 360, async page => {
    await page.waitForSelector('#supplier-form input[name=phone]');
    await checkIndependentEntry(page);
    await page.click('.partner-brand');
    await page.waitForFunction(() => location.hash === '#partner-top');
    await checkIndependentEntry(page);
    await page.click('.campaign-menu-toggle');
    await page.click('.partner-shop');
    await page.waitForFunction(() => {
      const f = (window as any).batch8Fixture;
      return location.pathname === '/' && f.catalogReads && f.publicStoreReads && document.querySelector('.central-header');
    });
    await page.goBack();
    await page.waitForSelector('#supplier-form input[name=phone]', { visible: true });
    assert.equal(new URL(page.url()).pathname, '/become-supplier');
  }));

test('an order clerk gets only permitted destinations and a short menu without a search box', () =>
  visit('/supplier?' + supplier + '&orders-only', 390, async page => {
    await page.waitForSelector('[data-panel-workspace="supplier"]');
    assert.doesNotMatch(await page.$$eval(quick, nodes => nodes.map(node => node.textContent).join('')), /کالا|موجودی/);
    await page.click(menu);
    await page.waitForSelector('dialog[open] [data-section="orders"]');
    assert.equal(await page.$(search), null);
    const destinations = await page.$$eval('dialog[open] [data-section]', links => links.map(link => link.getAttribute('data-section')));
    assert.deepEqual(destinations, ['orders', 'customer-returns', 'shipping-methods', 'support']);
    await page.click('dialog[open] [data-section="shipping-methods"]');
    await page.waitForSelector('dialog[open] [data-section]', { hidden: true });
    assert.ok(new URL(page.url()).search.includes('shipping-methods'));
  }));

test('returning seller opens the dashboard from the ad without creating another shop', () =>
  visit('/become-seller?campaign-signup&seller&access-fixture-otp#start', 390, async page => {
    await fillInput(page, 'input[type="tel"][placeholder="۰۹۱۲۳۴۵۶۷۸۹"]', '۰۹۱۲۰۰۰۰۰۰۰');
    await clickText(page, 'دریافت کد و ادامه');
    await fillInput(page, 'input[maxlength="4"]', '۱۲۳۴');
    await clickText(page, 'تأیید و ورود');
    await page.waitForSelector('[data-panel-workspace="seller"]');
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 0);
    assert.equal(await page.$('#seller-details'), null);
    // Goal-based home: established fixture seller lands on the active home.
    await page.waitForSelector('#seller-active-home-title', { visible: true });
    await checkLayout(page, 'seller-overview');
    // Goal-based mobile navigation: the seller panel opens its grouped
    // sections from the fixed bottom bar's «بیشتر» button, not a hamburger.
    await page.click('nav[aria-label="ناوبری اصلی فروشنده"] button[aria-label="بیشتر"]');
    await fillInput(page, search, 'فاکتور');
    await page.keyboard.press('Enter');
    await page.waitForSelector(search, { hidden: true });
    await page.waitForFunction(() => location.search.includes('orders'));
  }));

test('seller can correct mobile, recover from expired SMS, and retry a mistyped code without losing the number', () =>
  visit('/seller?campaign-signup&seller&access-fixture-otp', 360, async page => {
    const phone = '#seller-sign-in-mobile';
    const code = '#seller-sign-in-otp';
    await fillInput(page, phone, '۰۹۱');
    await checkIndependentEntry(page);
    await clickText(page, 'دریافت کد تأیید');
    await waitText(page, 'در ۱۱ رقم');
    await fillInput(page, phone, '٠٩١٢٠٠٠٠٠٠٠');
    await clickText(page, 'دریافت کد تأیید');
    await clickText(page, 'ویرایش شماره');
    assert.equal(await page.$(code), null);
    await fillInput(page, phone, '۰۹۱۲۳۴۵۶۷۸۹');
    await clickText(page, 'دریافت کد تأیید');
    await page.waitForSelector(code);
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 180000; });
    await clickText(page, 'ارسال مجدد کد یکبارمصرف');
    await page.waitForSelector(code + ':enabled');
    await fillInput(page, code, '۱۱۱۱');
    await clickText(page, 'تأیید و ورود');
    await page.waitForSelector('#login-error');
    assert.equal(await page.$eval(phone, node => (node as HTMLInputElement).value), '09123456789');
    await fillInput(page, code, '۱۲۳۴');
    await clickText(page, 'تأیید و ورود');
    await page.waitForSelector('[data-panel-workspace="seller"]');
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.verifications), 2);
  }));

test('the selected public product and sample percentage carry into the seller OTP form', () =>
  visit('/become-seller?campaign-signup', 360, async page => {
    await page.waitForSelector('#catalog', { visible: true });
    await page.evaluate(() => {
      const fetchFixture = window.fetch.bind(window);
      window.fetch = async (request, options) => {
        if (!String(request).includes('/public/partner-products')) return fetchFixture(request, options);
        return Response.json({ products: [{
          id: 'drp32-speaker', title: 'اسپیکر بلوتوثی', categorySlug: 'digital', categoryTitle: 'دیجیتال',
          inStock: true, imageUrl: '/static/uploads/products/speaker.webp',
        }] });
      };
      document.getElementById('catalog')?.scrollIntoView();
    });
    const retry = await page.$('#retry-products');
    if (retry) await retry.click();
    await page.waitForSelector('.partner-shelf article button', { visible: true, timeout: 7000 });
    await page.click('.partner-shelf article button');
    await page.waitForSelector('#demo-shop #demo-margin', { visible: true });
    await page.focus('#demo-margin');
    await page.keyboard.press('End');
    const percent = await page.$eval('#demo-margin', input => new Intl.NumberFormat('fa-IR').format((input as HTMLInputElement).valueAsNumber));
    await page.click('#demo-shop a[data-action="example_shop"]');
    await waitText(page, 'اولین محصول فروشگاهت رو انتخاب کردی!');
    const intro = await page.$eval('[role="dialog"]', dialog => (dialog as HTMLElement).innerText);
    assert.match(intro, /اسپیکر بلوتوثی/);
    assert.ok(intro.includes(percent + '٪'));
    assert.ok(await page.$('[role="dialog"] img[src*="speaker.webp"]'));
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 0);
  }));

test('a supplier can read the agreement at mobile width and return without changing their draft or consent', () =>
  visit('/become-supplier?' + supplier + '&access-fixture-otp#supplier-form', 320, async page => {
    await fillInput(page, '#supplier-form input[name="companyName"]', 'فروشگاه نمونه');
    await fillInput(page, 'input[name="managerName"]', 'مالک نمونه');
    await fillInput(page, 'input[name="email"]', 'owner@example.test');
    await fillInput(page, 'input[name="warehouseCity"]', 'تهران');
    const reader = '#supplier-form button[aria-haspopup="dialog"]';
    await page.click('#supplier-form details:has(button[aria-haspopup="dialog"]) > summary');
    await page.click(reader);
    await page.waitForSelector('dialog[open]', { visible: true });
    assert.ok(await page.$eval('dialog[open]', dialog => dialog.getBoundingClientRect().width <= innerWidth));
    assert.equal(await page.$eval('#supplier-form input[type="checkbox"]', input => (input as HTMLInputElement).checked), false);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    assert.ok(await page.evaluate(selector => document.activeElement?.matches(selector), reader));
    assert.equal(await page.$eval('#supplier-form input[name="companyName"]', input => (input as HTMLInputElement).value), 'فروشگاه نمونه');
  }));
