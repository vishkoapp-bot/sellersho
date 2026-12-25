import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true });
const panel = 'section[aria-label="نظرات مشتریان"]';
const modal = 'dialog[open]';

async function fit(page: Page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth
    && [...document.querySelectorAll('dialog[open]')].every(node => node.scrollWidth <= node.clientWidth)));
}

async function interceptReviews(page: Page) {
  await page.evaluate(() => {
    const original = window.fetch;
    const writes: unknown[] = [];
    const reads: string[] = [];
    Object.assign(window, { reviewWrites: writes, reviewReads: reads });
    const demo = {
      id: 'review-one', storeId: 'fixture-store', storeName: 'فروشگاه نمونه',
      productId: 'batch8-product-0', productTitle: 'دستبند آزمایشی',
      displayName: 'مریم زمانی', body: 'سفارش به موقع رسید و بسته‌بندی سالم بود.',
      rating: 4, isVerifiedBuyer: true, createdAt: '2026-11-18T10:00:00Z',
    };
    const sellerRows = [{ ...demo, status: 'pending' }, { ...demo, id: 'review-two', displayName: 'بهار رستمی', status: 'pending' }];
    const adminRow = { ...demo, status: 'published', canBlock: true, blocked: false, reportCount: 1, reportReasons: ['گزارش آزمایشی نامرتبط'] };
    window.fetch = async (input, options) => {
      const url = new URL(String(input), location.href);
      const path = url.pathname;
      if (!path.includes('reviews') && !path.includes('review-blocks')) return original(input, options);
      const params = url.searchParams;
      const body = options?.body ? JSON.parse(String(options.body)) : undefined;
      if (body) writes.push({ path, storeId: params.get('storeId'), body });
      else reads.push(path + url.search);
      if (path === '/api/v1/customer/reviews' && body) {
        return Response.json({ id: demo.id, review: { ...body, id: demo.id, createdAt: demo.createdAt, status: 'pending' } }, { status: 201 });
      }
      if (path === '/api/v1/seller/reviews') {
        return Response.json({ reviews: sellerRows.filter(item => item.storeId === params.get('storeId')
          && (params.get('status') === 'all' || params.get('status') === item.status)), hasMore: false });
      }
      if (path.startsWith('/api/v1/seller/reviews/')) {
        const item = sellerRows.find(row => path.endsWith(row.id));
        if (item && params.get('storeId') === item.storeId) Object.assign(item, body);
      }
      if (path === '/api/v1/admin/reviews') return Response.json({ reviews: [adminRow], hasMore: false });
      if (path === '/api/v1/admin/review-blocks') adminRow.blocked = body.blocked;
      if (path.startsWith('/api/v1/admin/reviews/')) {
        if (body.status !== 'dismissed') adminRow.status = body.status;
        adminRow.reportCount = 0;
      }
      if (path === '/api/v1/store-reviews') {
        const productId = params.get('productId');
        if (!productId) {
          const offset = Number(params.get('offset')) || 0;
          const items = offset === 0 ? [{ ...demo, body: demo.body.repeat(8) }, { ...demo, id: 'review-two' }, { ...demo, id: 'review-three' }]
            : [{ ...demo, id: 'review-four', displayName: 'پریسا مرادی' }];
          return Response.json({ items, rating: 4, total: 4 });
        }
        const items = [{ ...demo, productId: productId ?? demo.productId },
          { ...demo, id: 'old', body: 'نظر بدون خرید', isVerifiedBuyer: false }];
        return Response.json({ items, rating: 4, total: 1 });
      }
      return Response.json({ success: true });
    };
  });
}
const writes = (page: Page) => page.evaluate(() => (window as any).reviewWrites);

test('a confirmed buyer submits the exact purchased line, with no supplied name or contact details', { timeout: 90000 }, () =>
  visit('/account/orders?access-fixture-role=customer&access-fixture-caps=customer&customer-return-flow', 320, async page => {
    await page.waitForSelector('button[aria-label^="ثبت نظر برای"]');
    await interceptReviews(page);
    await page.click('button[aria-label^="ثبت نظر برای"]');
    await page.waitForSelector(modal);
    await fit(page);
    await page.click(modal + ' input[type="radio"][value="4"]');
    await page.type(modal + ' textarea', 'آزمون https://example.test');
    await page.click(modal + ' button[type="submit"]');
    await waitText(page, 'اطلاعات تماس را از متن نظر حذف کنید');
    assert.deepEqual(await writes(page), []);
    await page.$eval(modal + ' textarea', node => (node as HTMLTextAreaElement).select());
    await page.keyboard.press('Backspace');
    await page.type(modal + ' textarea', 'خرید خوبی بود');
    await page.click(modal + ' button[type="submit"]');
    await page.waitForSelector(modal, { hidden: true });
    await waitText(page, 'در انتظار بررسی');
    assert.deepEqual(await writes(page), [{
      path: '/api/v1/customer/reviews', storeId: null,
      body: { orderId: 'fixture-order', orderItemId: 'return-line-fixture', productId: 'product-bracelet', storeId: 'fixture-central', rating: 4, comment: 'خرید خوبی بود' },
    }]);
    assert.equal(await page.$('button[aria-label^="ثبت نظر برای"]'), null);
    await fit(page);
  }));

test('seller reviews belong to the selected store and rejection requires an explanation', { timeout: 90000 }, () =>
  visit('/?panel=seller&tab=reviews&seller&multi-store', 320, async page => {
    await page.waitForSelector(panel);
    await interceptReviews(page);
    await clickText(page, 'به‌روزرسانی', panel + ' button');
    await waitText(page, 'بهار رستمی');
    await fit(page);
    await clickText(page, 'تأیید و انتشار', panel + ' button');
    await waitText(page, 'نظر منتشر شد.');
    await page.waitForFunction(selector => document.querySelectorAll(selector + ' article').length === 1, {}, panel);
    await clickText(page, 'رد با دلیل', panel + ' button');
    await page.waitForSelector(modal);
    await page.type(modal + ' textarea', 'کم');
    await page.click(modal + ' button[type="submit"]');
    await waitText(page, '۴ تا ۴۰۰ نویسه');
    await page.type(modal + ' textarea', ' و نامرتبط با کالا');
    await page.click(modal + ' button[type="submit"]');
    await waitText(page, 'نظری در انتظار بررسی نیست.');
    const sent = await writes(page);
    assert.deepEqual(sent.map((entry: any) => [entry.storeId, entry.body.status]), [['fixture-store', 'published'], ['fixture-store', 'rejected']]);
    assert.match(sent[1].body.reason, /نامرتبط/);
    await clickText(page, 'همه', panel + ' button');
    await waitText(page, 'بهار رستمی');
    await page.setViewport({ width: 1440, height: 900 });
    await page.select('header select', 'fixture-second-store');
    await waitText(page, 'نظری در انتظار بررسی نیست.');
    assert.doesNotMatch(await page.$eval(panel, element => element.textContent ?? ''), /مریم زمانی|بهار رستمی/);
    await fit(page);
  }));

test('admin handles a private report, hides a review, blocks its author and deletes the review', { timeout: 90000 }, () =>
  visit('/admin?admin=super&section=reviews', 320, async page => {
    await page.waitForSelector(panel);
    await interceptReviews(page);
    await clickText(page, 'گزارش‌شده', panel + ' button');
    await waitText(page, 'گزارش آزمایشی نامرتبط');
    await fit(page);
    for (const [action, success] of [
      ['پنهان کردن', 'نظر از دید عموم پنهان شد.'],
      ['محدود کردن نویسنده', 'ثبت نظر و گزارش برای این نویسنده غیرفعال شد.'],
      ['حذف', 'نظر حذف شد.'],
    ]) {
      await clickText(page, action, panel + ' article button');
      await page.waitForSelector(modal);
      await page.type(modal + ' textarea', 'محتوای نامرتبط با کالا');
      await page.click(modal + ' button[type="submit"]');
      await waitText(page, success);
      await fit(page);
    }
    const sent = await writes(page);
    assert.deepEqual(sent.map((entry: any) => entry.body.status ?? entry.body.blocked), ['hidden', true, 'deleted']);
    assert.equal(sent[1].body.reviewId, 'review-one');
  }));

test('product reviews are scoped to this shop and product, suppress unverified content and allow a private report', { timeout: 90000 }, () =>
  visit('/store/batch-eight-store?template=modern&pdp-flow&access-fixture-role=customer&access-fixture-caps=customer', 320, async page => {
    await page.waitForSelector('#products [data-testid="product-item"]');
    await interceptReviews(page);
    await page.click('#products [data-testid="product-item"] .product-title-link');
    await clickText(page, 'نظرات خریداران');
    await waitText(page, 'مریم زمانی');
    await fit(page);
    const section = '[data-testid="product-verified-reviews"]';
    assert.doesNotMatch(await page.$eval(section, node => node.textContent ?? ''), /نظر بدون خرید/);
    const feed = await page.evaluate(() => (window as any).reviewReads.find((path: string) => path.startsWith('/api/v1/store-reviews?')));
    assert.match(feed, /storeId=fixture-store/);
    assert.match(feed, /productId=batch8-product-/);
    await page.click(section + ' button[aria-label^="گزارش نظر"]');
    await page.waitForSelector(modal + ' input[type="radio"]');
    await page.click(modal + ' input[type="radio"]');
    await page.click(modal + ' button[type="submit"]');
    await waitText(page, 'گزارش ثبت شد');
    assert.deepEqual(await writes(page), [{
      path: '/api/v1/customer/reviews/review-one/report', storeId: null, body: { storeId: 'fixture-store', reason: 'تبلیغات یا هرزنامه' },
    }]);
    await page.goBack();
    const homepage = '[data-testid="store-testimonials"]';
    await page.waitForSelector(homepage, { timeout: 8000 });
    await clickText(page, 'ادامهٔ نظر', homepage + ' button');
    await waitText(page, 'نمایش کمتر');
    await fit(page);
    await clickText(page, 'بعدی', homepage + ' button');
    await waitText(page, 'پریسا مرادی');
    await clickText(page, 'قبلی', homepage + ' button');
    await waitText(page, 'مریم زمانی');
    await page.setViewport({ width: 1440, height: 900 });
    await fit(page);
  }));
