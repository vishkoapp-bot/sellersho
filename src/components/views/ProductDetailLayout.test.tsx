import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true });
const buy = 'button[aria-label="افزایش تعداد"]';

test('long Persian product titles fit without truncation and originality follows the catalog flag', async () => {
  for (const width of [360, 1366]) {
    await visit('/product/jm-79536?joy-title', width, async page => {
      await page.waitForSelector('.central-pdp-title');
      await page.evaluate(() => document.fonts.ready);
      const result = await page.$eval('.central-pdp-title', title => {
        const style = getComputedStyle(title);
        return {
          font: parseFloat(style.fontSize),
          lines: Math.round(title.getBoundingClientRect().height / parseFloat(style.lineHeight)),
          fits: title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight + 1,
          intro: title.parentElement?.textContent,
        };
      });
      assert.match(result.intro ?? '', /اصالت کالا/);
      assert.match(result.intro ?? '', /OP_X8.*آب شیرین کن/);
      assert.ok(result.font >= 17 && result.font <= 24 && result.lines <= 3 && result.fits, JSON.stringify(result));
    });
  }
  for (const confirmed of [true, false]) {
    await visit('/?category=all&joy-title' + (confirmed ? '' : '&unconfirmed'), 360, async page => {
      const card = '[data-testid="product-item"]:has([href*="jm-79536"])';
      await page.waitForSelector(card);
      const text = await page.$eval(card, node => node.textContent ?? '');
      assert.equal(text.includes('اصالت کالا'), confirmed);
      assert.equal(text.includes('اصالت تأیید نشده'), !confirmed);
    });
  }
  await visit('/product/jm-79536?joy-title&unconfirmed', 360, async page => {
    await page.waitForSelector('.central-pdp-title');
    const intro = await page.$eval('.central-pdp-title', title => title.parentElement?.textContent ?? '');
    assert.match(intro, /اصالت تأیید نشده/);
    assert.doesNotMatch(intro, /اصالت کالا|ضمانت اصالت|کالای غیر اصل/);
  });
});

test('central campaign and discount badges fit a narrow screen and keep the actual discount beside the old price', async () => {
  const campaign = '.shop-badge--campaign';
  const palette = 'rgb(239, 199, 113)';
  await visit('/?category=all&promo-badges', 320, async page => {
    const card = '[data-testid="product-item"]:has([href*="batch8-product-0"])';
    await page.waitForSelector(card + ' ' + campaign);
    const badges = await page.$eval(card, (node, selector) => {
      const promo = node.querySelector(selector)!;
      const notice = node.querySelector('.shop-badge--notice')!;
      const media = node.querySelector('.product-card-media')!.getBoundingClientRect();
      const box = promo.getBoundingClientRect();
      return {
        color: getComputedStyle(promo).backgroundColor,
        mediaColor: getComputedStyle(node.querySelector('.product-card-media')!).backgroundColor,
        fits: box.left >= media.left && box.right <= media.right && box.bottom <= notice.getBoundingClientRect().top,
        campaignCount: node.querySelectorAll(selector).length,
        priceBadge: node.querySelector('[data-testid="discount-badge"]')?.textContent?.trim(),
      };
    }, campaign);
    assert.deepEqual(badges, { color: palette, mediaColor: 'rgb(242, 242, 242)', fits: true, campaignCount: 1, priceBadge: '۲۰٪' });
  });
  await visit('/product/batch8-product-0?promo-badges', 320, async page => {
    const badge = '.central-pdp-gallery ' + campaign;
    await page.waitForSelector(badge);
    assert.equal(await page.$eval(badge, node => getComputedStyle(node).backgroundColor), palette);
    assert.equal(await page.$eval(badge + ' bdi', node => node.textContent), '۲۰٪');
    assert.equal(await page.$eval('.central-pdp-gallery-frame', node => getComputedStyle(node).backgroundColor), 'rgb(242, 242, 242)');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  });
});
test('a legacy product defaults to the cheapest real model and ignores links to the parent placeholder', async () => {
  await visit('/product/batch8-product-0?legacy-parent&spnc=LEGACY-PARENT', 390, async page => {
    const options = '.central-pdp-options button';
    await page.waitForSelector(options);
    assert.deepEqual(await page.$$eval(options, buttons => buttons.map(button => button.textContent?.trim())), ['اسپرت', 'استاندارد']);
    assert.equal(await page.$eval(`${options}[aria-pressed="true"]`, button => button.textContent?.trim()), 'استاندارد');
    assert.equal(await page.$eval('.central-pdp-subtotal strong', node => node.textContent?.trim()), '۱۲۰٬۰۰۰ تومان');
    await page.waitForSelector('.central-pdp-actions button:not(:disabled)');
    await clickText(page, 'اسپرت', options);
    assert.equal(await page.$eval('.central-pdp-subtotal strong', node => node.textContent?.trim()), '۱۵۰٬۰۰۰ تومان');
    await page.waitForSelector('.central-pdp-actions button:not(:disabled)');
  });
});
test('a non-original product is identified on the detail page without an authenticity promise', async () => {
  await visit('/product/batch8-product-3', 390, async page => {
    await page.waitForSelector('.central-pdp-title');
    const content = await page.$eval('main', main => main.textContent ?? '');
    assert.match(content, /کالای غیر اصل/);
    assert.doesNotMatch(content, /ضمانت اصالت/);
  });
});
test('central PDP shows an accessible mobile purchase shortcut with a live subtotal and no duplicate controls', async () => {
  await visit('/product/batch8-product-0', 390, async page => {
    await page.waitForSelector('.central-pdp-mobile-buy button', { visible: true });
    const assurances = '.central-pdp-purchase ul[aria-label="ارسال و ضمانت"]';
    const [warranty, returns, ...extra] = await page.$$eval(`${assurances} li`, items => items.map(item => item.textContent?.trim() ?? ''));
    assert.equal(warranty, 'ضمانت اصالت کالا');
    assert.match(returns, /مهلت تست و بازگشت/);
    assert.deepEqual(extra, []);
    assert.doesNotMatch(await page.$eval('main', element => element.textContent ?? ''), /ارسال از انبار مرکزی با بسته‌بندی ایمن/);
    const shortcut = await page.waitForSelector('.central-pdp-mobile-buy', { visible: true });
    assert.equal(await shortcut?.$eval('strong', node => node.textContent?.trim()), '۱۰۰٬۰۰۰ تومان');
    const padding = await page.evaluate(() => {
      const bar = document.querySelector('.central-pdp-mobile-buy')!.getBoundingClientRect();
      const nav = [...document.querySelectorAll('nav.fixed')].find(node => node.getClientRects().length);
      return { bottom: bar.bottom, navTop: nav?.getBoundingClientRect().top ?? innerHeight };
    });
    assert.ok(padding.bottom <= padding.navTop);
    await page.click('.central-pdp-mobile-buy button');
    await page.waitForSelector('.central-pdp-mobile-buy', { hidden: true });
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'central-pdp-purchase');
    await page.click(buy);
    assert.equal(await page.$eval('.central-pdp-subtotal strong', node => node.textContent?.trim()), '۲۰۰٬۰۰۰ تومان');
    assert.equal(await page.$$eval(buy, buttons => buttons.length), 1);
    await clickText(page, 'مشخصات فنی');
    await waitText(page, 'توضیحات کالای نمونه');
  });
});

test('central PDP follows the linked model and reflects new selection, price, and quantity limits', async () => {
  await visit('/product/batch8-product-0?pdp-flow&spnc=PDP-FOREST&utm_source=qr#details', 390, async page => {
    await page.waitForSelector('.central-pdp-options button[aria-pressed="true"]');
    assert.equal(await page.$eval('.central-pdp-options button[aria-pressed="true"]', node => node.textContent?.trim()), 'سبز');
    await waitText(page, 'برای مدل انتخاب‌شده تصویر جداگانه ثبت نشده است.');
    assert.equal(await page.$eval('.central-pdp-subtotal strong', node => node.textContent?.trim()), '۱۵۰٬۰۰۰ تومان');
    const historyLength = await page.evaluate(() => history.length);
    await clickText(page, 'سنگی', '.central-pdp-options button');
    const updatedAddress = new URL(page.url());
    assert.equal(updatedAddress.searchParams.get('spnc'), 'PDP-STONE');
    assert.equal(updatedAddress.searchParams.get('utm_source'), 'qr');
    assert.equal(updatedAddress.hash, '#details');
    assert.equal(await page.evaluate(() => history.length), historyLength);
    assert.equal(await page.$eval('.central-pdp-subtotal strong', node => node.textContent?.trim()), '۲۰۰٬۰۰۰ تومان');
    assert.equal(await page.$eval('button[aria-label="کاهش تعداد"]', button => (button as HTMLButtonElement).disabled), true);

    const zoom = 'button[aria-label="بزرگ‌نمایی تصویر"]';
    const media = '.central-pdp-gallery-frame img';
    await page.waitForFunction(selector => (document.querySelector(selector) as HTMLImageElement)?.naturalWidth > 0, {}, media);
    assert.equal(await page.$('.central-pdp-stock'), null);
    assert.equal(await page.$eval(media, image => getComputedStyle(image).objectFit), 'cover');
    assert.equal(await page.$eval(media, image => image.clientWidth === image.parentElement?.clientWidth && image.clientHeight === image.parentElement?.clientHeight), true);
    assert.ok(await page.$('.central-pdp-secondary .lucide-shopping-bag'));
    await page.click(zoom);
    await page.waitForSelector('dialog[open]', { visible: true });
    assert.equal(await page.$eval('dialog[open] img', image => getComputedStyle(image).objectFit), 'contain');
    await page.waitForFunction(() => Boolean(document.activeElement?.closest('dialog[open]')));
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'بزرگ‌نمایی تصویر');
  });
});

test('central PDP shows unavailable stock without offering checkout actions', async () => {
  await visit('/product/batch8-product-0?pdp-flow&sold-out', 390, async page => {
    await page.waitForSelector('.central-pdp-stock');
    assert.equal(await page.$eval('.central-pdp-stock', badge => badge.textContent?.trim()), 'ناموجود');
    assert.equal(await page.$('.central-pdp-actions, .central-pdp-mobile-buy'), null);
  });
});

test('variant selection creates a public numeric link that reopens the same model', async () => {
  const selector = '[data-testid="variant-selector"] button';
  const selected = `${selector}[aria-pressed="true"]`;
  let variantAddress = '';
  await visit('/product/batch8-product-0?pdp-flow&product-links&variant-numbers&utm_source=qr#details', 390, async page => {
    await page.waitForSelector(selected);
    assert.equal(await page.$eval(selected, node => node.textContent?.trim()), 'سنگی');
    await clickText(page, 'سبز', selector);
    const url = new URL(await page.evaluate(() => location.href));
    assert.equal(url.searchParams.get('spnc'), '20000002');
    assert.equal(url.searchParams.get('utm_source'), 'qr');
    assert.equal(url.hash, '#details');
    assert.match(url.pathname, /^\/product\/spn-10000001\//);
    variantAddress = url.pathname + url.search + url.hash;

    await page.evaluate(`Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async ({ url }) => document.body.setAttribute('data-shared-address', url ?? ''),
    })`);
    await page.click('button[aria-label="اشتراک‌گذاری"]');
    const shared = await page.$eval('body', node => node.getAttribute('data-shared-address'));
    assert.equal(shared, url.origin + url.pathname + '?spnc=20000002');
  });
  for (const address of [variantAddress, variantAddress.replace('spnc=20000002', 'spnc=PDP-FOREST')]) {
    await visit(address, 390, async page => {
      await page.waitForSelector(selected);
      assert.equal(await page.$eval(selected, node => node.textContent?.trim()), 'سبز');
      assert.equal(await page.$eval('.central-pdp-subtotal strong', node => node.textContent?.trim()), '۱۵۰٬۰۰۰ تومان');
    });
  }
});

test('central PDP shows the purchase section beside the gallery on desktop', async () => {
  await visit('/product/batch8-product-0', 1280, async page => {
    await page.waitForSelector('.central-pdp-purchase', { visible: true });
    const geometry = await page.evaluate(() => {
      const gallery = document.querySelector('.central-pdp-gallery')!.getBoundingClientRect();
      const buy = document.querySelector('.central-pdp-purchase')!.getBoundingClientRect();
      const detail = document.querySelector('.central-pdp-details')!.getBoundingClientRect();
      return { galleryLeft: gallery.left, buyRight: buy.right, buyBottom: buy.bottom, detailsTop: detail.top };
    });
    assert.ok(geometry.galleryLeft > geometry.buyRight && geometry.detailsTop > geometry.buyBottom);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('.central-pdp-mobile-buy')?.getClientRects().length)), false);
  });
});

test('central PDP keeps purchase options beside the image at tablet width', async () => {
  await visit('/product/batch8-product-0?pdp-flow', 768, async page => {
    await page.waitForSelector('.central-pdp-options', { visible: true });
    const geometry = await page.evaluate(() => {
      const gallery = document.querySelector('.central-pdp-gallery')!.getBoundingClientRect();
      const buy = document.querySelector('.central-pdp-purchase')!.getBoundingClientRect();
      return { sameRow: gallery.top === buy.top, fits: buy.right < gallery.left, width: document.documentElement.scrollWidth };
    });
    assert.deepEqual(geometry, { sameRow: true, fits: true, width: 768 });
  });
});

for (const scope of ['/store/batch-eight-store']) {
  test(`${scope || 'central'} PDP shows the floating buy bar on downward scroll and hides it when returning to the tabs`, async () => {
    await visit(`${scope}/product/batch8-product-0`, 390, async page => {
      await page.waitForSelector(buy, { visible: true });
      await page.waitForSelector('[data-testid="product-related"]');
      const floating = `div.fixed.${scope ? 'bottom-0' : 'bottom-16'} ${buy}`;
      const tab = 'button';
      await page.$eval(buy, button => {
        const bar = button.parentElement!.parentElement!;
        window.scrollTo(0, window.scrollY + bar.getBoundingClientRect().bottom + 8);
      });
      await page.waitForSelector(floating, { visible: true });
      const loaded = await page.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].some(font => font.family === 'Vazirmatn' && font.status === 'loaded');
      });
      assert.ok(loaded, 'PDP geometry must use the bundled Vazirmatn font');
      const geometry = await page.evaluate((selector, tabSelector) => {
        const bar = document.querySelector(selector)!.parentElement!.parentElement!.getBoundingClientRect();
        const specs = [...document.querySelectorAll(tabSelector)].find(node => node.textContent?.trim() === 'مشخصات فنی')!;
        const description = [...document.querySelectorAll('p')].find(node => node.textContent?.trim() === 'توضیحات کالای نمونه')!;
        const nav = [...document.querySelectorAll('nav.fixed')].find(node => node.getClientRects().length);
        return {
          tabBottom: specs.getBoundingClientRect().bottom,
          descriptionBottom: description.getBoundingClientRect().bottom,
          barTop: bar.top,
          bottom: innerHeight - bar.bottom,
          buyBarHeight: bar.height,
          fixedBuyBars: document.querySelectorAll(selector).length,
          navHeight: nav?.getBoundingClientRect().height ?? 0,
          padding: parseFloat(getComputedStyle(document.querySelector('.pb-36')!).paddingBottom),
        };
      }, floating, tab);
      assert.ok(geometry.tabBottom < geometry.barTop && geometry.descriptionBottom < geometry.barTop);
      assert.equal(geometry.bottom, scope ? 0 : 64);
      assert.equal(geometry.navHeight, scope ? 0 : 64);
      assert.equal(geometry.fixedBuyBars, 1);
      assert.ok(geometry.padding >= geometry.buyBarHeight + geometry.navHeight, JSON.stringify(geometry));
      await page.evaluate(() => {
        [...document.querySelectorAll('button')].find(node => node.textContent?.trim() === 'مشخصات فنی')?.scrollIntoView({ block: 'center' });
      });
      await page.waitForSelector(floating, { hidden: true });
      assert.ok(await page.evaluate(() => {
        const button = [...document.querySelectorAll('button')].find(node => node.textContent?.trim() === 'مشخصات فنی')!;
        const bounds = button.getBoundingClientRect();
        return bounds.top >= 0 && bounds.bottom < innerHeight - 64;
      }));
    });
  });
}

test('mobile add-to-cart toast leaves the open drawer close button tappable', async () => {
  await visit('/product/batch8-product-0', 390, async page => {
    await clickText(page, 'افزودن به سبد');
    await waitText(page, 'به سبد خرید افزوده شد');
    await clickText(page, 'مشاهدهٔ سبد خرید');
    await page.waitForSelector('[data-toast-stack]', { visible: true });
    await page.waitForFunction(() => ['جمع کالاها', 'مبلغ قابل پرداخت'].some(copy => document.body.innerText.includes(copy)));
    const close = 'button[aria-label="بستن سبد خرید"]';
    await page.waitForSelector(close, { visible: true });
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('[data-checkout-scope]')!).opacity) === 1);
    assert.ok(await page.$eval(close, button => {
      const bounds = button.getBoundingClientRect();
      const toast = document.querySelector('.toast-message')!.getBoundingClientRect();
      return toast.top >= bounds.bottom &&
        button.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
    }));
    await page.tap(close);
    await page.waitForSelector('#cart-drawer-title', { hidden: true });
  });
});
