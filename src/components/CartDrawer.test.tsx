import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../scripts/fixtures/catalog/batch8-browser';
import { formatPrice } from '../utils/formatters';

const visit = batch8Browser({ secureOrigin: true });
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

for (const loseResponse of [false, true]) {
  test(`mobile checkout keeps unpaid orders out of fulfillment after ${loseResponse ? 'recovery' : 'registration'}`, async () => {
    await visit('/?access-fixture-role=customer&access-fixture-caps=customer', 390, async page => {
      await page.waitForFunction(() => {
        const state = (window as any).batch8Fixture?.state?.();
        return state?.productCount === 24 && state.isSessionReady && !!state.userId;
      });
      await page.evaluate(dropResponse => {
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
          const path = new URL(String(input), window.location.href).pathname;
          if (path === '/api/v1/orders') {
            if (options?.method !== 'POST') return Response.json(attemptId ? [order, paid] : [paid]);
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
          if (path === '/api/v1/returns') return Response.json([]);
          return fetchFixture(input, options);
        };
        (window as any).batch8Fixture.addCartProduct(2, 1);
        (window as any).batch8Fixture.openCheckout(15000);
      }, loseResponse);
      const submit = 'button[form="checkout-details"]';
      await page.locator(`${submit}:not(:disabled)`).click();
      if (loseResponse) {
        await clickText(page, 'بازیابی سفارش قبلی');
      } else {
        await waitText(page, 'سفارش شما ثبت شد');
        const receipt = await page.$eval('[aria-labelledby="cart-drawer-title"]', node => node.textContent);
        assert.match(receipt ?? '', /در انتظار پرداخت/);
        assert.match(receipt ?? '', /درگاه پرداخت آنلاین فعلاً در دسترس نیست/);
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
      await clickText(page, 'در انتظار پرداخت');
      assert.deepEqual(await page.$$eval('article h2 bdi', orders => orders.map(order => order.textContent)), ['MOBILE-UNPAID']);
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
    await page.evaluate(() => {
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
          return Promise.resolve(Response.json({ success: true, orderId: order.id, status: order.status, refund: { status: 'none' } }));
        }
        return originalFetch(input, options);
      };
      (window as any).batch8Fixture.openWorkspace('customer_orders');
    });
    await waitText(page, 'MOBILE-FAILED');
    assert.ok(await page.$$eval('article button', buttons => buttons.some(button => button.textContent?.trim() === 'لغو سفارش')));
    await clickText(page, 'لغو سفارش', 'article button');
    await clickText(page, 'تأیید لغو سفارش', 'article button');
    await page.waitForFunction(() => document.querySelector('article')?.textContent?.includes('لغوشده'));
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
