import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as subscriptionTab from './SellerSubscriptionTab';
import type { PlatformSettings, SubscriptionPlan } from '../../types';
import { sellerMoneyBrowserFixture } from './sellerMoneyBrowserFixture';

const withSubscription = sellerMoneyBrowserFixture('subscription', false, { paidSellerPlans: true });
const withFreeSubscription = sellerMoneyBrowserFixture('subscription');
const { resolveSubscriptionPlans, resolvePlanFeatures, resolveTrialQuota } = subscriptionTab;

const plan = (overrides: Partial<SubscriptionPlan> = {}): SubscriptionPlan => ({
  id: 'trial',
  name: 'آزمایشی',
  durationDays: 30,
  durationLabel: 'یک ماه',
  price: 0,
  productLimit: 25,
  allowedCustomDomains: 0,
  maxStores: 1,
  features: ['۱۰۰ قلم کالا'],
  ...overrides,
});

const settingsWith = (plans: unknown): PlatformSettings =>
  ({ subscriptionPlans: plans }) as unknown as PlatformSettings;

test('resolveSubscriptionPlans passes a real plans array through unchanged', () => {
  const plans = [plan(), plan({ id: 'vip', name: 'طلایی' })];
  assert.deepEqual(resolveSubscriptionPlans(settingsWith(plans)), plans);
});

test('resolveSubscriptionPlans returns [] for undefined/null settings, a missing field, or a non-array — never a throw', () => {
  assert.deepEqual(resolveSubscriptionPlans(undefined), []);
  assert.deepEqual(resolveSubscriptionPlans(null), []);
  assert.deepEqual(resolveSubscriptionPlans({} as unknown as PlatformSettings), []);
  assert.deepEqual(resolveSubscriptionPlans(settingsWith(undefined)), []);
  assert.deepEqual(resolveSubscriptionPlans(settingsWith(null)), []);
  assert.deepEqual(resolveSubscriptionPlans(settingsWith('error-page')), []);
  assert.deepEqual(resolveSubscriptionPlans(settingsWith({})), []);
});

test('resolvePlanFeatures passes a plan features array through; missing, null, or non-array features become []', () => {
  assert.deepEqual(resolvePlanFeatures(plan()), ['۱۰۰ قلم کالا']);
  assert.deepEqual(resolvePlanFeatures(undefined), []);
  assert.deepEqual(resolvePlanFeatures(null), []);
  assert.deepEqual(resolvePlanFeatures({ ...plan(), features: undefined } as unknown as SubscriptionPlan), []);
  assert.deepEqual(resolvePlanFeatures({ ...plan(), features: null as unknown as string[] }), []);
  assert.deepEqual(resolvePlanFeatures({ ...plan(), features: 'x' as unknown as string[] }), []);
});

test('resolveTrialQuota preserves known quotas and falls back to the free plan', () => {
  const withTrial = (trial: unknown) => ({ subscriptionPlanLimits: { trial } }) as unknown as PlatformSettings;
  assert.equal(resolveTrialQuota(withTrial(40)), 40);
  for (const value of [undefined, null, withTrial('x'), withTrial(NaN)]) assert.equal(resolveTrialQuota(value), 100);
});

const confirm = '[data-confirm-plan]';
const plans = 'button[data-plan]';
const bronze = '[data-plan="bronze"]';

test('only the free plan is displayed and existing paid account capacity remains accurate', async () => {
  await withFreeSubscription('', async page => {
    await page.waitForFunction(() => document.body.textContent?.includes('طرح پایهٔ رایگان'));
    assert.equal(await page.$('#seller-subscription-plans'), null);
    assert.equal(await page.$(plans), null);
    // Full-but-normal capacity (1 of 1 store) must not render as a red
    // warning bar.
    const limitBars = await page.evaluate(() => Array.from(document.querySelectorAll('dl div[style]')).map(el => el.className));
    assert.ok(limitBars.length > 0);
    assert.ok(limitBars.every(className => !className.includes('bg-rose-600')), limitBars.join(','));
  });
  await withFreeSubscription('&expiredGold', async page => {
    await page.waitForFunction(() => document.body.textContent?.includes('اعتبار دسترسی حساب تمام شده است.'));
    const text = await page.$eval('#root', el => el.textContent ?? '');
    assert.match(text, /۲۰ از ۱٬۰۰۰/);
    assert.doesNotMatch(text, /طلایی|طرح پایهٔ رایگان|تمدید یا ارتقای اشتراک/);
    assert.equal(await page.$(plans), null);
  });
});

test('subscription shows the free month before submitting and prevents duplicate and competing purchases', () => withSubscription('', async page => {
  await page.waitForSelector(bronze);
  assert.equal((await page.$$(plans)).length, 4);
  await page.click(bronze);
  await page.waitForSelector(confirm);
  assert.match(await page.$eval('dialog', el => el.textContent ?? ''), /اکنون مبلغی از کیف پول کم نمی‌شود/);
  assert.equal(await page.evaluate(() => (window as any).sellerMoney.serviceRequests().length), 0);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog', {hidden:true});
  await page.click(bronze);
  await page.$eval(confirm, el => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length > 0);
  assert.ok(await page.$$eval(plans, buttons => buttons.every(button => (button as HTMLButtonElement).disabled)));
  const requests = await page.evaluate(() => (window as any).sellerMoney.serviceRequests());
  assert.equal(requests.length, 1);
  assert.equal(requests[0].service, 'bronze');
  assert.deepEqual(requests[0].quote, { revision: 0, listedPrice: 199000, amount: 0 });
}));

test('switching shops during a request does not apply the prior response to the new view', () => withSubscription('', async page => {
  await page.waitForSelector(bronze);
  await page.click(bronze);
  await page.click(confirm);
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 1);
  await page.evaluate(() => (window as any).sellerMoney.select('b'));
  await page.waitForFunction(() => document.body.textContent?.includes('Seller b'));
  await page.evaluate(async () => {
    (window as any).sellerMoney.completeService(0);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.match(await page.$eval('body', el => el.textContent ?? ''), /فعال: Seller b/);
  assert.doesNotMatch(await page.$eval('body', el => el.textContent ?? ''), /ماه رایگان طرح برنز فعال شد/);
  await page.evaluate(() => (window as any).sellerMoney.select('a'));
  await page.waitForFunction(() => document.body.textContent?.includes('اشتراک فعلی: برنز'), { timeout: 3000 });
}));

test('renewal and upgrades charge the displayed amount with the next revision, trial is once per account', () => withSubscription('', async page => {
  await page.waitForSelector(bronze);
  await page.click(bronze);
  await page.click(confirm);
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 1);
  await page.evaluate(() => (window as any).sellerMoney.completeService(0));
  await page.waitForFunction(() => document.body.textContent?.includes('اشتراک فعلی: برنز'), { timeout: 3000 });
  assert.doesNotMatch(await page.$eval('body', el => el.textContent ?? ''), /شروع رایگان/);
  await page.click('[data-plan="platinum"]');
  assert.match(await page.$eval('dialog', el => el.textContent ?? ''), /پرداخت یک‌جای سالانه/);
  await page.click(confirm);
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 2);
  assert.deepEqual(await page.evaluate(() => (window as any).sellerMoney.serviceRequests()[1].quote), { revision: 1, listedPrice: 14900000, amount: 14900000 });
  await page.evaluate(() => (window as any).sellerMoney.completeService(1));
  await page.waitForFunction(() => document.body.textContent?.includes('اشتراک فعلی: پلاتینیوم'));
  assert.equal((await page.$$(plans)).length, 1);
}));

test('renewal is available to an expired account and lower plans cannot be selected', () => withSubscription('&expiredGold', async page => {
  await page.waitForSelector('[data-plan="gold"]');
  assert.match(await page.$eval('body', el => el.textContent ?? ''), /اشتراک پایان‌یافته: طلایی/);
  assert.equal(await page.$(bronze), null);
  await page.click('[data-plan="gold"]');
  await page.click(confirm);
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 1);
  assert.equal(await page.evaluate(() => (window as any).sellerMoney.serviceRequests()[0].quote.amount), 975000);
  await page.evaluate(() => (window as any).sellerMoney.completeService(0));
  await page.waitForFunction(() => document.body.textContent?.includes('اشتراک فعلی: طلایی'), { timeout: 3000 });
}));

test('a lost subscription receipt can only be retried with the identical quote and idempotency key', () => withSubscription('&lostAck', async page => {
  await page.waitForSelector(bronze);
  await page.click(bronze);
  await page.click(confirm);
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 1);
  await page.evaluate(() => (window as any).sellerMoney.completeService(0));
  await page.waitForSelector('[role="alert"] button');
  assert.ok(await page.$$eval(plans, buttons => buttons.every(button => (button as HTMLButtonElement).disabled)));
  await page.click('[role="alert"] button');
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 2);
  const [a,b] = await page.evaluate(() => (window as any).sellerMoney.serviceRequests());
  assert.ok(a.key);
  assert.deepEqual(a,b);
  await page.evaluate(() => (window as any).sellerMoney.completeService(1));
  await page.waitForFunction(() => document.body.textContent?.includes('اشتراک فعلی: برنز'));
}));

test('a stale quote returns to the list without a second request or a local grant', () => withSubscription('&staleQuote', async page => {
  await page.waitForSelector(bronze);
  await page.click(bronze);
  await page.click(confirm);
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 1);
  await page.evaluate(() => (window as any).sellerMoney.completeService(0));
  await page.waitForSelector('[role="alert"]');
  assert.equal(await page.evaluate(() => (window as any).sellerMoney.serviceRequests().length), 1);
  assert.match(await page.$eval('body', el => el.textContent ?? ''), /اشتراک فعلی: پایه/);
}));

test('current store limits support the existing legacy grants and the new subscriptions', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'vip', planExpiresAt: '2026-11-29T12:00:00Z' }], now), 1);
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'vip' }], now), 10);
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'silver' }], now), 2);
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'gold' }], now), 3);
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'platinum' }], now), 10);
});
