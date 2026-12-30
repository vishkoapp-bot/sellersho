import React, { useState, useEffect } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { storeApi, StoreReferralItem } from '../../services/storeApi';
import { isMockMode } from '../../services/apiClient';
import { pathForView } from '../../utils/routing';
import { Copy, Check } from 'lucide-react';
import { PanelAction, PanelEmpty, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';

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
          if (!cancelled && Array.isArray(notifs) && notifs.length > 0) {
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

  const [copying, setCopying] = useState<'link' | 'code'>();
  const copyInvitation = async (value: string, setCopied: (copied: boolean) => void, message: string) => {
    try {
      setCopying(value === referralLink ? 'link' : 'code');
      await navigator.clipboard.writeText(value);
      setCopied(true);
      success(message);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      error('کپی انجام نشد. متن را انتخاب و دستی کپی کن.');
    } finally { setCopying(undefined); }
  };

  const retry = () => setReferralsAttempt(attempt => attempt + 1);
  const showAmount = (amount: number | null) => amount == null ? 'نامشخص' : `${formatPrice(amount)} تومان`;
  return (
    <div className="merchant-stack">
      <PanelTitle title="دعوت و پاداش" subtitle="لینک دعوت را برای همکارت بفرست و پاداش‌هایت را پیگیری کن."
        help="لینک دعوت را برای همکارت بفرست. اگر برای فروشگاه او پاداشی ثبت شود، مبلغ و وضعیت آن را در همین بخش می‌بینی."
        status={referralsState === 'ready' ? displayStores.length > 0 ? `${toPersianDigits(displayStores.length)} فروشگاه با دعوت تو ساخته شده است.` : 'هنوز فروشگاهی با دعوت تو ساخته نشده است' : undefined} />
      {referralsState === 'loading' ? <PanelLoading label="در حال دریافت وضعیت دعوت‌ها و پاداش‌ها…" rows={2} />
        : referralsState === 'failed' ? <PanelIssue retry={retry}>دریافت وضعیت دعوت‌ها و پاداش‌ها انجام نشد. وضعیت پاداش فعلاً نامشخص است.</PanelIssue>
        : <dl className="merchant-strip">
          <div><dt>هدیهٔ آمادهٔ برداشت</dt><dd>{showAmount(totalReleasedBonus)}</dd></div>
          <div><dt>هدیهٔ در انتظار</dt><dd>{showAmount(totalLockedBonus)}</dd></div>
          <div><dt>پاداش از فروش همکارها</dt><dd>{showAmount(totalEarnedCommission)}</dd></div>
        </dl>}
      {!referralCode
        ? <PanelEmpty title="کد دعوت هنوز آماده نیست" detail="پس از صدور کد برای این فروشگاه، لینک دعوت را اینجا می‌بینی."
            action={<PanelAction onClick={() => window.location.reload()}>بررسی دوباره</PanelAction>} />
        : <section className="merchant-stack merchant-sheet seller-invite">
          <div className="seller-illustrated">
            <div><p className="merchant-meta">معرفی همکار</p><h3>لینک و کد دعوت</h3></div>
            <img width="104" height="104" alt="" src="/assets/seller-journey-1712ec44ac5f12cd.webp" />
          </div>
          <div className="seller-invitation">
            <label htmlFor="seller-referral-link">لینک دعوت</label>
            <input id="seller-referral-link" readOnly value={referralLink} dir="ltr" onFocus={event => event.currentTarget.select()} />
            <PanelAction pending={copying === 'link'} onClick={() => void copyInvitation(referralLink, setCopiedLink, 'لینک دعوت کپی شد.')}>
              {copiedLink ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
              {copiedLink ? 'کپی شد' : 'کپی لینک'}
            </PanelAction>
          </div>
          <div className="seller-invitation">
            <label htmlFor="seller-referral-code">کد معرف</label>
            <input id="seller-referral-code" readOnly value={referralCode} dir="ltr" onFocus={event => event.currentTarget.select()} />
            <PanelAction secondary pending={copying === 'code'} onClick={() => void copyInvitation(referralCode, setCopiedCode, 'کد معرف کپی شد.')}>
              {copiedCode ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
              {copiedCode ? 'کپی شد' : 'کپی کد'}
            </PanelAction>
          </div>
          {!displayStores.length && <p className="merchant-meta">برای دعوت، لینک را کپی کن و برای همکارت بفرست.</p>}
        </section>}
      {referralsState === 'ready' && !!displayStores.length && <section className="merchant-records">
        <h3>فروشگاه‌های دعوت‌شده</h3>
        {displayStores.map(st =>
          <article key={st.id} className="merchant-record">
            <div className="merchant-links">
              <h4>{st.name}</h4>
              <span className="merchant-tag">{st.isActivated ? 'شروع به فروش کرده' : 'هنوز فروشی نداشته'}</span>
            </div>
            <p className="merchant-meta">{st.ownerName && <>مدیر · {st.ownerName} · </>}فروش کل {showAmount(st.totalSales)}</p>
            <p>{st.bonusStatus === 'none' ? 'برای این فروشگاه پاداشی ثبت نشده است'
              : st.bonusStatus === 'released' || st.bonusStatus === 'locked' ? <>
                {st.bonusAmount != null && <strong>{formatPrice(st.bonusAmount)} تومان · </strong>}
                {st.bonusStatus === 'released' ? 'قابل برداشت' : 'هنوز قفل است'}
              </> : 'وضعیت پاداش نامشخص است'}</p>
            {!!st.earnedCommission && <span>{formatPrice(st.earnedCommission)} تومان پاداش از فروش‌هایش</span>}
          </article>)}
      </section>}
    </div>
  );
};
