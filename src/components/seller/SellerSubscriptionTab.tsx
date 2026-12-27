import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import { Gauge } from 'lucide-react';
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
const actionStyle = 'min-h-11 rounded-xl bg-brand-deep px-4 py-2 text-sm font-bold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-deep disabled:opacity-50';
const secondaryStyle = 'min-h-11 rounded-xl border border-brand-border bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg disabled:opacity-60';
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
  return <div className={`mt-2 flex flex-wrap items-center justify-between gap-2 text-sm leading-6 ${expiring || profile.expired ? 'rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950' : 'text-slate-600'}`}>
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

  if (error || (showPaidSellerPlans && plans?.length === 0) || isMockMode()) {
    return <section className="space-y-3 rounded-xl border border-brand-border bg-white p-4 text-sm">
      <p role="alert">{isMockMode() ? 'اطلاعات اشتراک در حالت نمایشی در دسترس نیست.' : showPaidSellerPlans ? 'دریافت طرح‌ها یا اطلاعات حساب انجام نشد.' : 'دریافت اطلاعات حساب انجام نشد.'}</p>
      {!isMockMode() && <button className={secondaryStyle} onClick={reloadAll}>تلاش دوباره</button>}
    </section>;
  }
  if (!profile || (showPaidSellerPlans && (!plans || completedRevision > profile.revision))) {
    return <div role="status" className="space-y-3" aria-label="دریافت وضعیت اشتراک">
      {[1, 2, 3].map(key => <div key={key} className="h-24 rounded-xl bg-slate-100 motion-safe:animate-pulse" />)}
    </div>;
  }
  const limits = [
    { label: 'محصولات', used: profile.productCount, max: profile.productLimit || null },
    { label: 'فروشگاه‌ها', used: profile.storeCount, max: profile.maxStores },
    { label: 'موضوع‌ها', used: profile.nicheIds.length, max: profile.nicheLimit || null },
    { label: 'دامنه‌های اختصاصی', used: profile.domainCount, max: profile.allowedCustomDomains || null },
  ];
  const trial = profile.planId === 'base' && !profile.trialUsed;
  const heading = showPaidSellerPlans ? `${profile.expired ? 'اشتراک پایان‌یافته' : 'اشتراک فعلی'}: ${profile.planName}`
    : profile.planId === 'base' ? 'طرح پایهٔ رایگان' : 'ظرفیت حساب';
  return <div className="space-y-4 pb-6">
    <SupplierSectionHeading title={showPaidSellerPlans ? 'اشتراک حساب' : 'ظرفیت حساب'} icon={<Gauge />}
      description="ظرفیت کالاها، فروشگاه‌ها و موضوع‌های حسابت را ببین."
      help="ظرفیت‌ها بین همهٔ فروشگاه‌های حسابت مشترک‌اند و هر کالا در هر فروشگاه یک‌بار شمرده می‌شود. موضوع هم سطح حساب است و برای همهٔ فروشگاه‌هایت اعمال می‌شود." />
    <section className="rounded-2xl border border-brand-border bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-extrabold">{heading}</h3>
          <p className="mt-1 break-words text-sm text-slate-600">فروشگاه فعال: <bdi>{currentStore.name}</bdi></p>
        </div>
        <button type="button" className={secondaryStyle} onClick={onManageStores}>مدیریت فروشگاه‌ها</button>
      </div>
      <ProfileExpiry profile={profile} />
      {currentStore.activeProductIds && <p className="text-sm leading-7 text-slate-700">
        سهم «<bdi>{currentStore.name}</bdi>» از ظرفیت مصرف‌شدهٔ حساب {number(currentStore.activeProductIds.length)} کالا از {number(profile.productCount)} کالاست.
      </p>}
      <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-brand-border pt-4 text-sm lg:grid-cols-4">
        {limits.map(({label, used, max}) => <div key={label}>
          <dt className="text-slate-600">{label}</dt>
          <dd className="mt-1 font-bold">{max === null ? `${number(used)} · نامحدود` : `${number(used)} از ${number(max)}`}</dd>
          {max !== null && <dd className="mt-1 text-xs text-brand-deep">{number(Math.max(0, max - used))} ظرفیت آزاد</dd>}
          {max !== null && max > 0 && <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-slate-100">
            {/* Full-but-normal capacity (e.g. 1 of 1 store) is not a
                warning: red only when usage is over the limit, and the
                fill uses the soft brand derivative, not solid violet. */}
            <div style={{ width: Math.min(100, 100 * used / max) + '%' }} className={`h-full ${used > max ? 'bg-rose-600' : 'bg-brand-border'}`} />
          </div>}
        </div>)}
      </dl>
      <p className="mt-3 text-xs leading-6 text-slate-600">ظرفیت‌ها بین همهٔ فروشگاه‌های حساب مشترک‌اند. هر کالا در هر فروشگاه یک‌بار شمرده می‌شود. دامنه‌های در انتظار تأیید هم بخشی از ظرفیت را می‌گیرند.</p>
    </section>
    {showPaidSellerPlans && message && <div role="alert" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
      <p>{message}</p>
      {uncertain && <button disabled={busy} className={secondaryStyle} onClick={() => void submit(uncertain)}>پیگیری درخواست {uncertain.plan.name}</button>}
    </div>}
    {showPaidSellerPlans && plans && <section className="overflow-hidden rounded-2xl border border-brand-border bg-white" aria-labelledby="seller-subscription-plans">
      <div className="space-y-1 px-4 py-3">
        <h3 className="font-bold" id="seller-subscription-plans">{trial ? 'ماه اول یکی از طرح‌های پولی، رایگان' : 'تمدید یا ارتقای اشتراک'}</h3>
        <p className="text-sm leading-6 text-slate-600">{trial ? 'این فرصت برای هر حساب فقط یک‌بار است. ' : ''}تمدید خودکار نیست. پس از ارتقا امکان بازگشت به طرح پایین‌تر وجود ندارد.</p>
      </div>
      {plans.filter(plan => plan.id !== 'base').map(plan => {
        const lower = plan.sortOrder < profile.rank;
        const renew = plan.id === profile.planId;
        return <article key={plan.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-brand-border p-4">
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
              <button type="button" className={actionStyle} data-plan={plan.id} disabled={busy || !!uncertain}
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
        <p className="rounded-xl bg-brand-bg p-3 font-bold">{chosen.quote.amount === 0 ? 'اکنون مبلغی از کیف پول کم نمی‌شود.' :
          <>برداشت از کیف پول «<bdi>{currentStore.name}</bdi>»<br/>{number(chosen.quote.amount)} تومان</>}</p>
        {chosen.plan.id !== profile.planId && <p>این تغییر برای همهٔ فروشگاه‌ها اعمال می‌شود و امکان برگشت به طرح پایین‌تر وجود ندارد.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={actionStyle} disabled={busy} data-confirm-plan onClick={() => void submit(chosen)}>
            {busy ? 'در حال بررسی…' : chosen.quote.amount ? 'تأیید و پرداخت' : 'فعال‌سازی ماه رایگان'}
          </button>
          <button type="button" disabled={busy} className={secondaryStyle} onClick={() => setChosen(undefined)}>انصراف</button>
        </div>
      </div>
    </SupplierDialog>}
  </div>;
}
