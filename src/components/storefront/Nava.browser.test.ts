import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true });
const shop = '/store/batch-eight-store?template=modern';

test('Modern responsive images and shopping sections fit narrow and wide screens', async () => {
  for (const width of [390, 1280, 320, 768]) {
    await visit(shop, width, async page => {
      await page.waitForSelector('#products .cv-card');
      await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#hero img')?.naturalWidth);
      assert.ok((await page.$eval('#hero img',img => (img as HTMLImageElement).currentSrc)).endsWith(width < 640 ? 'mobile.webp' : 'hero.webp'));
      assert.equal(await page.$$eval('#banners img', els => els.length), 2);
      assert.ok(await page.$('#lookbook img'));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width);
      if (process.env.NAVA_SHOTS) {
        await page.evaluate(async () => {
          document.querySelectorAll('img').forEach(i => i.loading='eager');
          await document.fonts.ready;
          await Promise.allSettled([...document.images].map(i=>i.decode()));
        });
        await page.screenshot({path: (process.env.NAVA_SHOTS + '/' + width + '.png') as `${string}.png`,fullPage:true});
      }
      if (width === 1280) {
        await page.click('header .fashion-header-nav button');
        await page.waitForSelector('.fashion-header-menu:not([hidden])',{visible:true});
        await page.keyboard.press('Escape');
        await page.click('.fashion-header-nav a[href$="#newest"]');
        await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('#products select')?.value === 'newest');
      }
    });
  }
});

test('Modern seller pin and pick survive preview and publication with approved assets', () =>
  visit('/?panel=seller&tab=template&seller&template=modern&appearance-fixture',1440,async page => {
    const frame = await (await page.waitForSelector('main iframe'))?.contentFrame();
    assert.ok(frame);
    await frame.waitForSelector('#lookbook img');
    for (const [id, label, product] of [['lookbook','افزودن نقطه خرید','batch8-product-1'],['featured','انتخاب محصول','batch8-product-2']]) {
      const block = '#seller-template-section-' + id;
      await page.$eval(block+' button[aria-expanded=false][aria-label^="ویرایش"]', b => (b as HTMLButtonElement).click());
      await clickText(page,label,block+' button');
      const selector = block+' select';
      await page.waitForSelector(selector+' option[value="product:'+product+'"]');
      await page.select(selector,'product:'+product);
    }
    await frame.waitForSelector('#featured a[href$="/product/batch8-product-2"]');
    await frame.$eval('.nava-pin button',b => (b as HTMLButtonElement).click());
    await frame.waitForSelector('.nava-pop a[href$="/product/batch8-product-1"]');
    await frame.waitForSelector('.nava-guide');
    const controls = 'details:has([aria-label="جستجوی ویترین"])';
    await page.click(controls + ' summary');
    const toggles = await page.$$(controls + ' [role="switch"]');
    assert.equal(toggles.length, 5);
    for (const toggle of toggles) {
      await toggle.evaluate(b => b.scrollIntoView({block:'center',behavior:'instant'}));
      await toggle.click();
      assert.equal(await toggle.evaluate(b => b.getAttribute('aria-checked')), 'false');
    }
    await frame.waitForSelector('.nava-guide, header a[aria-label="جست‌وجو در ویترین"]', {hidden:true,timeout:5000});
    if (process.env.NAVA_SHOTS) await page.screenshot({path: (process.env.NAVA_SHOTS + '/editor.png') as `${string}.png`});
    await clickText(page,'ذخیره و انتشار');
    await waitText(page,'ظاهر فروشگاه منتشر شد.');
    const saved = await page.evaluate(() => (window as any).batch8Fixture.publishedAppearance.templateConfig);
    assert.equal(saved.custom.pins[0].link,'product:batch8-product-1');
    assert.equal(saved.custom.picks[0].link,'product:batch8-product-2');
    assert.equal(saved.custom.heroImage,'/templates/modern/hero.webp');
    assert.equal(saved.custom.banners.length,2);
    for (const key of ['showSearch','showMenuImage','showRelated','showCartOffers','showGuide']) {
      assert.equal(saved.custom[key],false,key);
    }
  }));

for (const width of [1280,390]) {
  test('Modern product, cart, checkout and account at ' + width, () =>
    visit(shop + '&pdp-flow&promotion-checkout&access-fixture-role=customer&access-fixture-caps=customer', width, async page => {
      const verify = async (name:string, fullPage = false) => {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, name);
        if (!process.env.NAVA_SHOTS) return;
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.allSettled([...document.images].filter(i => i.loading !== 'lazy' || i.complete).map(i => i.decode()));
          await Promise.allSettled(document.getAnimations().filter(a => !a.effect?.getTiming().iterations || a.effect.getTiming().iterations === 1).map(a => a.finished));
        });
        await page.screenshot({path: (process.env.NAVA_SHOTS + '/' + name + width + '.png') as `${string}.png`,fullPage});
      };
      const choose = '#products button[aria-label^="انتخاب مدل"]';
      await page.waitForSelector(choose, {visible:true});
      await page.click(choose);
      await clickText(page,'سبز','.fashion-pdp button');
      await page.evaluate(() => window.scrollTo(0,0));
      await page.waitForSelector('.nava-details');
      await verify('product',true);
      await page.$eval('.storefront-buy-panel:not(.storefront-buy-panel--floating) button[title="افزودن کالا به سبد خرید"]',
        b => (b as HTMLButtonElement).click());
      await page.waitForSelector('[data-checkout-step=cart]', {visible:true});
      await page.waitForSelector('.nava-cart-offers img');
      if (process.env.NAVA_SHOTS) await page.waitForFunction(() => !document.body.innerText.includes('به سبد خرید افزوده شد'));
      await verify('cart');
      await page.click(width >= 1024 ? '.nava-summary button' : '[data-checkout-step=cart] > footer button');
      await page.waitForSelector('#checkout-discount-code');
      await verify('checkout');
      await page.click('button[aria-label="بستن سبد خرید"]');
      if (width < 1024) await page.click('header button[aria-label="باز کردن منو"]');
      const link = width >= 1024 ? 'header a[aria-label="حساب کاربری"]' : '.fashion-header-menu a[href$="/account"]';
      await page.waitForSelector(link,{visible:true});
      await page.click(link);
      await page.waitForSelector('.nava-account nav[aria-label="امکانات حساب"]',{visible:true});
      await verify('account',true);
    }));
}

test('Modern editor commits each section switch and the order visible to the seller', () =>
  visit('/?panel=seller&tab=template&seller&template=modern&appearance-fixture',1440,async page => {
    const selector = '.seller-block-controls button[role="switch"]';
    await page.waitForSelector(selector);
    const initial = await page.$$eval(selector, buttons => buttons.map(button => ({
      key:button.closest('.seller-block')!.id.replace('seller-template-section-',''),
      enabled:button.getAttribute('aria-checked') === 'true',
    })));
    assert.equal(initial.length,18);
    const frame = await (await page.waitForSelector('main iframe'))?.contentFrame();
    assert.ok(frame);
    await frame.waitForSelector('#hero img');
    for (const {key,enabled} of initial) {
      const control = '#seller-template-section-' + key + ' ' + selector;
      await page.$eval(control,button => (button as HTMLButtonElement).click());
      await page.waitForSelector(control + '[aria-checked="' + !enabled + '"]');
    }
    await frame.waitForSelector('#hero, #categoryRail, #featured, #banners, #products, #about, #lookbook, #trustStrip', {hidden:true});
    await page.$eval('#seller-template-section-hero button[aria-label^="انتقال به پایین"]', b => (b as HTMLButtonElement).click());
    await clickText(page,'ذخیره و انتشار');
    await waitText(page,'ظاهر فروشگاه منتشر شد.');
    const sections = await page.evaluate(() => (window as any).batch8Fixture.publishedAppearance.templateConfig.sections);
    [initial[1],initial[2]] = [initial[2],initial[1]];
    assert.deepEqual(sections,initial.map(({key,enabled}) => ({key, enabled:!enabled})));
  }));

test('Saved options remove search, guide, menu banner, related products and cart offers from the live shop', () =>
  visit(shop+'&modern-hidden-options&pdp-flow&promotion-checkout&access-fixture-role=customer&access-fixture-caps=customer',1280,async page => {
    const choose = '#products button[aria-label^="انتخاب مدل"]';
    await page.waitForSelector(choose, {visible:true});
    assert.equal(await page.$('header #fashion-search, .nava-guide, .nava-menu-photo'),null);
    assert.ok(await page.$('#banners img'));
    await page.click(choose);
    await clickText(page,'سبز','.fashion-pdp button');
    await page.waitForSelector('.nava-details');
    assert.equal(await page.$('.nava-related'),null);
    await page.click('.fashion-pdp button[title="افزودن کالا به سبد خرید"]');
    await page.waitForSelector('.nava-summary',{visible:true});
    assert.equal(await page.$('.nava-cart-offers'),null);
  }));

test('Modern guest login carries the shop name, and pending receipts mark only registration', () =>
  visit(shop,390,async page => {
    const account = 'nav[aria-label="منوی پایین ویترین"] a[href$="/account"]';
    await page.waitForSelector(account,{visible:true});
    await page.click(account);
    await page.waitForSelector('.auth-dialog input[type=tel]',{visible:true});
    assert.equal(await page.$eval('.nava-auth-name', el => el.textContent), 'فروشگاه نمونه');
    if (process.env.NAVA_SHOTS) {
      await page.waitForFunction(() => document.querySelector('.auth-dialog') && Number(getComputedStyle(document.querySelector('.auth-dialog')!).opacity) >= .999);
      await page.screenshot({path: (process.env.NAVA_SHOTS+'/login390.png') as `${string}.png`});
    }
    await page.click('button[aria-label="بستن"]');
    await page.evaluate(() => (window as any).batch8Fixture.showOrder(15000,false));
    await page.waitForSelector('#fixture-order .nava-progress');
    assert.equal(await page.$eval('#fixture-order .nava-progress', list => list.querySelectorAll('[data-done=true]').length),1);
  }));
