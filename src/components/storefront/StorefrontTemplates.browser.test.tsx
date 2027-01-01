import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true });
const storefront = '/store/batch-eight-store';
const items = '#products [data-testid="product-item"]';
const buyPanel = '.storefront-buy-panel:not(.storefront-buy-panel--floating)';
const themes = {
  modern: 'rgb(255, 250, 245)',
  electronic: 'rgb(250, 246, 239)',
  tech: 'rgb(6, 6, 6)',
  digikala: 'rgb(248, 246, 244)',
};

test('Modern respects the merchant order while keeping category links accessible', () =>
  visit(`${storefront}?template=modern&modern-support-order`, 320, async page => {
    await page.waitForSelector(items);
    await page.waitForSelector('[data-testid="store-faq"]');
    await page.waitForSelector('[data-testid="store-trust-badges"]');
    const order = await page.$$eval('.modern-sections > [data-testid]', sections =>
      sections.map(section => section.getAttribute('data-testid')));
    assert.deepEqual(order.slice(0, 5), ['store-trust-badges', 'store-featured', 'store-faq', 'store-products', 'store-hero-slider']);
    assert.match(await page.$eval('#faq', node => node.textContent ?? ''), /پرسش سراسری/);
    assert.doesNotMatch(await page.$eval('main.modern-showcase', node => node.textContent ?? ''), /امکان پیگیری سفارش|ارسال چقدر طول می‌کشد/);
    assert.ok(order.includes('store-lookbook'));
    assert.equal(await page.$('[data-testid="store-newsletter"]'), null);
    const category = 'a.modern-category';
    assert.equal(await page.$$eval(category, cards => cards.filter(card => card.getClientRects().length).length), 4);
    assert.ok(await page.$('header a[href$="#products"], header nav a[href$="#products"]'));
    await page.click('.modern-category-expand');
    assert.equal(await page.$$eval(category, cards => cards.filter(card => card.getClientRects().length).length), 7);
    await page.click(`${category}[data-category="کتاب"]`);
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 1, {}, items);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  }));

test('central storefront footer keeps its navigation without a newsletter form', () =>
  visit('/', 390, async page => {
    await page.waitForSelector('.central-footer nav');
    assert.equal(await page.$('.central-footer form'), null);
  }));

test('the mobile storefront menu groups destinations without moving the catalogue', () =>
  visit(`${storefront}?template=modern`, 360, async page => {
    await page.waitForSelector(items, { visible: true });
    const menuButton = 'header button[aria-controls][aria-label="باز کردن منو"]';
    const productsTop = () => page.$eval('#products', section => section.getBoundingClientRect().top);
    const originalTop = await productsTop();
    await page.click(menuButton);
    const menu = '.fashion-header-menu:not([hidden])';
    await page.waitForSelector(menu, { visible: true });
    assert.equal(await page.$$eval(`${menu} [role="group"]`, rows => rows.length), 2);
    assert.ok(await page.$$eval(`${menu} :is(a, button)`, controls =>
      controls.every(control => control.getBoundingClientRect().height >= 44)));
    assert.equal(await productsTop(), originalTop);
    await page.keyboard.press('Escape');
    await page.waitForSelector(menu, { hidden: true });
    assert.ok(await page.evaluate(selector => document.activeElement?.matches(selector), menuButton));
    await page.keyboard.press('Enter');
    await page.waitForSelector(menu, { visible: true });
    await page.focus(`${menu} .fashion-menu-group:last-child a:last-child`);
    await page.keyboard.press('Tab');
    await page.waitForSelector(menu, { hidden: true, timeout: 2000 });
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.fashion-header')), false);
  }));

test('modern keeps its category links, spotlight and availability filter usable on a narrow display', () =>
  visit(`${storefront}?template=modern&modern-stock-filter`, 320, async page => {
    await page.waitForSelector(items);
    const spotlight = '[data-testid="store-featured"] a[href*="/product/"]';
    assert.match(await page.$eval(spotlight, link => link.getAttribute('href') || ''), /\/store\/batch-eight-store\/product\//);
    await page.$eval('[data-testid="store-category-mosaic"] a[data-category="digital"]', link => (link as HTMLAnchorElement).click());
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 2, {}, items);
    await page.click('.modern-availability input');
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 1, {}, items);
    await clickText(page, 'نمایش همه کالاها', '#products button');
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 8, {}, items);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  }));

for (const template of [...Object.keys(themes), 'fashion']) {
  test(template + ' resolves independent slide, button, banner and announcement destinations in the same store', () =>
    visit(storefront + '?template=' + template + '&template-links', 390, async page => {
      await page.waitForSelector('#products [data-testid="product-item"], #products .fashion-product');
      await page.waitForSelector('#faq');
      await page.waitForFunction(() => {
        const logo = document.querySelector<HTMLImageElement>('header .fashion-wordmark img');
        return logo?.getAttribute('src') === '/static/uploads/stores/fixture-upload.webp'
          && logo.naturalWidth > 0 && logo.getBoundingClientRect().width >= 30;
      }, { timeout: 8000 });
      await page.waitForSelector('#banners a[href$="/product/batch8-product-15"]');
      assert.equal(await page.$$eval('#banners a', links => links.length), 2);
      assert.ok(await page.$('#hero a[href="/store/batch-eight-store/product/batch8-product-0"]'));
      assert.ok(await page.$('#hero a[href="/store/batch-eight-store#about"]'));
      assert.equal(await page.$('#lookbook a, a[href*="other.invalid"], img[src*="other.invalid"]'), null);
      assert.match(await page.$eval('#about', node => node.textContent ?? ''), /فروشگاه نمونه/);
      assert.match(await page.$eval('#faq', node => node.textContent ?? ''), /پرسش سراسری/);
      assert.doesNotMatch(await page.$eval('body', node => node.innerText), /معرفی دستی|پرسش دستی|نظر دستی|نشان دستی|تصویر بیرونی/);
      await page.click('#hero button[aria-label="اسلاید بعدی"]');
      await page.waitForFunction(() => document.querySelector('#hero h1')?.textContent === 'اسلاید دوم');
      assert.deepEqual(await page.$$eval('#hero a', links => links.map(link => link.textContent?.trim())), ['دکمهٔ مستقل']);
      assert.equal(await page.$eval('#hero a', node => node.getAttribute('href')), storefront + '#about');
      await page.click('[data-testid="store-announcement"] a');
      await page.waitForSelector('#products button[data-category="digital"][aria-pressed="true"]');
      assert.equal(new URL(page.url()).hash, '#category:digital');
      await page.$eval('#banners a[href$="#category:mobile"]', node => (node as HTMLAnchorElement).click());
      await page.waitForSelector('#products button[data-category="mobile"][aria-pressed="true"]');
      assert.equal(new URL(page.url()).pathname, storefront);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    }));

  test(`${template} displays merchant appearance settings on the mobile storefront`, () =>
    visit(`${storefront}?template=${template}&theme-customization`, 390, async page => {
      await waitText(page, 'پیام سفارشی فروشگاه');
      await waitText(page, 'عنوان سفارشی بنر');
      await waitText(page, 'کاتالوگ سفارشی');
      const categories = template === 'fashion' ? '[data-testid="store-category-macro"] .fashion-category-grid'
        : template === 'modern' ? '.modern-category-grid' : '[data-testid="store-category-tiles"]';
      await page.waitForSelector(categories);
      assert.equal(await page.$$eval(`${categories} a`, links => links.length), 1);
      assert.match(await page.$eval(`${categories} a`, link => link.textContent || ''), /خانه و زندگی فروشگاه/);
      const body = template === 'fashion' ? 'main#fashion-main' : `main[data-storefront-theme="tpl-${template}-1"]`;
      assert.equal(await page.$eval(body, node =>
        (node as HTMLElement).style.getPropertyValue('--tpl-accent')), '#31556c');
      const photo = template === 'fashion' ? '.fashion-product-image' : '.product-card-media';
      await page.waitForSelector(photo);
      assert.equal(await page.$eval(photo, node => getComputedStyle(node).backgroundColor), 'rgb(242, 242, 242)');
    }));
}

for (const [template, paper] of Object.entries(themes)) {
  test(`${template} keeps discovery, model selection and checkout scoped on mobile`, () =>
    visit(`${storefront}?template=${template}&pdp-flow`, 320, async page => {
      await page.waitForSelector(items, { visible: true });
      assert.ok(await page.$(`header[data-storefront-theme="tpl-${template}-1"]`));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
      assert.equal(await page.$eval(`${items} .product-card-media img`, image => getComputedStyle(image).objectFit), 'cover');
      await page.click('header a[aria-label="جست‌وجو در ویترین"]');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'fashion-search');
      assert.ok(await page.$('header form[role="search"] #fashion-search'));
      await fillInput(page, '#fashion-search', 'ديجيتال');
      await page.keyboard.press('Enter');
      await page.waitForFunction(selector => document.querySelectorAll(selector).length === 2, {}, items);
      await page.click('header a[aria-label="جست‌وجو در ویترین"]');
      await page.click('header button[aria-label="پاک کردن جست‌وجو"]');
      await page.keyboard.press('Escape');
      await clickText(page, 'نمایش کالاهای بیشتر');
      await page.waitForFunction(selector => document.querySelectorAll(selector).length === 16, {}, items);

      await page.select('#products select', 'cheapest');
      await page.waitForSelector(`${items} .product-title-link`, { visible: true });
      assert.match(await page.$eval(`${items} .product-title-link`, a => a.getAttribute('href') || ''), /\/store\/batch-eight-store\/product\/batch8-product-0$/);
      await page.click(`${items} button[aria-label^="انتخاب مدل"]`);
      await page.waitForSelector(`.fashion-pdp[data-storefront-theme="tpl-${template}-1"]`);
      const scope = new URL(page.url()).pathname;
      assert.equal(scope, `${storefront}/product/batch8-product-0`);
      const choose = '.fashion-pdp button';
      await clickText(page, 'سبز', choose);
      await page.waitForFunction(() => Array.from(document.querySelectorAll('.fashion-pdp button[aria-pressed="true"]'))
        .some(button => button.textContent?.includes('سبز')));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
      const buyBeforeSpecs = await page.$eval(buyPanel, panel => (panel.compareDocumentPosition(
        document.querySelector('button[aria-controls][aria-pressed]')!,
      ) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
      assert.equal(buyBeforeSpecs, true);
      assert.equal(await page.$eval('.fashion-pdp-price', price => /عدد موجود در/.test(price.textContent ?? '')), false);
      assert.ok(await page.$(`${buyPanel} button[title="خرید فوری بدون سبد خرید"] .lucide-shopping-bag`));
      await page.$eval(`${buyPanel} button[title="افزودن کالا به سبد خرید"]`, button => (button as HTMLButtonElement).click());
      const drawer = `[data-checkout-scope="storefront"][data-storefront-theme="tpl-${template}-1"]`;
      await page.waitForSelector(drawer, { visible: true });
      assert.equal(await page.$eval(drawer, node => getComputedStyle(node).backgroundColor), paper);
      assert.match(await page.$eval(drawer, node => node.textContent || ''), /سبز/);
      if (template === 'modern') {
        await page.goBack();
        await page.waitForSelector(drawer, { hidden: true });
        assert.equal(new URL(page.url()).pathname, scope);
        await page.focus('header button[aria-label="سبد خرید"]');
        await page.keyboard.press('Enter');
        await page.waitForSelector(drawer, { visible: true });
        assert.match(await page.$eval(drawer, node => node.textContent || ''), /سبز/);
      }
      await page.focus('#cart-drawer-title');
      await page.keyboard.press('Escape');
      await page.waitForSelector(drawer, { hidden: true });
      await page.click('header a[aria-label="جست‌وجو در ویترین"]');
      await page.waitForSelector('#fashion-search', { visible: true });
      assert.equal(new URL(page.url()).pathname, storefront);
      assert.ok(await page.$('nav[aria-label="منوی پایین ویترین"] button[aria-label^="سبد خرید"]'));
    }));
}

test('Tech serves the approved artwork and switches mobile sources and catalogue ordering', () =>
  visit(storefront + '?template=tech&pdp-flow', 1366, async page => {
    await page.waitForSelector('.tech-sort button', {visible:true});
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#hero img')?.naturalWidth);
    const source = () => page.$eval('#hero img', node => new URL((node as HTMLImageElement).currentSrc).pathname);
    assert.equal(await source(), '/templates/tech/hero.webp');
    assert.deepEqual(await page.$$eval('#banners img', list => list.map(img => img.getAttribute('src'))),
      ['/templates/tech/headset.webp','/templates/tech/keyboard.webp']);
    await page.click('.tech-sort button:nth-child(3)');
    assert.equal(await page.$eval('#products select', el => (el as HTMLSelectElement).value), 'cheapest');
    await page.setViewport({width:390,height:840});
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#hero img')?.currentSrc.endsWith('/templates/tech/mobile.webp'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),390);
  }));
