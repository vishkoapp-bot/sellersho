import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../scripts/fixtures/catalog/batch8-browser';
import { formatPrice } from '../utils/formatters';

const visit = batch8Browser({ secureOrigin: true });
const noRefund = {
  status: 'none', currency: 'TOMAN', amountToman: 0, pendingToman: 0, succeededToman: 0,
  failedToman: 0, unknownToman: 0, destination: 'none', needsReview: false,
};
for (const fare of [0, 15000]) {
  test(`checkout and order views display an explicit shipping fare of ${fare} toman`, async () => {
    const expected = `${formatPrice(fare)} تومان`;
    await visit('/', 390, async page => {
      await page.waitForFunction(() => (window as any).batch8Fixture?.state?.().productCount === 24);
      await page.evaluate(cost => (window as any).batch8Fixture.openCheckout(cost), fare);
      await waitText(page, 'انبار نمونه');
      const amounts = await page.evaluate(() => [...document.querySelectorAll('span')]
        .filter(node => node.textContent === 'هزینه ارسال سفارش:' || node.textContent?.includes('محموله ۱ · از انبار نمونه'))
        .map(node => node.nextElementSibling?.textContent?.trim()));
      assert.ok(amounts.length >= 2);
      assert.ok(amounts.every(value => value === expected));
      assert.doesNotMatch(await page.$eval('body', body => body.innerText), /رایگان/);

      await page.evaluate(() => (window as any).batch8Fixture.showCheckoutError());
      await waitText(page, 'خطای آزمایشی ثبت سفارش');
      assert.ok(await page.$eval('.fixed.top-4.z-\\[10000\\]', node => node.textContent?.includes('خطای آزمایشی ثبت سفارش')));
    });
    for (const detail of [false, true]) {
      await visit('/', 390, async page => {
        await page.waitForFunction(() => typeof (window as any).batch8Fixture?.showOrder === 'function');
        await page.evaluate((cost, inDetail) => (window as any).batch8Fixture.showOrder(cost, inDetail), fare, detail);
        await page.waitForSelector('#fixture-order');
        const amounts = await page.$$eval('#fixture-order span', nodes => nodes
          .filter(node => node.textContent?.trim() === 'هزینه ارسال:')
          .map(node => node.nextElementSibling?.textContent?.trim()));
        assert.deepEqual(amounts, [expected]);
        assert.doesNotMatch(await page.$eval('#fixture-order', order => (order as HTMLElement).innerText), /رایگان/);
      });
    }
  });
}

test('shopping from an empty central cart dismisses the dialog and opens the catalog', async () => {
  await visit('/', 390, async page => {
    await clickText(page, 'سبد خرید');
    await waitText(page, 'سبد خرید شما در حال حاضر خالی است.');
    await clickText(page, 'مشاهده محصولات');
    await page.waitForSelector('button[aria-label="بستن سبد خرید"]', { hidden: true, timeout: 2000 });
    await page.waitForFunction(() => (window as any).batch8Fixture?.state().view === 'catalog');
  });
});

test('mobile checkout keeps the address in front and can close by keyboard', async () => {
  await visit('/', 390, async page => {
    await page.waitForFunction(() => (window as any).batch8Fixture?.state?.().productCount === 24);
    await page.evaluate(() => (window as any).batch8Fixture.openCheckout(15000));
    await page.waitForSelector('[role="dialog"][aria-labelledby="cart-drawer-title"]', { timeout: 2000 });
    assert.equal(await page.$eval('[aria-current="step"] > span:last-child', el => el.textContent?.trim()), 'نشانی و ثبت');
    await page.waitForFunction(() => document.activeElement?.id === 'cart-drawer-title');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#cart-drawer-title', { hidden: true });
  });
});

test('an address edit disables checkout before the debounced shipping quote refresh', async () => {
  await visit('/', 390, async page => {
    await page.waitForFunction(() => (window as any).batch8Fixture?.state?.().productCount === 24);
    await page.evaluate(() => (window as any).batch8Fixture.openCheckout(15000));
    const submit = 'button[form="checkout-details"]';
    await page.waitForSelector(`${submit}:not(:disabled)`);
    const blocked = await page.$eval('#cart-checkout-address', async (node, selector) => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setValue.call(node, 'نشانی ویرایش‌شده');
      node.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      return document.querySelector<HTMLButtonElement>(selector)?.disabled;
    }, submit);
    assert.equal(blocked, true);
    await page.waitForSelector(`${submit}:not(:disabled)`);
  });
});

for (const { loseResponse, baleAvailable } of [
  { loseResponse: false, baleAvailable: false },
  { loseResponse: true, baleAvailable: false },
  { loseResponse: false, baleAvailable: true },
]) {
  test(`mobile checkout keeps unpaid orders out of fulfillment after ${loseResponse ? 'recovery' : 'registration'}${baleAvailable ? ' with Bale available' : ''}`, async () => {
    await visit('/?access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
      await page.waitForFunction(() => {
        const state = (window as any).batch8Fixture?.state?.();
        return state?.productCount === 24 && state.isSessionReady && !!state.userId;
      });
      await page.evaluate((dropResponse, available) => {
        const fetchFixture = window.fetch.bind(window);
        const order = {
          id: 'unpaid-mobile', orderNumber: 'MOBILE-UNPAID', storeId: 'fixture-central', storeName: 'فروشگاه مرکزی',
          totalAmount: 100000, payableAmount: 115000, shippingCost: 15000, discountAmount: 0,
          status: 'processing', paymentStatus: 'pending', paymentMethod: 'cash', createdAt: '2026-12-10', trackingCode: '',
          items: [{ id: 'mobile-line', productId: 'batch8-product-0', productTitle: 'کالای آزمایشی', quantity: 1, finalUnitPrice: 100000 }],
        };
        const paid = { ...order, id: 'paid-mobile', orderNumber: 'MOBILE-PAID', status: 'pending', paymentStatus: 'paid' };
        let attemptId = '';
        const state = { submissions: 0, recoveries: 0 };
        (window as any).checkoutPaymentFixture = state;
        (window as any).confirmFixturePayment = () => { order.paymentStatus = 'paid'; };
        window.fetch = async (input, options) => {
          const { pathname: path, searchParams } = new URL(String(input), window.location.href);
          if (path === '/api/v1/orders') {
            if (options?.method !== 'POST') {
              const orders = attemptId ? [order, paid] : [paid];
              const pending = searchParams.get('stage') === 'pending';
              return Response.json({ orders: pending ? orders.filter(item => item.paymentStatus === 'pending') : orders, hasMore: false });
            }
            state.submissions++;
            attemptId = JSON.parse(String(options.body)).idempotencyKey;
            if (dropResponse) throw new TypeError('checkout connection interrupted');
            return Response.json(order, { status: 201 });
          }
          if (attemptId && path === `/api/v1/checkout-attempts/${attemptId}`) {
            state.recoveries++;
            return Response.json({ attemptId, state: 'completed', order });
          }
          if (path === '/api/v1/payments/shaparak/token') return Response.json({ error: 'Payment unavailable' }, { status: 503 });
          if (path === '/api/v1/payments/bale/status') return Response.json({ available });
          if (path === '/api/v1/payments/bale/token') {
            (window as any).baleOrderId = JSON.parse(String(options?.body)).orderId;
            return Response.json({ error: 'پرداخت آزمایشی بله در دسترس نیست' }, { status: 503 });
          }
          if (path === '/api/v1/returns') return Response.json([]);
          return fetchFixture(input, options);
        };
        (window as any).batch8Fixture.addCartProduct(2, 1);
        (window as any).batch8Fixture.openCheckout(15000);
      }, loseResponse, baleAvailable);
      await waitText(page, baleAvailable ? 'صورتحساب را در بله پرداخت کنید' : 'درگاه پرداخت آنلاین فعلاً در دسترس نیست');
      const submit = 'button[form="checkout-details"]';
      await page.locator(`${submit}:not(:disabled)`).click();
      if (loseResponse) {
        await clickText(page, 'بازیابی سفارش قبلی');
      } else {
        await waitText(page, 'سفارش شما ثبت شد');
        if (baleAvailable) {
          await waitText(page, 'صورتحساب را در بله پرداخت کنید');
          await clickText(page, 'پرداخت با بله');
          await waitText(page, 'پرداخت آزمایشی بله در دسترس نیست');
          assert.equal(await page.evaluate(() => (window as any).baleOrderId), 'unpaid-mobile');
        } else {
          await waitText(page, 'درگاه پرداخت آنلاین فعلاً در دسترس نیست');
        }
        const receipt = await page.$eval('[aria-labelledby="cart-drawer-title"]', node => node.textContent);
        assert.match(receipt ?? '', /در انتظار پرداخت/);
        await clickText(page, 'مشاهدهٔ سفارش‌های من');
      }
      await page.waitForFunction(() => {
        const orderNumbers = [...document.querySelectorAll('article h2 bdi')].map(node => node.textContent);
        return orderNumbers.includes('MOBILE-UNPAID') && orderNumbers.includes('MOBILE-PAID');
      });
      const badges = await page.$$eval('article', articles => Object.fromEntries(articles.map(article => [
        article.querySelector('h2 bdi')?.textContent,
        article.querySelector('h2')?.parentElement?.nextElementSibling?.textContent,
      ])));
      assert.equal(badges['MOBILE-UNPAID'], 'در انتظار پرداخت');
      assert.equal(badges['MOBILE-PAID'], 'پردازش انبار');
      if (baleAvailable) {
        await page.waitForFunction(() => [...document.querySelectorAll('article button')]
          .filter(button => button.textContent === 'پرداخت با بله').length === 1);
      }
      await clickText(page, 'در انتظار پرداخت');
      await page.waitForFunction(() => {
        const numbers = document.querySelectorAll('article h2 bdi');
        return numbers.length === 1 && numbers[0].textContent === 'MOBILE-UNPAID';
      });
      assert.deepEqual(await page.evaluate(() => (window as any).checkoutPaymentFixture), { submissions: 1, recoveries: Number(loseResponse) });
      assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.cartLines()), [['batch8-product-2', 1]]);
      if (loseResponse) {
        const tracker = '.central-track-mobile';
        const timeline = 'dialog.tracking-dialog .tracking-timeline-heading strong';
        await clickText(page, 'پیگیری سفارش', tracker);
        await page.waitForSelector('dialog.tracking-dialog[open]', { timeout: 5000 });
        await page.waitForSelector(timeline, { timeout: 5000 });
        assert.equal(await page.$eval(timeline, node => node.textContent), 'در انتظار پرداخت');
        await page.keyboard.press('Escape');
        await page.waitForSelector('dialog.tracking-dialog', { hidden: true });
        await page.evaluate(() => (window as any).confirmFixturePayment());
        await clickText(page, 'پیگیری سفارش', tracker);
        await page.waitForFunction(selector => document.querySelector(selector)?.textContent === 'در حال آماده‌سازی',
          { timeout: 5000 }, timeline);
      }
    });
  });
}

test('mobile customers can cancel an order after a definitive payment failure', async () => {
  await visit('/?access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
    await page.waitForFunction(() => {
      const state = (window as any).batch8Fixture?.state?.();
      return state?.isSessionReady && !!state.userId;
    });
    await page.evaluate(refund => {
      const originalFetch = window.fetch.bind(window);
      const order = {
        id: 'failed-mobile', orderNumber: 'MOBILE-FAILED', storeId: 'fixture-central', storeName: 'فروشگاه مرکزی',
        totalAmount: 100000, payableAmount: 100000, shippingCost: 0, discountAmount: 0,
        status: 'payment_failed', paymentStatus: 'failed', createdAt: '2026-12-10', trackingCode: '',
        items: [{ id: 'failed-line', productId: 'batch8-product-0', productTitle: 'کالای آزمایشی', quantity: 1, finalUnitPrice: 100000 }],
      };
      window.fetch = (input, options) => {
        const path = new URL(String(input), location.origin).pathname;
        if (path === '/api/v1/orders') return Promise.resolve(Response.json([order]));
        if (path === '/api/v1/orders/failed-mobile/cancel' && options?.method === 'POST') {
          order.status = 'cancelled';
          return Promise.resolve(Response.json({ success: true, orderId: order.id, status: order.status, refund }));
        }
        return originalFetch(input, options);
      };
      (window as any).batch8Fixture.openWorkspace('customer_orders');
    }, noRefund);
    await waitText(page, 'MOBILE-FAILED');
    assert.ok(await page.$$eval('article button', buttons => buttons.some(button => button.textContent?.trim() === 'لغو سفارش')));
    await clickText(page, 'لغو سفارش', 'article button');
    await clickText(page, 'تأیید لغو سفارش', 'article button');
    await page.waitForFunction(() => document.querySelector('article')?.textContent?.includes('لغوشده'));
  });
});

for (const failure of ['disconnect', 'missing-order', 'missing-refund', 'not-committed', 'fulfillment-conflict'] as const) test(`mobile cancellation checks the recorded outcome after ${failure}`, async () => {
  await visit('/?access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
    await page.waitForFunction(() => {
      const state = (window as any).batch8Fixture?.state?.();
      return state?.isSessionReady && !!state.userId;
    });
    await page.evaluate(mode => {
      const originalFetch = window.fetch.bind(window);
      const refund = {
        status: 'pending', currency: 'TOMAN', amountToman: 100000, pendingToman: 100000,
        succeededToman: 0, failedToman: 0, unknownToman: 0, destination: 'original_payment', needsReview: false,
      };
      const order: any = {
        id: 'lost-cancel', orderNumber: 'MOBILE-LOST-CANCEL', storeId: 'fixture-central',
        status: 'processing', paymentStatus: 'paid', totalAmount: 100000, payableAmount: 100000,
        shippingCost: 0, createdAt: '2026-12-10', trackingCode: '', items: [],
      };
      const state = { submissions: 0, reads: [] as string[][] };
      (window as any).cancelRecoveryFixture = state;
      window.fetch = async (input, options) => {
        const url = new URL(String(input), location.origin);
        if (url.pathname === '/api/v1/orders/lost-cancel/cancel' && options?.method === 'POST') {
          state.submissions++;
          if (mode === 'fulfillment-conflict') return Response.json({ error: 'Order cannot be cancelled' }, { status: 409 });
          if (mode === 'not-committed' && state.submissions === 1) throw new TypeError('cancel request disconnected before commit');
          order.status = 'cancelled';
          order.refund = refund;
          if (mode === 'missing-refund') return Response.json({ success: true, status: 'cancelled', orderId: order.id });
          if (mode === 'missing-order') return Response.json({ success: true, status: 'cancelled' });
          throw new TypeError('cancel response disconnected');
        }
        if (url.pathname === '/api/v1/orders') {
          if (url.searchParams.has('orderId')) {
            state.reads.push([url.searchParams.get('storeId') ?? '', url.searchParams.get('orderId') ?? '']);
            if ((mode === 'missing-order' || mode === 'missing-refund') && state.reads.length === 1) return Response.json({}, { status: 503 });
          }
          return Response.json({ orders: [order], hasMore: false });
        }
        return originalFetch(input, options);
      };
      (window as any).batch8Fixture.openWorkspace('customer_orders');
    }, failure);
    await waitText(page, 'MOBILE-LOST-CANCEL');
    await clickText(page, 'لغو سفارش', 'article button');
    await page.$$eval('article button', buttons => {
      const confirm = buttons.find(button => button.textContent?.trim() === 'تأیید لغو سفارش') as HTMLButtonElement | undefined;
      if (!confirm) throw new Error('Cancel confirmation is missing');
      confirm.click();
      confirm.click();
    });
    if (failure === 'fulfillment-conflict') {
      await waitText(page, 'این سفارش در وضعیت فعلی قابل لغو نیست.');
      assert.equal(await page.$('[data-refund-status]'), null);
      assert.deepEqual(await page.evaluate(() => (window as any).cancelRecoveryFixture), { submissions: 1, reads: [] });
      return;
    }
    if (failure !== 'disconnect') {
      await waitText(page, failure === 'missing-refund'
        ? 'سفارش لغو شده است. وضعیت بازپرداخت هنوز دریافت نشده است.'
        : 'نتیجهٔ لغو سفارش هنوز مشخص نیست.');
      assert.equal(await page.$('[data-refund-status]'), null);
      await clickText(page, 'بررسی وضعیت سفارش', 'article button');
    }
    if (failure === 'not-committed') {
      await waitText(page, 'سفارش هنوز لغو نشده است.');
      assert.equal(await page.evaluate(() => (window as any).cancelRecoveryFixture.submissions), 1);
      await clickText(page, 'تأیید لغو سفارش', 'article button');
    }
    await page.waitForSelector('[data-refund-status="pending"]', { timeout: 5000 });
    const card = await page.$eval('article', item => item.textContent ?? '');
    assert.match(card, /لغوشده/);
    assert.match(card, /بازپرداخت در انتظار انجام/);
    assert.doesNotMatch(card, /بازپرداخت انجام شد/);
    const scopedRead = ['fixture-central', 'lost-cancel'];
    const expectedReads = failure === 'disconnect' ? 1 : failure === 'not-committed' ? 3 : 2;
    assert.deepEqual(await page.evaluate(() => (window as any).cancelRecoveryFixture), {
      submissions: failure === 'not-committed' ? 2 : 1,
      reads: Array.from({ length: expectedReads }, () => scopedRead),
    });
  });
});

test('mobile customers can retry a failed order list without seeing a false empty state', async () => {
  await visit('/?access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
    await page.waitForFunction(() => {
      const state = (window as any).batch8Fixture?.state?.();
      return state?.isSessionReady && !!state.userId;
    });
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      let requests = 0;
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.origin).pathname;
        if (path !== '/api/v1/orders') return originalFetch(input, options);
        if (++requests === 1) return Response.json({ error: 'Service unavailable' }, { status: 503 });
        return Response.json({ orders: [{
          id: 'list-recovery', orderNumber: 'MOBILE-LIST-RECOVERY', storeId: 'fixture-central',
          totalAmount: 100000, payableAmount: 100000, shippingCost: 0, discountAmount: 0,
          status: 'pending', paymentStatus: 'pending', createdAt: '2026-12-10', trackingCode: '', items: [],
        }], nextCursor: '', hasMore: false, limit: 50 });
      };
      (window as any).batch8Fixture.openWorkspace('customer_orders');
    });
    await waitText(page, 'دریافت سفارش‌ها انجام نشد.');
    assert.doesNotMatch(await page.$eval('main', main => main.textContent ?? ''), /هنوز سفارشی در این فروشگاه ندارید/);
    await clickText(page, 'تلاش دوباره', 'main button');
    await waitText(page, 'MOBILE-LIST-RECOVERY');
    assert.doesNotMatch(await page.$eval('main', main => main.textContent ?? ''), /دریافت سفارش‌ها انجام نشد/);
  });
});

test('mobile order history scopes filters before paging and keeps older orders after a retry and cancellation', async () => {
  await visit('/?access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
    await page.waitForFunction(() => {
      const state = (window as any).batch8Fixture?.state?.();
      return state?.isSessionReady && !!state.userId;
    });
    await page.evaluate(refund => {
      const originalFetch = window.fetch.bind(window);
      const requests: string[][] = [];
      (window as any).orderHistoryRequests = requests;
      const base = {
        storeId: 'fixture-central', totalAmount: 100000,
        payableAmount: 100000, shippingCost: 0, discountAmount: 0,
        paymentStatus: 'pending', createdAt: '2026-12-10', trackingCode: '', items: [],
      };
      const newest = { ...base, id: 'newer-unpaid', orderNumber: 'NEWER-UNPAID', status: 'pending' };
      const older = { ...base, id: 'older-failed', orderNumber: 'OLDER-FAILED', status: 'payment_failed', paymentStatus: 'failed' };
      const delivery = { ...base, id: 'older-arrived', orderNumber: 'OLDER-ARRIVED', status: 'delivered_unconfirmed', paymentStatus: 'paid' };
      const storefrontOrder = { ...base, id: 'storefront-shipped', orderNumber: 'STOREFRONT-SHIPPED', storeId: 'fixture-store', status: 'shipped', paymentStatus: 'paid' };
      let failedPage = false;
      window.fetch = async (input, options) => {
        const url = new URL(String(input), location.origin);
        if (url.pathname === '/api/v1/orders' && options?.method !== 'POST') {
          const query = ['storeId', 'stage', 'cursor'].map(key => url.searchParams.get(key) ?? '');
          requests.push(query);
          const [storeId, stage, cursor] = query;
          if (storeId === 'fixture-store') return Response.json({ orders: [storefrontOrder], hasMore: false });
          if (storeId !== 'fixture-central') return Response.json({ orders: [], hasMore: false });
          if (url.searchParams.get('orderId') === delivery.id) return Response.json({ orders: [delivery], hasMore: false });
          if (stage === 'payment_failed') return Response.json({ orders: [older], hasMore: false });
          if (stage === 'shipped') return new Promise(resolve => {
            (window as any).finishCentralHistory = () => resolve(Response.json({ orders: [{ ...newest, orderNumber: 'LATE-CENTRAL', status: 'shipped' }], hasMore: false }));
          });
          if (cursor === 'older+cursor') {
            if (!failedPage) { failedPage = true; return Response.json({}, { status: 503 }); }
            return Response.json({ orders: [older, delivery], hasMore: false });
          }
          return Response.json({ orders: [newest], nextCursor: 'older+cursor', hasMore: true });
        }
        if (url.pathname === '/api/v1/orders/older-failed/cancel' && options?.method === 'POST') {
          older.status = 'cancelled';
          return Response.json({ success: true, orderId: older.id, status: older.status, refund });
        }
        if (url.pathname === '/api/v1/orders/confirm-delivery/OLDER-ARRIVED' && options?.method === 'POST') {
          delivery.status = 'delivered_confirmed';
          return Response.json({ success: true, status: delivery.status });
        }
        return originalFetch(input, options);
      };
      (window as any).batch8Fixture.openWorkspace('customer_orders');
    }, noRefund);

    const requestList = () => page.evaluate(() => (window as any).orderHistoryRequests);
    await page.waitForFunction(() => (window as any).orderHistoryRequests.length > 0);
    assert.deepEqual((await requestList())[0], ['fixture-central', '', '']);
    await waitText(page, 'NEWER-UNPAID');
    await clickText(page, 'پرداخت ناموفق', '[aria-label="فیلتر وضعیت سفارش"] button');
    await waitText(page, 'OLDER-FAILED');
    assert.deepEqual((await requestList())[1], ['fixture-central', 'payment_failed', '']);
    assert.doesNotMatch(await page.$eval('main', main => main.textContent ?? ''), /NEWER-UNPAID/);
    await clickText(page, 'همه', '[aria-label="فیلتر وضعیت سفارش"] button');
    await waitText(page, 'NEWER-UNPAID');
    await clickText(page, 'نمایش سفارش‌های قدیمی‌تر');
    await waitText(page, 'دریافت سفارش‌ها انجام نشد.');
    assert.match(await page.$eval('main', main => main.textContent ?? ''), /NEWER-UNPAID/);
    await clickText(page, 'تلاش دوباره', 'main button');
    await waitText(page, 'OLDER-FAILED');
    assert.deepEqual((await requestList()).slice(-2), [['fixture-central', '', 'older+cursor'], ['fixture-central', '', 'older+cursor']]);
    await page.evaluate(() => {
      const article = [...document.querySelectorAll('article')].find(card => card.textContent?.includes('OLDER-FAILED'));
      const cancel = [...(article?.querySelectorAll('button') ?? [])].find(button => button.textContent?.trim() === 'لغو سفارش');
      cancel?.click();
    });
    await clickText(page, 'تأیید لغو سفارش', 'article button');
    await page.waitForFunction(() => [...document.querySelectorAll('article')].some(card => /OLDER-FAILED.*لغوشده/s.test(card.textContent ?? '')));
    await page.evaluate(() => {
      const article = [...document.querySelectorAll('article')].find(card => card.textContent?.includes('OLDER-ARRIVED'));
      const track = [...(article?.querySelectorAll('button') ?? [])].find(button => button.textContent?.trim() === 'رهگیری');
      track?.click();
    });
    await clickText(page, 'دریافت کردم', 'dialog.tracking-dialog[open] button');
    await waitText(page, 'دریافت مرسوله ثبت شد.');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.tracking-dialog[open]', { hidden: true });
    await page.waitForFunction(() => [...document.querySelectorAll('article')].some(card => /OLDER-ARRIVED.*دریافت کالا را تأیید کردید/s.test(card.textContent ?? '')));
    assert.match(await page.$eval('main', main => main.textContent ?? ''), /NEWER-UNPAID/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await clickText(page, 'ارسال‌شده', '[aria-label="فیلتر وضعیت سفارش"] button');
    await page.waitForFunction(() => typeof (window as any).finishCentralHistory === 'function');
    await page.evaluate(() => (window as any).batch8Fixture.openWorkspace('customer_orders', 'batch-eight-store'));
    await waitText(page, 'STOREFRONT-SHIPPED');
    await page.evaluate(async () => {
      (window as any).finishCentralHistory();
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    const storefrontHistory = await page.$eval('body', body => body.textContent ?? '');
    assert.match(storefrontHistory, /STOREFRONT-SHIPPED/);
    assert.doesNotMatch(storefrontHistory, /LATE-CENTRAL|NEWER-UNPAID/);
  });
});

for (const loseResponse of [false, true]) test(`cart checkout preserves concurrent additions across tabs after ${loseResponse ? 'recovery' : 'registration'}`, async () => {
  await visit('/?access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
    await page.waitForFunction(() => {
      const state = (window as any).batch8Fixture?.state?.();
      return state?.productCount === 24 && state.isSessionReady && !!state.userId;
    });
    await page.evaluate(dropResponse => {
      const fetchFixture = window.fetch.bind(window);
      const state = { submissions: 0, release: null as (() => void) | null, receipt: null as unknown };
      (window as any).cartCheckoutFixture = state;
      window.fetch = async (input, options) => {
        const path = new URL(String(input), window.location.href).pathname;
        if (path === '/api/v1/orders' && options?.method === 'POST') {
          state.submissions++;
          const { items, idempotencyKey } = JSON.parse(String(options.body));
          const order = {
            id: 'late-cart-order', orderNumber: 'LATE-CART', storeId: 'fixture-central', storeName: 'فروشگاه مرکزی',
            totalAmount: 100000, payableAmount: 100000, discountAmount: 0, status: 'processing', paymentStatus: 'pending',
            items: items.map((item: any, i: number) => ({ ...item, id: `ordered-line-${i}`, finalUnitPrice: 100000 })),
          };
          return new Promise<Response>((resolve, reject) => {
            state.release = () => {
              state.receipt = { attemptId: idempotencyKey, state: 'completed', order };
              if (dropResponse) reject(new TypeError('checkout connection interrupted'));
              else resolve(Response.json(order, { status: 201 }));
            };
          });
        }
        if (path === '/api/v1/payments/shaparak/token') return Response.json({ error: 'Test payment unavailable' }, { status: 503 });
        return fetchFixture(input, options);
      };
      (window as any).batch8Fixture.addCartProduct(0, 1);
    }, loseResponse);
    await page.waitForFunction(() => (window as any).batch8Fixture.cartLines().length === 1);
    await page.evaluate(() => {
      (window as any).placingCartOrder = (window as any).batch8Fixture.placeCartOrder().then(() => true, () => false);
    });
    await page.waitForFunction(() => (window as any).cartCheckoutFixture.submissions === 1);
    const otherTab = await page.openFixture('/?access-fixture-role=customer&access-fixture-caps=customer', 390);
    await otherTab.waitForFunction(() => (window as any).batch8Fixture?.state().productCount === 24 &&
      (window as any).batch8Fixture.cartLines().length === 1);
    assert.equal(await otherTab.evaluate(() => Boolean(navigator.locks)), true);
    await otherTab.evaluate(() => {
      (window as any).batch8Fixture.addCartProduct(0, 2);
      (window as any).batch8Fixture.addCartProduct(1, 1);
    });
    await page.waitForFunction(() => (window as any).batch8Fixture.cartLines().length === 2, { polling: 50, timeout: 5000 });
    await otherTab.evaluate(() => (window as any).batch8Fixture.openWorkspace('seller_storefront', 'batch-eight-store'));
    await otherTab.waitForFunction(() => (window as any).batch8Fixture.state().storeSlug === 'batch-eight-store');
    await otherTab.evaluate(() => (window as any).batch8Fixture.addCartProduct(2, 1));
    await otherTab.waitForFunction(() => (window as any).batch8Fixture.cartLines().length === 1);
    const sellerCart = await otherTab.evaluate(() => (window as any).batch8Fixture.cartLines());
    const received = await page.evaluate(async () => {
      (window as any).cartCheckoutFixture.release();
      return await (window as any).placingCartOrder;
    });
    assert.equal(received, !loseResponse);
    const receipt = await page.evaluate(() => (window as any).cartCheckoutFixture.receipt);
    const recoveryTab = await page.openFixture('/?access-fixture-role=customer&access-fixture-caps=customer', 390);
    await recoveryTab.waitForFunction(() => {
      const state = (window as any).batch8Fixture?.state?.();
      return state?.isSessionReady && !!state.userId && state.storeSlug === 'central';
    });
    await recoveryTab.evaluate(result => {
      const fetchFixture = window.fetch.bind(window);
      window.fetch = async (input, options) => {
        const path = new URL(String(input), window.location.href).pathname;
        if (path === `/api/v1/checkout-attempts/${result.attemptId}`) return Response.json(result);
        return fetchFixture(input, options);
      };
    }, receipt);
    const recovered = await recoveryTab.evaluate(async () => (await (window as any).batch8Fixture.recoverCartOrder(false))?.id);
    assert.equal(recovered, 'late-cart-order');
    assert.deepEqual(await recoveryTab.evaluate(() => (window as any).batch8Fixture.cartLines()),
      [['batch8-product-0', loseResponse ? 3 : 2], ['batch8-product-1', 1]]);
    await recoveryTab.evaluate(async () => {
      await (window as any).batch8Fixture.recoverCartOrder(true);
      await (window as any).batch8Fixture.recoverCartOrder(true);
    });
    assert.deepEqual(await otherTab.evaluate(() => (window as any).batch8Fixture.cartLines()), sellerCart);
    await page.waitForFunction(() => (window as any).batch8Fixture.cartLines()[0]?.[1] === 2, { polling: 50, timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.cartLines()), [['batch8-product-0', 2], ['batch8-product-1', 1]]);
    await otherTab.evaluate(() => (window as any).batch8Fixture.openWorkspace('customer'));
    await otherTab.waitForFunction(() => (window as any).batch8Fixture.state().storeSlug === 'central', { polling: 50, timeout: 5000 });
    assert.deepEqual(await otherTab.evaluate(() => (window as any).batch8Fixture.cartLines()), [['batch8-product-0', 2], ['batch8-product-1', 1]]);
  });
});

test('the central checkout keeps its own palette and fits the actions after a storefront visit', async () => {
  await visit('/store/batch-eight-store', 320, async page => {
    const drawer = '[role="dialog"][aria-labelledby="cart-drawer-title"]';
    await page.waitForFunction(() => (window as any).batch8Fixture?.state?.().storeSlug === 'batch-eight-store');
    await page.evaluate(() => (window as any).batch8Fixture.openWorkspace('customer'));
    await page.waitForFunction(() => {
      const state = (window as any).batch8Fixture?.state?.();
      return state?.view === 'customer' && state.storeSlug === 'central' && state.productCount === 24;
    });
    await page.evaluate(() => (window as any).batch8Fixture.openCheckout(15000));
    await page.waitForSelector(drawer + ' [form="checkout-details"]');
    assert.equal(await page.$eval(drawer, node => node.getAttribute('data-checkout-scope')), 'central');
    const footer = await page.$eval(drawer + ' > footer', node => ({
      width: node.clientWidth,
      contentWidth: node.scrollWidth,
      buttons: [...node.querySelectorAll('button')].map(button => button.getBoundingClientRect().height),
    }));
    assert.equal(footer.width, footer.contentWidth);
    assert.ok(footer.buttons.every(height => height >= 44));
  });
});
