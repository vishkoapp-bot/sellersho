import React, { useState, useEffect } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { storeApi, StoreReferralItem } from '../../services/storeApi';
import { isMockMode } from '../../services/apiClient';
import { pathForView } from '../../utils/routing';
import { Users, Copy, Check, Gift, Lock, CheckCircle2 } from 'lucide-react';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';

// Totals are printed only when the server answered. A ready-but-empty
// list is a real zero (nobody was invited yet), not unknown; unknown
// (null) is reserved for no server answer (loading / failed / mock)
// or a row in the bucket that carries no amount.
export function referralTotals(rows: StoreReferralItem[], referralsKnown: boolean): {
  locked: number | null; released: number | null; earned: number | null;
} {
  const bonusTotal = (status: 'locked' | 'released'): number | null => {
    if (!referralsKnown) return null;
    const bucket = rows.filter((s) => s.bonusStatus === status);
    if (bucket.some((s) => s.bonusAmount == null)) return null;
    return bucket.reduce((sum, s) => sum + (s.bonusAmount ?? 0), 0);
  };
  return {
    locked: bonusTotal('locked'),
    released: bonusTotal('released'),
    earned: referralsKnown && rows.every((s) => s.earnedCommission != null || s.bonusStatus === 'none')
      ? rows.reduce((sum, s) => sum + (s.earnedCommission ?? 0), 0)
      : null,
  };
}

export const SellerReferralTab: React.FC = () => {
  const { currentStore, stores, formatPrice, toPersianDigits } = useStore();
  const { success, info, error } = useToast();
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [serverReferrals, setServerReferrals] = useState<StoreReferralItem[]>([]);
  // Referral bonus state is server-owned. Until the server answers we
  // show an honest unknown/loading state — never a local guess at
  // "released / withdrawable" and never a fake zero total.
  const [referralsState, setReferralsState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [referralsAttempt, setReferralsAttempt] = useState(0);

  useEffect(() => {
    // ISO-C: clear stale referrals on store switch - never show
    // the previous store's referrals under the new store.
    setServerReferrals([]);
    setReferralsState('loading');
    if (!isMockMode() && currentStore.ownerType === 'dropshipper' && currentStore.slug) {
      let cancelled = false;
      storeApi.getStoreReferrals(currentStore.slug)
        .then((data) => {
          if (cancelled) return;
          if (Array.isArray(data)) {
            setServerReferrals(data);
            setReferralsState('ready');
          } else {
            setReferralsState('failed');
          }
        })
        .catch((err) => {
          if (cancelled) return;
          console.warn('Failed to load store referrals:', err);
          setServerReferrals([]);
          setReferralsState('failed');
        });

      // Query server for released bonus notifications without repeated toasts
      storeApi.getReferralNotifications(currentStore.slug)
        .then((notifs) => {
          if (Array.isArray(notifs) && notifs.length > 0) {
            const lastNotifiedKey = `drup_last_notified_bonus_${currentStore.slug}`;
            const lastNotifiedAt = localStorage.getItem(lastNotifiedKey) || '';
            const freshNotifs = notifs.filter((n) => n.releasedAt && n.releasedAt > lastNotifiedAt);
            if (freshNotifs.length > 0) {
              const latest = freshNotifs[0];
              info(latest.amount
                ? `هدیه ${formatPrice(latest.amount)} تومانی برای فروشگاه «${latest.referredStoreName}» قابل برداشت شد.`
                : `پاداش معرفی برای فروشگاه «${latest.referredStoreName}» قابل برداشت شد.`);
              localStorage.setItem(lastNotifiedKey, latest.releasedAt);
            }
          }
        })
        .catch(() => {});
      return () => { cancelled = true; };
    }
    // Mock mode has no server bonus state at all: the local list below
    // carries no bonusStatus, so every bonus reads as unknown. A live
    // store without a slug cannot be queried either — unknown, not zero.
    setReferralsState(isMockMode() ? 'ready' : 'failed');
  }, [currentStore.ownerType, currentStore.slug, referralsAttempt]);

  const referralCode = currentStore.referralCode?.trim()
    || (isMockMode() ? `DRUP-${currentStore.id.slice(-4).toUpperCase()}` : '');
  const invitationUrl = new URL(pathForView('dropshipper_landing'), window.location.origin);
  if (referralCode) invitationUrl.searchParams.set('invite', referralCode);
  const referralLink = referralCode ? invitationUrl.href : '';

  // Mock-only local list. It deliberately carries NO bonusStatus and NO
  // bonusAmount: a local guess must never render as "released /
  // withdrawable", and no platform amount may be hardcoded here.
  const localReferredStores: StoreReferralItem[] = stores
    .filter((s) => s.referrerSellerId === currentStore.id)
    .map((s) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      ownerName: s.ownerName,
      totalSales: s.totalSales,
      isActivated: (s.totalSales || 0) > 0,
    }));

  // Live mode trusts only the server list (an empty ready list is a real
  // empty state, not a reason to fall back to local stores).
  const displayStores: StoreReferralItem[] = isMockMode() ? localReferredStores : serverReferrals;
  const referralsKnown = referralsState === 'ready' && !isMockMode();

  const {
    locked: totalLockedBonus,
    released: totalReleasedBonus,
    earned: totalEarnedCommission,
  } = referralTotals(displayStores, referralsKnown);

  const copyInvitation = async (value: string, setCopied: (copied: boolean) => void, message: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      success(message);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      error('کپی انجام نشد. متن را انتخاب و دستی کپی کن.');
    }
  };

  return (
    <div className="space-y-4 pb-6">
      <SupplierSectionHeading title="دعوت از همکاران" description="لینک دعوتت را بفرست و ثبت‌نام همکاران و پاداش معرفی را پیگیری کن." icon={<Gift />} help="همکار را با لینک دعوتت بیاور. اگر برای فروشگاه او پاداش معرفی ثبت شده باشد، مبلغ و وضعیتش را سامانه در همین صفحه نشان می‌دهد؛ تا وقتی سامانه چیزی ثبت نکرده، پاداشی در کار نیست." />
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h3 className="text-base font-extrabold text-slate-900">لینک و کد دعوت</h3>
        {!referralCode ? (
          <p role="status" className="rounded-xl bg-brand-bg p-3 text-sm leading-7 text-slate-700">
            کد دعوت برای این فروشگاه هنوز ساخته نشده است؛ وقتی آماده شود، لینک و کد دعوت همین‌جا می‌آید.
          </p>
        ) : (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.5fr)]">
          <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-2">
            <label htmlFor="seller-referral-link" className="block px-1 text-xs font-bold text-slate-700">لینک دعوت</label>
            <div className="flex items-center gap-2">
              <input id="seller-referral-link" readOnly value={referralLink} dir="ltr" className="min-w-0 flex-1 rounded-xl bg-transparent px-1 py-2 font-mono text-xs text-slate-800 focus-visible:ring-2 focus-visible:ring-brand" />
              <button
                type="button"
                disabled={!referralLink}
                onClick={() => void copyInvitation(referralLink, setCopiedLink, 'لینک دعوت کپی شد.')}
                className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-brand-deep px-3 text-xs font-bold text-white focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
              >
                {copiedLink ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
                {copiedLink ? 'کپی شد' : 'کپی لینک'}
              </button>
            </div>
          </div>
          <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-2">
            <label htmlFor="seller-referral-code" className="block px-1 text-xs font-bold text-slate-700">کد معرف</label>
            <div className="flex items-center gap-2">
              <input id="seller-referral-code" readOnly value={referralCode} dir="ltr" className="min-w-0 flex-1 rounded-xl bg-transparent px-1 py-2 font-mono text-xs font-bold text-slate-800 focus-visible:ring-2 focus-visible:ring-brand" />
              <button
                type="button"
                disabled={!referralCode}
                onClick={() => void copyInvitation(referralCode, setCopiedCode, 'کد معرف کپی شد.')}
                className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-brand-soft px-3 text-xs font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
              >
                {copiedCode ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
                {copiedCode ? 'کپی شد' : 'کپی کد'}
              </button>
            </div>
          </div>
        </div>
        )}
        <p className="text-sm leading-6 text-slate-600">اگر برای فروشگاه همکارت پاداش معرفی ثبت شده باشد، مبلغ و وضعیت آن در همین صفحه می‌آید؛ اگر چیزی ثبت نشده باشد، همین‌جا مشخص است و پاداشی در کار نیست.</p>
      </section>

      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        <div className="bg-white p-2.5 rounded-xl border border-slate-200">
          <span className="text-[10px] text-slate-400 block">هدیه آماده برداشت</span>
          <span className="font-extrabold text-emerald-600 font-mono text-[12px]">{totalReleasedBonus === null ? 'نامشخص' : `+${formatPrice(totalReleasedBonus)} ت`}</span>
          <span className="text-[9px] text-emerald-600 block mt-0.5">{totalReleasedBonus === null ? 'از سامانه نیامده است' : totalReleasedBonus > 0 ? 'می‌توانی برداشتش کنی' : 'هنوز هدیه‌ای آماده نیست'}</span>
        </div>
        <div className="bg-white p-2.5 rounded-xl border border-slate-200">
          <span className="text-[10px] text-slate-400 block">هدیه در انتظار</span>
          <span className="font-extrabold text-amber-600 font-mono text-[12px]">{totalLockedBonus === null ? 'نامشخص' : `${formatPrice(totalLockedBonus)} ت`}</span>
          <span className="text-[9px] text-amber-600 block mt-0.5">{totalLockedBonus === null ? 'از سامانه نیامده است' : totalLockedBonus > 0 ? 'هنوز آزاد نشده است' : 'هنوز هدیه‌ای در انتظار نیست'}</span>
        </div>
        <div className="bg-emerald-50 p-2.5 rounded-xl border border-emerald-200">
          <span className="text-[10px] text-emerald-700 block font-bold">پاداش از فروش همکارها</span>
          <span className="font-extrabold text-emerald-800 font-mono text-[12px]">{totalEarnedCommission === null ? 'نامشخص' : `+${formatPrice(totalEarnedCommission)} ت`}</span>
          <span className="text-[9px] text-emerald-600 block mt-0.5">پاداش معرفی از فروش همکارها</span>
        </div>
      </div>

      <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <h3 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-brand-deep"  strokeWidth={1.5}/>
            <span>فروشگاه‌هایی که با دعوت تو ساخته شده‌اند ({toPersianDigits(displayStores.length)} فروشگاه)</span>
          </h3>
          <span className="text-[10px] text-slate-400 font-medium">وضعیت پاداش هر فروشگاه از سامانه می‌آید</span>
        </div>
        <div className="space-y-2">
          {referralsState === 'loading' && (
            <p role="status" className="p-5 text-center text-xs font-bold text-slate-600">در حال دریافت وضعیت دعوت‌ها و پاداش‌ها…</p>
          )}
          {referralsState === 'failed' && (
            <div role="alert" className="space-y-2 rounded-xl bg-rose-50 p-4 text-center">
              <p className="text-xs font-bold text-rose-800">دریافت وضعیت دعوت‌ها و پاداش‌ها انجام نشد؛ وضعیت پاداش فعلاً نامشخص است.</p>
              <button type="button" onClick={() => setReferralsAttempt((attempt) => attempt + 1)} className="min-h-11 rounded-xl bg-white px-4 text-xs font-bold text-rose-800 focus-visible:ring-2 focus-visible:ring-brand">تلاش دوباره</button>
            </div>
          )}
          {referralsState === 'ready' && displayStores.length === 0 && (
            <div className="p-5 text-center space-y-1.5">
              <p className="text-xs font-bold text-slate-600">هنوز کسی با دعوت تو فروشگاه نساخته است</p>
              <p className="text-[11px] text-slate-400 leading-6">لینک یا کد دعوت بالای همین صفحه را برای دوست‌هایی بفرست که می‌خواهند فروشگاه بزنند؛ اگر برای فروشگاهشان پاداش معرفی ثبت شود، وضعیتش همین‌جا می‌آید.</p>
            </div>
          )}
          {displayStores.map((st) => {
            const isReleased = st.bonusStatus === 'released';
            return (
              <div key={st.id} className="p-3 bg-slate-50/80 border border-slate-200/70 rounded-xl flex items-center justify-between text-xs transition-all hover:bg-slate-50">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-800">{st.name}</span>
                    {st.isActivated ? (
                      <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full border border-emerald-200">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600"  strokeWidth={1.5}/>
                        <span>شروع به فروش کرده</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 bg-amber-100 text-amber-800 rounded-full border border-amber-200">
                        <Lock className="w-3 h-3 text-amber-600"  strokeWidth={1.5}/>
                        <span>هنوز فروشی نداشته</span>
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-500 block">
                    مدیر: {st.ownerName} • فروش کل: {formatPrice(st.totalSales)} ت
                  </span>
                </div>
                <div className="text-left shrink-0 space-y-0.5">
                  <span className="text-[10px] text-slate-400 block">هدیه این فروشگاه:</span>
                  {st.bonusStatus === 'none' ? (
                    <span className="inline-block text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-xl text-[10px]">
                      برای این فروشگاه پاداشی ثبت نشده است
                    </span>
                  ) : st.bonusStatus !== 'released' && st.bonusStatus !== 'locked' ? (
                    <span className="inline-block text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-xl text-[10px]">
                      وضعیت پاداش نامشخص است
                    </span>
                  ) : isReleased ? (
                    <span className="inline-block font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-xl font-mono text-[11px]">
                      {st.bonusAmount != null ? `+${formatPrice(st.bonusAmount)} ت (قابل برداشت)` : 'قابل برداشت'}
                    </span>
                  ) : (
                    <span className="inline-block font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-xl font-mono text-[11px]">
                      {st.bonusAmount != null ? `${formatPrice(st.bonusAmount)} ت (هنوز قفل است)` : 'هنوز قفل است'}
                    </span>
                  )}
                  {st.earnedCommission ? (
                    <span className="text-[9px] text-emerald-600 block">
                      +{formatPrice(st.earnedCommission)} ت پاداش از فروش‌هایش
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};