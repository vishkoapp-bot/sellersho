import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';
import { journeyModels, supplierImages } from '../../seo/partnerPages';

const visit = batch8Browser({
  entryPoint: 'scripts/fixtures/catalog/partner-campaign.provider.tsx',
  inlineVazirmatn: true, extraStyles: ['/src/components/views/partner-campaign.css'], extraImages: [...Object.values(journeyModels), ...Object.values(supplierImages)],
  motion: 'reduce',
});
const dual = 'access-fixture-role=customer&access-fixture-caps=customer,seller,supplier';
const picker = 'header .workspace-picker';
const admin = '/admin?admin=super&section=partner-campaign';

async function layout(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const issues = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('header .workspace-shortcut, header .workspace-picker[open] > div, .campaign-numbers dd')];
    return [
      document.documentElement.scrollWidth > innerWidth + 1,
      ...boxes.map(box => {
        const rect = box.getBoundingClientRect();
        return rect.left < -1 || rect.right > innerWidth + 1 || box.scrollWidth > box.clientWidth + 1;
      }),
    ];
  });
  assert(!issues.includes(true), name + ' overflow');
  if (process.env.PARTNER_SCREENSHOTS) await page.screenshot({ path: `${process.env.PARTNER_SCREENSHOTS}/campaign-${name}.png` });
}

async function openPicker(page: Page, name: string) {
  await page.waitForSelector(picker + ' summary', { visible: true });
  await page.tap(picker + ' summary');
  await page.waitForSelector(picker + '[open] a[href="/supplier"]', { visible: true });
  assert.deepEqual(await page.$$eval(picker + ' a', links => links.map(a => a.getAttribute('href'))), ['/seller','/supplier']);
  await layout(page, name);
}

test('one OTP permits a supplier to switch into the seller panel and back without history navigation', () =>
  visit('/supplier?campaign-signup&current-supplier-contract&' + dual + '&access-fixture-otp', 360, async page => {
    await fillInput(page, '#supplier-sign-in-mobile', '09120000000');
    await page.tap('button[type="submit"]');
    await fillInput(page, '#supplier-sign-in-otp', '1234');
    await page.tap('button[type="submit"]');
    await page.waitForSelector('[data-panel-workspace="supplier"]');
    await openPicker(page,'dual-supplier');
    await page.tap(picker + ' a[href="/seller"]');
    await page.waitForSelector('[data-panel-workspace="seller"]');
    assert.equal(new URL(page.url()).pathname, '/seller');
    await page.setViewport({ width: 320, height: 720 });
    await openPicker(page,'dual-seller');
    await page.tap(picker + ' a[href="/supplier"]');
    await page.waitForSelector('[data-panel-workspace="supplier"]');
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.verifications), 1);
    assert.equal(await page.$('input[autocomplete="one-time-code"]'), null);
  }));

test('an outstanding agreement never forces a multi-role owner to sign or log out to use the other panel', () =>
  visit('/supplier?' + dual + '&renew-contract', 360, async page => {
    const blocked = 'dialog[open] nav[aria-label="سایر پنل‌های من"] a';
    for (const [from, to] of [['supplier', 'seller'], ['seller', 'supplier']]) {
      await page.waitForSelector(blocked, { visible: true });
      assert.deepEqual(await page.$$eval(blocked, items => items.map(item => item.getAttribute('href'))), ['/' + to]);
      assert.equal(await page.$eval('dialog[open] input[type="checkbox"]', box => (box as HTMLInputElement).checked), false);
      await layout(page, 'agreement-' + from);
      await page.tap(blocked);
      await page.waitForSelector('[data-panel-workspace="' + to + '"]');
    }
    await page.waitForSelector('dialog[open] #supplier-contract-title');
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.verifications), 0);
  }));

test('an unavailable panel offers direct, tappable alternatives to verified accounts', () =>
  visit('/admin?' + dual + '&current-supplier-contract', 320, async page => {
    const alternatives = 'nav[aria-label="سایر پنل‌های من"]';
    await page.waitForSelector('#workspace-access-title');
    await layout(page, 'denied');
    assert.deepEqual(await page.$$eval(alternatives + ' a', items => items.map(item => item.getAttribute('href'))), ['/seller', '/supplier']);
    await page.tap(alternatives + ' a[href="/supplier"]');
    await page.waitForSelector('#supplier-main');
    const warehouse = await page.openFixture('/warehouse?' + dual, 360);
    await warehouse.waitForSelector(alternatives);
    await layout(warehouse, 'warehouse');
    await warehouse.tap(alternatives + ' a[href="/seller"]');
    await warehouse.waitForSelector('[data-panel-workspace="seller"]');
  }));

test('central shopping, account and campaign expose the same verified choices', () =>
  visit('/account?' + dual, 390, async page => {
    await page.waitForSelector('#account-panels-title');
    assert(await page.evaluate(() => document.querySelector('#account-panels-title')!.getBoundingClientRect().top <
      document.querySelector('nav[aria-label="امکانات حساب"]')!.getBoundingClientRect().top));
    await openPicker(page, 'dual-account');
    await page.keyboard.press('Escape');
    await page.waitForSelector(picker + '[open]', { hidden: true });
    await page.tap('a.central-wordmark');
    await page.waitForSelector('.central-header');
    await openPicker(page, 'dual-shop');
    await page.tap(picker + ' a[href="/seller"]');
    await page.waitForSelector('[data-panel-workspace="seller"]');
    for (const route of ['/join','/become-seller','/become-supplier']) {
      const other = await page.openFixture(route + '?campaign-signup&' + dual, 360);
      await other.waitForSelector('.partner-foot [href="/supplier"]');
      await openPicker(other, 'dual-' + route.slice(1));
      assert.ok(await other.$('.partner-foot [href="/seller"]') || await other.$('.partner-foot button'));
      await other.close();
    }
  }));

test('partner shortcuts disappear at logout and never appear on seller storefront accounts', () =>
  visit('/account?' + dual, 360, async page => {
    await page.waitForSelector('#account-panels-title');
    const shop = await page.openFixture('/store/batch-eight-store/account?' + dual, 360);
    await shop.waitForSelector('[data-account-section="orders"]');
    assert.equal(await shop.$('.workspace-shortcut, #account-panels-title, a[href="/seller"], a[href="/supplier"]'), null);
    await shop.close();
    await page.bringToFront();
    await page.evaluate(()=>{
      sessionStorage.setItem('sellersho:campaign:choice',JSON.stringify({id:'campaign-choice',until:Date.now()+60000}));
      sessionStorage.setItem('sellersho:campaign:visit','6d68d3e6-3bfa-4d09-a26a-0646dfa865c9');
    });
    await clickText(page, 'خروج', '#main-content button');
    await page.waitForSelector('.central-hero', { visible: true });
    assert.equal(await page.$('.workspace-shortcut, #account-panels-title'), null);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('sellersho:campaign:choice')),null);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('sellersho:campaign:visit')),null);
  }));

test('only the single verified grant is a shortcut, including on the opposite signup page', () =>
  visit('/become-supplier?campaign-signup&access-fixture-role=super_admin&access-fixture-caps=seller', 320, async page => {
    await page.waitForSelector('header a.workspace-shortcut[href="/seller"]', { visible: true });
    assert.equal(await page.$('header a[href="/supplier"], header a[href="/admin"]'), null);
    await layout(page, 'one-panel');
    const customer = await page.openFixture('/join?access-fixture-role=seller&access-fixture-caps=customer', 390);
    await customer.waitForSelector('header a.workspace-shortcut[href="/account"]');
    assert.equal(await customer.$('a[href="/seller"], a[href="/supplier"]'), null);
  }));

test('supplier handoff only loads a wishlist for an account with customer access', () =>
  visit('/supplier?current-supplier-contract&access-fixture-role=supplier&access-fixture-caps=supplier',390,async page=>{
    await waitText(page,'اولین کالایت را پیشنهاد بده');
    const reads = (p:Page)=>p.evaluate(()=>(window as any).partnerTest.wishlistReads);
    assert.equal(await reads(page),0);
    const both = await page.openFixture('/supplier?current-supplier-contract&'+dual,390);
    await both.waitForFunction(()=>(window as any).partnerTest.wishlistReads>0,{timeout:6000});
    assert.ok(await reads(both)>0);
  }));

test('campaign hides expiring benefits at the server boundary before a slow refresh finishes', () =>
  visit('/join?launch=expiring', 390, async page => {
    await page.waitForSelector('.campaign-benefits');
    await page.waitForSelector('.campaign-benefits', {hidden:true, timeout:4000});
    assert.equal(await page.$('.campaign-benefits'), null);
    assert.ok(await page.$('.campaign-skeleton'));
    await waitText(page, 'مهلت این دوره از کمپین به پایان رسید');
    assert.equal(await page.$('.campaign-numbers'), null);
  }));

test('approved benefits, server end date and FAQ stay legible from 320px to desktop', () =>
  visit('/join?launch=retry', 320, async page => {
    await page.waitForSelector('.campaign-message button');
    assert.equal(await page.$('.campaign-numbers'), null);
    await page.tap('.campaign-message button');
    await page.waitForSelector('.campaign-benefits');
    await waitText(page,'۱۰ روز تا پایان این دوره');
    assert.doesNotMatch(await page.$eval('.campaign-progress', el=>el.textContent || ''), /۴۹٬۹۶۵|۹٬۸۶۵|سهمیه/);
    await page.waitForSelector('.campaign-fixed', {hidden:true});
    assert.ok(await page.$eval('.campaign-benefits .partner-link',button=>{
      const r = button.getBoundingClientRect();
      const x=r.left+r.width/2, y=r.top+r.height/2;
      return y >= innerHeight || y < 0 || button.contains(document.elementFromPoint(x,y));
    }));
    for (const width of [320,390,768,1280]) {
      await page.setViewport({width, height: 760});
      await layout(page, 'progress-' + width);
      assert(await page.evaluate(() => {
        const bar = document.querySelector('.campaign-benefits')!.getBoundingClientRect();
        const text = document.querySelector('.campaign-progress .campaign-message')!.getBoundingClientRect();
        return text.top >= bar.bottom && bar.width > innerWidth * .4;
      }));
    }
    const firstQuestion = '.partner-questions details:first-child > summary';
    assert.equal(await page.$eval(firstQuestion, el=>el.innerText.trim()), 'خودم باید مشتری پیدا کنم؟');
    await page.click(firstQuestion);
    const answer = await page.waitForSelector('.partner-questions details[open] > p', {visible:true});
    assert.equal(await answer?.evaluate(el=>el.innerText.trim()),
      'بله. کالا رو انتخاب می‌کنی، قیمت می‌ذاری و لینک ویترینت رو به مشتری‌ها معرفی می‌کنی.');
    const empty = await page.openFixture('/join?launch=empty', 390);
    await empty.waitForSelector('.campaign-progress .campaign-message');
    await waitText(empty,'مزایای این دوره برای فروشنده‌ها دیگه در دسترس نیست.');
    assert.equal(await empty.$$('.campaign-benefits h3').then(items=>items.length),1);
    assert.ok(await empty.$('.partner-actions a[href="/become-seller#start"]'));
    const ended = await page.openFixture('/join?launch=ended', 390);
    await waitText(ended, 'مهلت این دوره از کمپین به پایان رسید');
    assert.equal(await ended.$('.campaign-numbers'), null);
  }));

test('only super admin can edit days, bad inputs and stale updates cannot overwrite the published countdown', () =>
  visit(admin, 390, async page => {
    const input = '#launch-duration';
    const submit = '#admin-main form button[type="submit"]';
    await page.waitForSelector(input);
    assert.deepEqual(await page.$$eval('[aria-label="ظرفیت کمپین"] dd', els => els.map(el => el.textContent)), ['۴۹٬۹۶۵ واحد','۹٬۸۶۵ واحد']);
    await layout(page, 'launch-admin');
    const campaign = await page.openFixture('/join?campaign-signup&campaign-home', 360);
    await waitText(campaign, '۱۰ روز');
    const second = await page.openFixture(admin, 320);
    await second.waitForSelector(input);
    for (const invalid of ['۰', '۳۶۶', '۲.۵', '']) {
      await fillInput(second, input, invalid);
      await second.waitForSelector(submit + ':disabled');
      assert.equal(await second.$eval(input, e => e.getAttribute('aria-invalid')), 'true');
    }
    await fillInput(second, input, '۱۴');
    await second.waitForSelector(submit + ':enabled');
    await second.tap(submit);
    await waitText(second, 'مدت کمپین ذخیره شد.');
    await layout(second,'launch-saved');
    await page.bringToFront();
    await fillInput(page,input,'12');
    await page.tap(submit);
    await waitText(page, 'مدت کمپین را شخص دیگری تغییر داده است');
    await page.tap('#admin-main [role="alert"] button');
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#launch-duration')?.value === '۱۴');
    await campaign.bringToFront();
    await waitText(campaign, '۱۴ روز');
    assert.doesNotMatch(await campaign.$eval('.campaign-progress', progress => progress.textContent || ''), /۴۹٬۹۶۵/);
    const late = await page.openFixture(admin + '&launch=late', 360);
    await fillInput(late, input, '۵');
    await late.waitForSelector(submit + ':disabled');
    await late.$eval('#admin-main form input[type="checkbox"]', node => node.scrollIntoView({ block: 'center' }));
    await late.tap('#admin-main form input[type="checkbox"]');
    await late.waitForSelector(submit + ':enabled');
    await fillInput(late, input, '۴');
    await late.waitForSelector(submit + ':disabled');
    await late.$eval('#admin-main form input[type="checkbox"]', node => node.scrollIntoView({ block: 'center' }));
    await late.tap('#admin-main form input[type="checkbox"]');
    await late.tap(submit);
    await waitText(late, 'کمپین پایان یافته است');
    await campaign.bringToFront();
    await waitText(campaign, 'مهلت این دوره از کمپین به پایان رسید.');
    const denied = await page.openFixture('/admin?admin=regular&section=partner-campaign', 390);
    await denied.waitForSelector('#admin-main');
    assert.equal(await denied.$('#launch-duration, [data-section="partner-campaign"], #campaign-leads'), null);
  }));

test('campaign draft persists privately, previews both roles and publishes only on confirmation', () =>
  visit(admin, 360, async page => {
    await page.waitForSelector('#launch-duration');
    await clickText(page,'متن و مزایا','#admin-main button');
    await fillInput(page,'#campaign-title','آموزش افتتاح فروشگاه');
    const file = await page.waitForSelector('input#campaign-image[type=file]');
    assert(file);
    await file.uploadFile('public/storefront/campaigns/partners-shop-720.webp');
    await page.waitForSelector('#campaign-image-caption');
    await fillInput(page,'#campaign-image-caption','بسته‌بندی سفارشی');
    await fillInput(page,'#campaign-privacyNotice','شیوهٔ ثبت رضایت برای تماس');
    await fillInput(page,'#campaign-phone','۰۲۱');
    const save = '#campaign-editor button[type=submit]';
    assert.ok(await page.$(save + ':disabled'));
    await fillInput(page,'#campaign-phone','۰۲۱۱۲۳۴۵۶۷۸');
    await fillInput(page,'#campaign-sellerBenefits','آموزش حسابداری\nآموزش حسابداری');
    await page.click('#campaign-confirm');
    assert.ok(await page.$(save + ':disabled'));
    await fillInput(page,'#campaign-sellerBenefits','آموزش حسابداری');
    await page.waitForSelector('#campaign-confirm:not(:checked)');
    assert.ok(await page.$(save + ':disabled'));
    await clickText(page,'ذخیرهٔ پیش‌نویس','#campaign-editor button');
    await waitText(page,'پیش‌نویس ذخیره شد.');
    await layout(page,'campaign-private-draft');
    const draftLanding = await page.openFixture('/join',390);
    await draftLanding.waitForSelector('.campaign-benefits');
    assert.doesNotMatch(await draftLanding.$eval('.campaign-progress',el=>el.textContent||''), /آموزش حسابداری/);
    assert.equal(await draftLanding.$('#campaign-privacy'), null);
    await page.bringToFront();
    await page.reloadFixture();
    await page.waitForSelector('#launch-duration');
    await clickText(page,'متن و مزایا','#admin-main button');
    assert.equal(await page.$eval('#campaign-title',el=>(el as HTMLInputElement).value),'آموزش افتتاح فروشگاه');
    await page.select('[aria-labelledby="campaign-draft-preview"] select','supplier');
    await waitText(page,'راهنمای درج کالا');
    await page.select('[aria-labelledby="campaign-draft-preview"] label:nth-child(2) select','desktop');
    await page.click('#campaign-confirm');
    await page.click(save);
    await waitText(page,'محتوای کمپین منتشر شد.');
    const landing = await page.openFixture('/join',390);
    await waitText(landing,'آموزش حسابداری');
    assert.ok(await landing.$('a[href="tel:02112345678"]'));
    const publishedPrivacy = 'footer #campaign-privacy > summary';
    assert.equal(await landing.$eval(publishedPrivacy,el=>el.innerText.trim()),'حریم خصوصی');
    await landing.click(publishedPrivacy);
    const notice = await landing.waitForSelector('footer #campaign-privacy[open] > p', {visible:true});
    assert.equal(await notice?.evaluate(el=>el.innerText.trim()),'شیوهٔ ثبت رضایت برای تماس');
    await landing.waitForSelector('.real-work img[alt="بسته‌بندی سفارشی"]');
    const supplier = await page.openFixture('/become-supplier?campaign-signup',360);
    await waitText(supplier,'آموزش افتتاح فروشگاه');
    assert.equal(await supplier.$eval('main',el => el.textContent?.includes('آموزش حسابداری')),false);
  }));

test('a stale campaign editor discards local fields and approval before retrying against the latest version', () =>
  visit(admin, 360, async page => {
    await page.waitForSelector('#launch-duration');
    await clickText(page,'متن و مزایا','#admin-main button');
    const savedTitle = await page.$eval('#campaign-title',el=>(el as HTMLInputElement).value);
    const publish = '#campaign-editor button[type=submit]';
    await fillInput(page,'#campaign-title','ویرایش این برگه');
    await page.click('#campaign-confirm');
    const latest = await page.openFixture(admin,390);
    await latest.waitForSelector('#launch-duration');
    await clickText(latest,'متن و مزایا','#admin-main button');
    await fillInput(latest,'#campaign-about','ویرایش ذخیره‌شده در برگهٔ دیگر');
    await clickText(latest,'ذخیرهٔ پیش‌نویس','#campaign-editor button');
    await waitText(latest,'پیش‌نویس ذخیره شد.');
    await page.bringToFront();
    await page.click(publish);
    await waitText(page,'محتوای کمپین را شخص دیگری تغییر داده است.');
    assert.equal(await page.$eval('#campaign-title',el=>(el as HTMLInputElement).value),'ویرایش این برگه');
    await page.waitForSelector(publish+':disabled');
    await clickText(page,'کنار گذاشتن تغییرات و دریافت آخرین نسخه','#admin-main [role="alert"] button');
    await page.waitForFunction(()=>document.querySelector<HTMLTextAreaElement>('#campaign-about')?.value==='ویرایش ذخیره‌شده در برگهٔ دیگر');
    assert.equal(await page.$eval('#campaign-title',el=>(el as HTMLInputElement).value),savedTitle);
    await page.waitForSelector('#campaign-confirm:not(:checked)');
    await page.waitForSelector(publish+':disabled');
  }));

test('only requested lead data are loaded and an admin can retry, change and filter the follow-up state', () =>
  visit(admin + '&launch=lead-error',320,async page=>{
    await page.waitForSelector('#launch-duration');
    assert.equal(await page.evaluate(()=>(window as any).partnerTest.adminReads?.length || 0),0);
    await clickText(page,'پیگیری درخواست‌ها','#admin-main button');
    await waitText(page,'دریافت درخواست‌ها انجام نشد');
    await clickText(page,'تلاش دوباره','#campaign-leads button');
    await waitText(page,'کارگاه بهار');
    await layout(page,'leads');
    await page.select('#campaign-lead-filter','new');
    await page.waitForFunction(()=>(window as any).partnerTest.adminReads.some((s:string)=>s.includes('status=new')));
    await page.waitForSelector('#campaign-leads article select:enabled');
    await page.select('#campaign-leads article select','contacted');
    await clickText(page,'ذخیرهٔ وضعیت','#campaign-leads button');
    await waitText(page,'درخواستی با این وضعیت پیدا نشد');
    await page.select('#campaign-lead-filter','contacted');
    await waitText(page,'کارگاه بهار');
    assert.equal(await page.$eval('#campaign-leads article select',e=>(e as HTMLSelectElement).value),'contacted');
    await clickText(page,'قیف تبدیل','#admin-main button');
    await waitText(page,'اولین سفارش پرداخت‌شده');
    assert.equal(await page.$('#campaign-leads'),null);
    assert.equal(await page.$$eval('#campaign-funnel dd',els=>els.length),15);
    await fillInput(page,'#campaign-funnel input[name="source"]','ig');
    await clickText(page,'اعمال فیلتر','#campaign-funnel button');
    await page.waitForFunction(()=>(window as any).partnerTest.adminReads.some((s:string)=>s.includes('funnel?source=ig')));
    await layout(page,'funnel');
  }));
