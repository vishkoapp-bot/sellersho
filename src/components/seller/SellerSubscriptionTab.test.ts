import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as subscriptionTab from './SellerSubscriptionTab';
import type { PlatformSettings, SubscriptionPlan } from '../../types';
import { sellerMoneyBrowserFixture } from './sellerMoneyBrowserFixture';

const withSubscription = sellerMoneyBrowserFixture('subscription');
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

test('resolveTrialQuota returns the configured trial quota, and 25 (the INITIAL_PLATFORM_SETTINGS default) for missing/non-numeric limits', () => {
  const withTrial = (trial: unknown): PlatformSettings =>
    ({ subscriptionPlanLimits: { trial } }) as unknown as PlatformSettings;
  assert.equal(resolveTrialQuota(withTrial(40)), 40);
  assert.equal(resolveTrialQuota(withTrial(25)), 25);
  assert.equal(resolveTrialQuota(undefined), 25);
  assert.equal(resolveTrialQuota(null), 25);
  assert.equal(resolveTrialQuota({} as unknown as PlatformSettings), 25);
  assert.equal(resolveTrialQuota({ subscriptionPlanLimits: undefined } as unknown as PlatformSettings), 25);
  assert.equal(resolveTrialQuota({ subscriptionPlanLimits: {} } as unknown as PlatformSettings), 25);
  assert.equal(resolveTrialQuota(withTrial('x')), 25);
  assert.equal(resolveTrialQuota(withTrial(NaN)), 25);
});

test('subscription prevents duplicate and competing purchases while awaiting a response', () => withSubscription('', async page => {
  const firstPurchase = '#seller-subscription-plans + div button';
  await page.waitForSelector(firstPurchase);
  await page.evaluate(selector => {
    const [first, second] = Array.from(document.querySelectorAll<HTMLButtonElement>(selector));
    first.click();
    first.click();
    second.click();
  }, firstPurchase);
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length > 0);
  assert.deepEqual(await page.$$eval(firstPurchase, buttons => buttons.map(button => (button as HTMLButtonElement).disabled)), [true, true]);
  assert.deepEqual(await page.evaluate(() => (window as any).sellerMoney.serviceRequests().map((request: { service: string }) => request.service)), ['standard']);
}));

test('a delayed acknowledgement for the prior store does not reload the newly selected subscription', () => withSubscription('', async page => {
  await page.click('#seller-subscription-plans + div button');
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 1);
  await page.evaluate(() => (window as any).sellerMoney.select('b'));
  await page.waitForFunction(() => document.body.textContent?.includes('Seller b'));
  await page.evaluate(async () => {
    (window as any).sellerMoney.completeService(0);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.match(await page.$eval('body', el => el.textContent ?? ''), /فعال: Seller b/);
  assert.doesNotMatch(await page.$eval('body', el => el.textContent ?? ''), /اشتراک با موفقیت فعال شد/);
  await page.evaluate(() => (window as any).sellerMoney.select('a'));
  await page.waitForFunction(() => document.body.textContent?.includes('اشتراک فعلی: استاندارد'), { timeout: 3000 });
}));

test('subscription displays the acknowledged purchase without reloading the page', () => withSubscription('', async page => {
  await page.click('#seller-subscription-plans + div button');
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 1);
  await page.evaluate(() => (window as any).sellerMoney.completeService(0));
  await page.waitForFunction(() => document.body.textContent?.includes('اشتراک فعلی: استاندارد'), { timeout: 3000 });
  assert.equal(await page.evaluate(() => (window as any).sellerMoney.serviceRequests().length), 1);
}));

test('only currently entitled VIP stores increase the account store limit', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'vip', planExpiresAt: '2026-11-29T11:59:59Z' }], now), 1);
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'vip', planExpiresAt: '2026-11-29T12:00:00Z' }], now), 1);
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'vip', planExpiresAt: '2026-11-29T12:00:01Z' }], now), 10);
  assert.equal(subscriptionTab.sellerStoreLimit([{ activePlanId: 'vip' }], now), 10);
});

test('subscription offers renewal for an expired VIP without showing the active VIP store limit', () => withSubscription('&expiredVip', async page => {
  const initialText = await page.$eval('body', elem => elem.textContent ?? '');
  assert.match(initialText, /اشتراک پایان‌یافته: طلایی/);
  assert.match(initialText, /فروشگاه‌ها: ۱ از ۱/);
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'تمدید با کیف پول')?.click();
  });
  await page.waitForFunction(() => (window as any).sellerMoney.serviceRequests().length === 1, { timeout: 3000 });
  assert.equal(await page.evaluate(() => (window as any).sellerMoney.serviceRequests()[0].service), 'vip');
  await page.evaluate(() => (window as any).sellerMoney.completeService(0));
  await page.waitForFunction(() => document.body.textContent?.includes('اشتراک فعلی: طلایی'), { timeout: 3000 });
  assert.match(await page.$eval('body', elem => elem.textContent ?? ''), /فروشگاه‌ها: ۱ از ۱۰/);
}));
