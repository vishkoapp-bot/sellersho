import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, fillInput, waitText } from '../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

test('mobile tracking uses the shop palette, fits at 320px, and closes back to its trigger', async () => {
  await visit('/', 320, async page => {
    const trigger = '.central-track-mobile';
    await page.locator(trigger).click();
    await page.waitForSelector('dialog.tracking-dialog[open]');
    await waitText(page, 'سفارشی برای نمایش در دسترس نیست');
    const dialog = await page.$eval('dialog.tracking-dialog', node => ({
      width: node.getBoundingClientRect().width,
      accent: getComputedStyle(node.querySelector('button.tracking-submit')!).backgroundColor,
      input: node.querySelector('input')?.getBoundingClientRect().height ?? 0,
    }));
    assert.ok(dialog.width < 320 && dialog.input >= 44);
    assert.equal(dialog.accent, 'rgb(22, 70, 56)');
    await fillInput(page, 'input[name="tracking-code"]', 'UNKNOWN-21');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog [role="alert"]');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.tracking-dialog', { hidden: true });
    assert.equal(await page.evaluate(selector => document.activeElement?.matches(selector), trigger), true);
  });
});

test('a guest can track an order by its receipt code and only sees the public shipment status', async () => {
  await visit('/?tracking-orders', 390, async page => {
    await page.locator('.central-track-mobile').click();
    await fillInput(page, 'input[name="tracking-code"]', 'public-۱۲۳');
    await page.keyboard.press('Enter');
    await waitText(page, 'در مسیر تحویل');
    const text = await page.$eval('dialog.tracking-dialog', node => node.textContent ?? '');
    assert.match(text, /PUBLIC-123/);
    assert.equal(await page.$('dialog section[aria-label="خلاصه سفارش"]'), null);
    assert.doesNotMatch(text, /مبلغ سفارش|دریافت کردم|خریدار آزمایشی/);
  });
});

test('opening tracking loads account orders and can find an older order in the current store', async () => {
  await visit('/?access-fixture-role=customer&access-fixture-caps=customer&tracking-orders', 1280, async page => {
    await page.waitForFunction(() => (window as any).batch8Fixture?.state().isSessionReady);
    await page.locator('.central-track').click();
    await waitText(page, 'DEMO-125');
    await waitText(page, 'در انتظار پرداخت');
    assert.equal(await page.$eval('dialog.tracking-dialog', node => node.textContent?.includes('OTHER-900')), false);
    await fillInput(page, 'input[name="tracking-code"]', 'other-900');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog [role="alert"]');
    await fillInput(page, 'input[name="tracking-code"]', 'demo-125');
    await page.keyboard.press('Enter');
    await waitText(page, 'شرکت حمل نمونه');
    assert.equal(await page.$('dialog [role="alert"]'), null);
    await fillInput(page, 'input[name="tracking-code"]', 'older-212');
    await page.keyboard.press('Enter');
    await waitText(page, 'OLDER-212');
    await waitText(page, 'در مسیر تحویل');
    await waitText(page, 'خریدار آزمایشی');
  });
});

test('private mixed tracking keeps each pickup fare and code together', async () => {
  for (const width of [390, 1440]) {
    await visit('/?access-fixture-role=customer&access-fixture-caps=customer&tracking-orders', width, async page => {
      await page.waitForFunction(() => (window as any).batch8Fixture?.state().isSessionReady);
      await page.evaluate(() => {
        const fetchOrder = window.fetch.bind(window);
        window.fetch = async (input, options) => String(input).endsWith('/orders/central-tracking/shipping')
          ? Response.json({
            fulfillmentMethod: 'mixed', centralFares: [81000], trackingNumber: 'CENTRAL-301',
            shipments: [
              { status: 'shipped', fare: 61864, carrier: 'tapin-post', trackingNumber: 'POST-101' },
              { status: 'processing', fare: 72111 },
            ],
          })
          : fetchOrder(input, options);
      });
      await page.locator(width === 390 ? '.central-track-mobile' : '.central-track').click();
      await waitText(page, 'POST-101');
      const sections = await page.$$eval('dialog.tracking-dialog section.tracking-card', cards =>
        cards.map(card => card.textContent ?? ''));
      assert.ok(sections.some(text => text.includes('۶۱٬۸۶۴') && text.includes('POST-101') && !text.includes('CENTRAL-301')));
      assert.ok(sections.some(text => text.includes('۷۲٬۱۱۱') && text.includes('در حال آماده‌سازی') && !text.includes('POST-101')));
      assert.ok(sections.some(text => text.includes('۸۱٬۰۰۰') && text.includes('CENTRAL-301')));
      assert.ok(await page.$eval('dialog.tracking-dialog', dialog => dialog.scrollWidth <= dialog.clientWidth));
    });
  }
});
