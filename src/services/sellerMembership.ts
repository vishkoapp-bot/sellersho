import { apiRequest } from './apiClient';
import type { Store, SubscriptionPlan } from '../types';

export type PlanKey = 'base' | 'bronze' | 'silver' | 'gold' | 'platinum';
export type SellerPlan = SubscriptionPlan & {
  id: PlanKey;
  updatedAt: string;
  sortOrder: number;
  isActive: boolean;
  billingPeriod: 'free' | 'month' | 'year';
  nicheLimit: number;
};
export type SellerProfile = {
  planId: NonNullable<Store['activePlanId']>;
  planName: string;
  expiresAt: string | null;
  expired: boolean;
  trialUsed: boolean;
  trialActive: boolean;
  revision: number;
  nicheIds: string[];
  storeCount: number;
  productCount: number;
  domainCount: number;
  productLimit: number;
  nicheLimit: number;
  maxStores: number;
  allowedCustomDomains: number;
  rank: number;
  legacy: boolean;
};
export type PlanQuote = { revision: number; listedPrice: number; amount: number };
export type SellerAccount = { profile: SellerProfile; edgeHost: string };

export const planKeys: PlanKey[] = ['base', 'bronze', 'silver', 'gold', 'platinum'];
const quantity = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;
const validLimits = (p: SellerPlan | SellerProfile) => [p.productLimit, p.nicheLimit, p.allowedCustomDomains, p.maxStores].every(quantity) && p.maxStores > 0;
const validDate = (s: unknown) => typeof s === 'string' && Number.isFinite(Date.parse(s));

export async function getSellerAccount(signal: AbortSignal) {
  const account = await apiRequest<SellerAccount>('/seller/profile', { auth: true, signal, cache: 'no-store' });
  const p = account?.profile;
  if (!p?.planName || !p.planId || !validLimits(p) || !Array.isArray(p.nicheIds)
    || !p.nicheIds.every(id => typeof id === 'string')
    || ![p.expired, p.trialUsed, p.trialActive, p.legacy].every(v => typeof v === 'boolean')
    || ![p.revision, p.rank, p.productCount, p.storeCount, p.domainCount].every(quantity)
    || !(p.expiresAt === null || validDate(p.expiresAt))) throw new Error('اطلاعات اشتراک کامل نیست.');
  return account;
}

export async function getSellerPlans(signal: AbortSignal, admin = false) {
  const rows = await apiRequest<SellerPlan[]>(admin ? '/admin/subscription-plans' : '/subscription-plans', { auth: admin, signal, cache: 'no-store' });
  if (!Array.isArray(rows) || !rows.length || new Set(rows.map(p => p?.id)).size !== rows.length || rows.some(p =>
    !p?.name || !planKeys.includes(p.id) || !validLimits(p) || !quantity(p.price) || !quantity(p.sortOrder)
    || !validDate(p.updatedAt) || (!admin && !p.isActive) || !p.durationLabel
    || (p.id === 'base' ? p.price !== 0 || p.billingPeriod !== 'free'
      : !p.price || p.billingPeriod !== (p.id === 'platinum' ? 'year' : 'month')))) {
    throw new Error('اطلاعات طرح‌ها کامل نیست. دوباره تلاش کنید.');
  }
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}

export const priceFor = (profile: SellerProfile, plan: SellerPlan): PlanQuote => ({
  listedPrice: plan.price, revision: profile.revision,
  amount: profile.planId === 'base' && !profile.trialUsed ? 0 : plan.price,
});

export async function updateSellerPlan({ id, price, productLimit, nicheLimit, allowedCustomDomains, maxStores, updatedAt }: SellerPlan) {
  const response = await apiRequest<{ success: boolean }>('/admin/subscription-plans', {
    auth: true, method: 'PUT',
    body: JSON.stringify({ id, price, productLimit, nicheLimit, allowedCustomDomains, maxStores, updatedAt }),
  });
  if (!response?.success) throw new Error('ذخیرهٔ تغییرات تأیید نشد. طرح را دوباره بررسی کنید.');
}
