import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser } from '../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

test('a branded banner keeps readable copy inside the frame and links to its category on mobile', async () => {
  await visit('/?editorial', 320, async page => {
    await page.waitForSelector('.central-hero-caption', { visible: true });
    await page.waitForFunction(() => (document.querySelector<HTMLImageElement>('.central-hero-banner')?.naturalWidth ?? 0) > 0);
    assert.equal(await page.$eval('.central-hero-banner', image => image.getAttribute('src')), '/storefront/campaigns/selersho-editorial-digital-v1.webp');
    assert.equal(await page.$eval('.central-hero-caption h2', title => title.textContent), 'دیجیتال برای هر روز');
    assert.equal(await page.$eval('.central-hero-media a', link => link.getAttribute('href')), '/?category=digital');
    assert.ok(await page.$eval('.central-hero-caption', caption => {
      const frame = caption.getBoundingClientRect();
      return [...caption.children].every(child => {
        const bounds = child.getBoundingClientRect();
        return bounds.top >= frame.top && bounds.bottom <= frame.bottom && bounds.left >= frame.left && bounds.right <= frame.right;
      });
    }));
    const controls = '.central-hero-media .central-campaign-controls';
    assert.ok(await page.$eval(controls, group => {
      const bounds = group.getBoundingClientRect();
      const frame = group.closest('.central-hero-media')!.getBoundingClientRect();
      const caption = group.parentElement!.querySelector('.central-hero-caption')!.getBoundingClientRect();
      return bounds.left >= frame.left && bounds.right <= caption.left &&
        bounds.top >= frame.top && bounds.bottom <= frame.bottom &&
        [...group.querySelectorAll('button')].every(button => {
          const target = button.getBoundingClientRect();
          return target.width >= 44 && target.height >= 44;
        });
    }));
    await page.focus(`${controls} button[aria-label="پیشنهاد بعدی"]`);
    await page.keyboard.press('Enter');
    assert.equal(await page.$eval('.central-hero-caption h2', title => title.textContent), 'خانه و زندگی');
    assert.equal(await page.$eval('.central-hero-media a', link => link.getAttribute('href')), '/?category=home');
    await page.keyboard.press('Enter');
    assert.equal(await page.$eval('.central-hero-caption h2', title => title.textContent), 'دیجیتال برای هر روز');
  });
});

test('the desktop banner fills the width of the homepage and its own frame', async () => {
  await visit('/', 1920, async page => {
    await page.waitForSelector('.central-hero-banner', { visible: true });
    const layout = await page.$eval('.central-hero', hero => {
      const frame = hero.querySelector('.central-hero-media')!.getBoundingClientRect();
      const image = hero.querySelector('.central-hero-banner')!;
      const section = hero.getBoundingClientRect();
      return { left: frame.left, right: frame.right, sectionLeft: section.left, sectionRight: section.right, fit: getComputedStyle(image).objectFit };
    });
    assert.equal(layout.left, layout.sectionLeft);
    assert.equal(layout.right, layout.sectionRight);
    assert.equal(layout.fit, 'cover');
  });
});

test('managed and branded banners reserve the same height for the hero frame', async () => {
  const heights: number[] = [];
  for (const route of ['/', '/?editorial']) {
    await visit(route, 1024, async page => {
      await page.waitForSelector('.central-hero-banner', { visible: true });
      await page.evaluate(() => document.fonts.ready);
      heights.push(await page.$eval('.central-hero-media', media => media.getBoundingClientRect().height));
    });
  }
  assert.equal(heights[0], heights[1]);
});

test('a single mobile home banner keeps its campaign link and has no separate action bar', async () => {
  await visit('/', 320, async page => {
    await page.waitForSelector('.central-hero-banner', { visible: true });
    assert.equal(await page.$eval('main > section', element => element.className), 'central-hero');
    assert.equal(await page.$('.central-intro-copy'), null);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    assert.match(await page.$eval('.central-hero-caption h2', title => title.textContent ?? ''), /کالاهای دیجیتال/);
    assert.equal(await page.$eval('.central-hero-banner', image => image.getAttribute('alt')), '');
    assert.equal(await page.$('.central-hero-bar, .central-hero button'), null);
    await page.focus('.central-hero-media a[href="#products-section"]');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#products-section');
  });
});

test('a secondary campaign retains its headline and CTA on mobile', async () => {
  await visit('/', 390, async page => {
    const campaign = '[data-testid="slider-banner"]';
    await page.waitForSelector(`${campaign} h2`, { visible: true });
    assert.equal(await page.$eval(`${campaign} a`, link => link.getAttribute('href')), '#products-section');
    assert.ok(await page.$eval(campaign, frame => {
      const link = frame.querySelector('a')!.getBoundingClientRect();
      const bounds = frame.getBoundingClientRect();
      return link.height >= 44 && link.bottom <= bounds.bottom && link.left >= bounds.left && link.right <= bounds.right;
    }));
  });
});
