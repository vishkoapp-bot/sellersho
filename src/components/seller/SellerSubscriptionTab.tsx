import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { PanelAction, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { useSellerProfile } from '../../context/SellerProfileContext';
import { getSellerPlans, priceFor, type SellerPlan, type PlanQuote, type SellerProfile } from '../../services/sellerMembership';
import { isMockMode, type ApiError } from '../../services/apiClient';
import { financeOutcomeUnknown } from '../../services/financeOperation';
import { storeApi } from '../../services/storeApi';
import { showPaidSellerPlans } from '../../utils/sellerPlanVisibility';
import type { PlatformSettings, Store as SellerStore, SubscriptionPlan } from '../../types';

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
  return typeof trial === 'number' && Number.isFinite(trial) ? trial : 100;
};

export function sellerStoreLimit(stores: readonly Pick<SellerStore, 'activePlanId' | 'planExpiresAt'>[], now = Date.now()): number {
  return stores.reduce((limit, store) => {
    if (store.planExpiresAt != null && !(Date.parse(store.planExpiresAt) > now)) return limit;
    const id = store.activePlanId;
    return Math.max(limit, id === 'vip' || id === 'platinum' ? 10 : id === 'gold' ? 3 : id === 'silver' ? 2 : 1);
  }, 1);
}

type Purchase = { plan: SellerPlan; quote: PlanQuote };
const secondaryStyle = 'merchant-button merchant-secondary';
const number = (n: number) => n.toLocaleString('fa-IR');
export function planCapacity(plan: Pick<SellerPlan, 'maxStores' | 'nicheLimit' | 'productLimit' | 'allowedCustomDomains'>) {
  return [
    plan.productLimit ? number(plan.productLimit) + ' کالا' : 'کالای نامحدود',
    number(plan.maxStores) + ' فروشگاه',
    plan.nicheLimit ? number(plan.nicheLimit) + ' موضوع' : 'موضوع نامحدود',
    plan.allowedCustomDomains ? number(plan.allowedCustomDomains) + ' دامنهٔ اختصاصی' : 'بدون دامنهٔ اختصاصی',
  ].join(' · ');
}

export function ProfileExpiry({ profile, onRenew }: { profile: SellerProfile; onRenew?: () => void }) {
  if (!profile.expiresAt) return null;
  const date = new Date(profile.expiresAt);
  const expiring = date.getTime() - Date.now() <= 7 * 86400000;
  if (onRenew && !expiring && !profile.expired) return null;
  const validity = showPaidSellerPlans ? 'اعتبار طرح ' + profile.planName : 'اعتبار دسترسی حساب';
  const dateLabel = date.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'long' });
  return <div className={`mt-2 flex flex-wrap items-center justify-between gap-2 text-sm leading-6 ${expiring || profile.expired ? 'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950' : 'text-slate-600'}`}>
    <span>{profile.expired ? `${validity} تمام شده است. اطلاعات شما حفظ شده است.${showPaidSellerPlans ? ' برای افزودن موارد جدید، اشتراک را تمدید کنید.' : ''}`
      : `${showPaidSellerPlans && profile.trialActive ? 'فرصت رایگان' : validity} تا ${dateLabel} است.`}</span>
    {onRenew && <button className={secondaryStyle} type="button" onClick={onRenew}>{showPaidSellerPlans ? 'بررسی و تمدید' : 'دیدن وضعیت حساب'}</button>}
  </div>;
}

export function SellerSubscriptionTab({ onManageStores }: { onManageStores: () => void }) {
  const { currentStore } = useStore();
  return <SellerSubscriptionContent key={currentStore.id} onManageStores={onManageStores} />;
}

function SellerSubscriptionContent({ onManageStores }: { onManageStores: () => void }) {
  const { currentStore, stores, patchStore } = useStore();
  const { profile, error, refresh } = useSellerProfile();
  const { success } = useToast();
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [plans, setPlans] = useState<SellerPlan[]>();
  const [chosen, setChosen] = useState<Purchase>();
  const [uncertain, setUncertain] = useState<Purchase>();
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [completedRevision, setCompletedRevision] = useState(0);
  useEffect(() => {
    if (!showPaidSellerPlans) return;
    mounted.current = true;
    const request = new AbortController();
    setPlans(undefined);
    void getSellerPlans(request.signal).then(result => {
      if (!request.signal.aborted) setPlans(result);
    }).catch(() => { if (!request.signal.aborted) setPlans([]); });
    return () => { mounted.current = false; request.abort(); };
  }, [reload]);
  const reloadAll = () => { refresh(); setReload(value => value + 1); };
  const submit = async ({ plan, quote }: Purchase) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await storeApi.purchaseService(currentStore.slug, plan.id, currentStore.id, quote);
      if (!mounted.current) return;
      setCompletedRevision(quote.revision + 1);
      setUncertain(undefined);
      for (const shop of stores) if (shop.ownerType === 'dropshipper') {
        patchStore(shop.id, { activePlanId: plan.id, planExpiresAt: result.planExpiresAt });
      }
      success(result.trial ? 'ماه رایگان طرح ' + plan.name + ' فعال شد.' : 'اشتراک ' + plan.name + ' با موفقیت فعال شد.');
      refresh();
    } catch (cause) {
      if (!mounted.current) return;
      const unknown = financeOutcomeUnknown(cause);
      setUncertain(unknown ? { plan, quote } : undefined);
      setMessage(unknown ? 'نتیجهٔ فعال‌سازی هنوز مشخص نیست. برای پیگیری، همان درخواست را دوباره بررسی کنید.'
        : (cause as ApiError).message || 'فعال‌سازی اشتراک انجام نشد.');
      if (!unknown && (cause as ApiError).status === 409) reloadAll();
    } finally {
      inFlight.current = false;
      if (mounted.current) { setChosen(undefined); setBusy(false); }
    }
  };

  if (isMockMode()) return <p className="merchant-sheet" role="alert">اطلاعات اشتراک در حالت نمایشی در دسترس نیست.</p>;
  if (error || (showPaidSellerPlans && plans?.length === 0)) {
    return <PanelIssue retry={reloadAll}>{showPaidSellerPlans
      ? 'دریافت طرح‌ها یا اطلاعات حساب انجام نشد.' : 'دریافت اطلاعات حساب انجام نشد.'}</PanelIssue>;
  }
  if (!profile || (showPaidSellerPlans && (!plans || completedRevision > profile.revision))) {
    return <PanelLoading label="دریافت وضعیت اشتراک" rows={4} />;
  }
  const limits = [
    { label: 'محصولات', used: profile.productCount, max: profile.productLimit || null },
    { label: 'فروشگاه‌ها', used: profile.storeCount, max: profile.maxStores },
    { label: 'موضوع‌ها', used: profile.nicheIds.length, max: profile.nicheLimit || null },
    { label: 'دامنه‌های اختصاصی', used: profile.domainCount, max: profile.allowedCustomDomains },
  ];
  const trial = profile.planId === 'base' && !profile.trialUsed;
  const heading = showPaidSellerPlans ? `${profile.expired ? 'اشتراک پایان‌یافته' : 'اشتراک فعلی'}: ${profile.planName}`
    : profile.planId === 'base' ? 'طرح پایهٔ رایگان' : 'ظرفیت حساب';
  return <div className="merchant-stack">
    <PanelTitle title={heading} subtitle="ظرفیت و محدودیت‌های مشترک همهٔ فروشگاه‌ها"
      help="ظرفیت‌ها بین همهٔ فروشگاه‌های حسابت مشترک‌اند. هر کالا در هر فروشگاه یک‌بار شمرده می‌شود. موضوع‌ها برای همهٔ فروشگاه‌هایت اعمال می‌شوند. دامنه‌های در انتظار تأیید هم بخشی از ظرفیت را می‌گیرند."
      status={<>فروشگاه فعال: <bdi>{currentStore.name}</bdi>{currentStore.activeProductIds && ` · ${number(currentStore.activeProductIds.length)} کالا`}</>}
      action={<PanelAction secondary={!!uncertain} onClick={onManageStores}>مدیریت فروشگاه‌ها</PanelAction>} />
    <div className="seller-plan">
    <section aria-label="ظرفیت حساب" className="merchant-sheet merchant-stack">
      <h3>ظرفیت استفاده‌شده</h3>
      <ProfileExpiry profile={profile} />
      <dl className="seller-capacity">
        {limits.map(({label, used, max}) => <div key={label}>
          <dt>{label}</dt>
          <dd><strong>{max === null ? `${number(used)} · نامحدود` : `${number(used)} از ${number(max)}`}</strong></dd>
          {max !== null && <dd className="merchant-meta">{max === 0 ? 'در این طرح فعال نیست'
            : used > max ? `${number(used - max)} بیش از ظرفیت` : `${number(max - used)} ظرفیت آزاد`}</dd>}
          {max !== null && max > 0 && <dd aria-hidden="true">
            <div className="seller-used" style={{ inlineSize: `${Math.min(100, 100 * used / max)}%` }} />
          </dd>}
        </div>)}
      </dl>
    </section>
    <section className="merchant-sheet merchant-stack">
      <h3>مدیریت ظرفیت</h3>
      <p className="merchant-meta">هر کالا در هر فروشگاه یک‌بار حساب می‌شود. اگر ظرفیت کالاها پر است، از ویترین فروشگاه موردنظر یک کالا را بردار.</p>
      <p className="merchant-meta">موضوع‌ها بین فروشگاه‌ها مشترک‌اند. دامنه‌های در انتظار تأیید هم در ظرفیت دامنه‌ها حساب می‌شوند.</p>
    </section>
    </div>
    {showPaidSellerPlans && message && <div role="alert" className="merchant-issue">
      <p>{message}</p>
      {uncertain && <PanelAction pending={busy} onClick={() => void submit(uncertain)}>پیگیری درخواست {uncertain.plan.name}</PanelAction>}
    </div>}
    {showPaidSellerPlans && plans && <section aria-labelledby="seller-subscription-plans">
      <div className="merchant-line">
        <h3 id="seller-subscription-plans">{trial ? 'ماه اول یکی از طرح‌های پولی، رایگان' : 'تمدید یا ارتقای اشتراک'}</h3>
        <HelpExplainer title="شرایط اشتراک" text={(trial ? 'این فرصت برای هر حساب فقط یک‌بار است. ' : '') + 'تمدید خودکار نیست. پس از ارتقا امکان بازگشت به طرح پایین‌تر وجود ندارد.'} />
      </div>
      {plans.filter(plan => plan.id !== 'base').map(plan => {
        const lower = plan.sortOrder < profile.rank;
        const renew = plan.id === profile.planId;
        return <article key={plan.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-brand-border py-4">
          <div className="min-w-0 flex-auto">
            <h4 className="font-bold">{plan.name}{renew && !profile.expired && <span className="ms-2 text-xs text-brand-deep">طرح فعلی</span>}</h4>
            <p className="mt-1 text-sm leading-6 text-slate-600">{planCapacity(plan)}</p>
          </div>
          <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto">
            <div className="text-sm leading-6">
              <strong>{number(plan.price)} تومان</strong>
              <p className="text-xs text-slate-600">{plan.billingPeriod === 'year' ? 'فقط سالانه' : 'ماهانه'}{trial && ' بعد از ماه اول'}</p>
            </div>
            {lower ? <span className="text-xs text-slate-500">طرح پایین‌تر</span> :
              <button type="button" className={secondaryStyle} data-plan={plan.id} disabled={busy || !!uncertain}
                onClick={() => setChosen({ plan, quote: priceFor(profile, plan) })}>
                {trial ? 'شروع رایگان' : renew ? 'تمدید' : 'ارتقا به'} {plan.name}
              </button>}
          </div>
        </article>;
      })}
    </section>}
    {showPaidSellerPlans && chosen && <SupplierDialog titleId="confirm-plan" onDismiss={busy ? undefined : () => setChosen(undefined)}>
      <div className="space-y-3 p-4 text-sm leading-7">
        <SupplierDialogHeading id="confirm-plan" title={`تأیید طرح ${chosen.plan.name}`} busy={busy} onClose={() => setChosen(undefined)} />
        <p>{planCapacity(chosen.plan)}</p>
        <p>{chosen.quote.amount === 0 ? 'ماه اول رایگان است. پس از آن تمدید اختیاری است.' : 'مدت اشتراک به اعتبار باقی‌مانده اضافه می‌شود.'}</p>
        <p>{chosen.plan.billingPeriod === 'year' ? 'پرداخت یک‌جای سالانه' : chosen.plan.durationLabel} · {number(chosen.quote.listedPrice)} تومان</p>
        <p className="rounded-lg bg-brand-bg p-3 font-bold">{chosen.quote.amount === 0 ? 'اکنون مبلغی از کیف پول کم نمی‌شود.' :
          <>برداشت از کیف پول «<bdi>{currentStore.name}</bdi>»<br/>{number(chosen.quote.amount)} تومان</>}</p>
        {chosen.plan.id !== profile.planId && <p>این تغییر برای همهٔ فروشگاه‌ها اعمال می‌شود و امکان برگشت به طرح پایین‌تر وجود ندارد.</p>}
        <div className="flex flex-wrap gap-2">
          <PanelAction pending={busy} data-confirm-plan onClick={() => void submit(chosen)}>
            {chosen.quote.amount ? 'تأیید و پرداخت' : 'فعال‌سازی ماه رایگان'}
          </PanelAction>
          <button type="button" disabled={busy} className={secondaryStyle} onClick={() => setChosen(undefined)}>انصراف</button>
        </div>
      </div>
    </SupplierDialog>}
  </div>;
}
