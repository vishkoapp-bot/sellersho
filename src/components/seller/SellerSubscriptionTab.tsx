import React, { useEffect, useRef, useState } from 'react';
import { Crown, Check, Store, Plus } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/apiClient';
import { financeOutcomeUnknown } from '../../services/financeOperation';
import { storeApi } from '../../services/storeApi';
import type { PlatformSettings, Store as SellerStore, SubscriptionPlan } from '../../types';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';

export const resolveSubscriptionPlans = (settings: PlatformSettings | null | undefined): SubscriptionPlan[] => {
  const plans = (settings as { subscriptionPlans?: unknown } | null | undefined)?.subscriptionPlans;
  return Array.isArray(plans) ? (plans as SubscriptionPlan[]) : [];
};

export const resolvePlanFeatures = (plan: SubscriptionPlan | null | undefined): string[] => {
  const features = (plan as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) ? (features as string[]) : [];
};

export const resolveTrialQuota = (settings: PlatformSettings | null | undefined): number => {
  const trial = (settings as { subscriptionPlanLimits?: { trial?: unknown } } | null | undefined)?.subscriptionPlanLimits?.trial;
  return typeof trial === 'number' && Number.isFinite(trial) ? trial : 25;
};

type PaidPlanId = 'standard' | 'pro' | 'vip';

function isPaidPlan(planId: string): planId is PaidPlanId {
  return planId === 'standard' || planId === 'pro' || planId === 'vip';
}

function planIsCurrent(expiresAt: string | undefined, now: number) {
  return expiresAt == null || Date.parse(expiresAt) > now;
}

export function sellerStoreLimit(stores: readonly Pick<SellerStore, 'activePlanId' | 'planExpiresAt'>[], now = Date.now()): number {
  return stores.some(store => store.activePlanId === 'vip' && planIsCurrent(store.planExpiresAt, now)) ? 10 : 1;
}

export const SellerSubscriptionTab: React.FC<{ onManageStores: () => void }> = ({ onManageStores }) => {
  const { currentStore } = useStore();
  return <SellerSubscriptionContent key={`${currentStore.id}:${currentStore.slug}`} onManageStores={onManageStores} />;
};

const SellerSubscriptionContent: React.FC<{ onManageStores: () => void }> = ({ onManageStores }) => {
  const { currentStore, stores, patchStore, platformSettings, toPersianDigits, formatPrice } = useStore();
  const { success } = useToast();
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const [buying, setBuying] = useState<PaidPlanId | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<PaidPlanId | null>(null);
  const [purchaseError, setPurchaseError] = useState('');
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const activePlanId = currentStore.activePlanId || 'trial';
  const now = Date.now();
  const expired = !planIsCurrent(currentStore.planExpiresAt, now);
  const plans = resolveSubscriptionPlans(platformSettings);
  const activePlan = plans.find((plan) => plan.id === activePlanId);
  const ownedStores = stores.filter((store) => store.ownerType === 'dropshipper').map((store) => store.id === currentStore.id ? currentStore : store);
  const maxStores = sellerStoreLimit(ownedStores, now);
  const handlePurchase = async (planId: PaidPlanId) => {
    if (inFlight.current || (unconfirmed && unconfirmed !== planId)) return;
    const { slug, id } = currentStore;
    inFlight.current = true;
    setBuying(planId);
    setPurchaseError('');
    try {
      const result = await storeApi.purchaseService(slug, planId, id);
      patchStore(id, { activePlanId: planId, planExpiresAt: result.planExpiresAt });
      if (!mounted.current) return;
      setUnconfirmed(null);
      success('اشتراک با موفقیت فعال شد.');
    } catch (cause) {
      if (!mounted.current) return;
      const unknown = financeOutcomeUnknown(cause);
      setUnconfirmed(unknown ? planId : null);
      setPurchaseError(unknown ? 'نتیجهٔ خرید اشتراک هنوز مشخص نیست. برای پیگیری، خرید همین اشتراک را دوباره بفرست.' : (cause as ApiError).message);
    } finally {
      inFlight.current = false;
      if (mounted.current) setBuying(null);
    }
  };
  return (
    <div className="space-y-4 pb-6">
      <SupplierSectionHeading title="اشتراک فروشگاه" description="اشتراک فعلی را ببین و امکانات اشتراک‌های دیگر را مقایسه کن." icon={<Crown />} />
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-[#e6e2f0] bg-white p-4 shadow-sm sm:p-5">
        <div>
          <h3 className="text-base font-extrabold text-[#261b41]">{expired ? 'اشتراک پایان‌یافته' : 'اشتراک فعلی'}: {activePlan?.name || activePlanId}</h3>
          <p className="mt-1 break-words text-sm leading-6 text-slate-600">فروشگاه فعال: {currentStore.name}</p>
        </div>
        <div className="shrink-0">
          <p className="flex items-center gap-2 text-sm font-bold text-slate-800"><Store aria-hidden="true" className="size-4 text-brand-deep" strokeWidth={1.5} /> فروشگاه‌ها: {toPersianDigits(ownedStores.length)} از {toPersianDigits(maxStores)}</p>
          <button type="button" onClick={onManageStores} className="mt-1 flex min-h-11 items-center gap-2 rounded-xl border border-brand-border px-3 text-xs font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand"><Plus aria-hidden="true" className="size-4" strokeWidth={1.5} /> مدیریت و ساخت فروشگاه</button>
        </div>
      </section>
      <section aria-labelledby="seller-subscription-plans" className="space-y-3">
        <h3 id="seller-subscription-plans" className="text-base font-extrabold text-[#261b41]">اشتراک‌های قابل انتخاب</h3>
        <div className="grid gap-3 xl:grid-cols-2">
          {plans.map((plan) => {
            const planId = plan.id;
            const isCurrent = planId === activePlanId && !expired;
            const purchaseLabel = planId === activePlanId && expired ? 'تمدید با کیف پول' : 'خرید با پول کیف پول';
            return (
              <section key={planId} className={`space-y-3 rounded-2xl border p-4 ${isCurrent ? 'border-brand-deep bg-brand-soft' : 'border-slate-200 bg-white'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><h4 className="text-sm font-bold">{plan.name}</h4><p className="mt-1 text-xs text-brand-deep">{formatPrice(plan.price)} تومان · {plan.durationLabel}</p></div>
                  {isCurrent && <span className="text-xs font-bold text-brand-deep">اشتراک فعلی تو</span>}
                  {!isCurrent && isPaidPlan(planId) && (
                    <button type="button" onClick={() => void handlePurchase(planId)}
                      disabled={buying !== null || (unconfirmed !== null && unconfirmed !== planId)}
                      className="min-h-11 rounded-xl bg-brand-deep px-3 py-2.5 text-xs font-bold text-white disabled:opacity-50">
                      {buying === planId ? 'در حال ثبت خرید…' : unconfirmed === planId ? 'پیگیری همین خرید' : purchaseLabel}
                    </button>
                  )}
                </div>
                <p className="rounded-xl bg-slate-100 p-2 text-xs font-bold">{planId === 'vip' ? 'ساخت و مدیریت تا ۱۰ فروشگاه مستقل با یک حساب' : 'ساخت و مدیریت ۱ فروشگاه با یک حساب'}</p>
                {resolvePlanFeatures(plan).map((feature) => <p key={feature} className="flex items-start gap-2 text-xs leading-5 text-slate-600"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" strokeWidth={1.5} />{feature}</p>)}
              </section>
            );
          })}
        </div>
        {purchaseError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{purchaseError}</p>}
      </section>
    </div>
  );
};
