import React, { useState, useEffect, useId, useRef, useCallback } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { storeApi } from '../../services/storeApi';
import { ApiError, isMockMode } from '../../services/apiClient';
import { financeOutcomeUnknown } from '../../services/financeOperation';
import { isValidIranianSheba } from '../../utils/validators';
import { showPaidSellerPlans } from '../../utils/sellerPlanVisibility';
import { AccountStatement } from '../common/AccountStatement';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import { SupplierResourceState } from '../supplier/SupplierResourceState';
import { HelpExplainer } from '../common/HelpExplainer';
import { Wallet, ArrowDownToLine, CheckCircle2, Eye, ShieldCheck, Crown, Info } from 'lucide-react';

const panelClass = 'min-w-0 space-y-3 rounded-2xl border border-[var(--ui-line)] bg-white p-4 shadow-sm sm:p-5';
const summaryClass = 'min-h-11 cursor-pointer rounded-xl py-2.5 text-sm font-bold focus-visible:ring-2';
const fieldClass = 'min-h-11 w-full rounded-xl border border-[var(--ui-line)] bg-[var(--ui-canvas)] px-3 text-sm focus:bg-white focus-visible:ring-2 focus-visible:ring-brand';
const retryClass = 'mt-2 min-h-11 rounded-xl bg-white px-3 text-sm font-bold text-rose-800 focus-visible:ring-2 focus-visible:ring-brand';
const walletStatusClass = 'flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 rounded-xl px-2 text-start hover:bg-white focus-visible:ring-2 focus-visible:ring-brand';

type WalletRead<T> = { status: 'loading' | 'failed' } | { status: 'ready'; data: T };

function useWalletRead<T>(enabled: boolean, load: (signal: AbortSignal) => Promise<T>) {
  const [result, setResult] = useState<WalletRead<T>>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const request = useRef<AbortController | null>(null);
  const reload = () => {
    request.current?.abort();
    setResult({ status: 'loading' });
    setVersion(previous => previous + 1);
  };
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    request.current = controller;
    void load(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ status: 'ready', data });
    }, () => {
      if (!controller.signal.aborted) setResult({ status: 'failed' });
    });
    return () => controller.abort();
  }, [enabled, load, version]);
  return { data: result.status === 'ready' ? result.data : null, status: result.status, reload };
}

function settlementStatus(status: string) {
  switch (status) {
    case 'pending': return 'در انتظار بررسی';
    case 'approved': return 'تأیید شد، در انتظار واریز';
    case 'processing': return 'واریز در حال پردازش';
    case 'rejected': return 'رد شد';
    case 'transfer_confirmed':
    case 'completed': return 'واریز شد';
    default: return 'وضعیت نامشخص';
  }
}

function settlementDate(date?: string) {
  return date && Number.isFinite(Date.parse(date)) ? new Date(date).toLocaleDateString('fa-IR') : undefined;
}

type WalletProps = { onSubscription?: () => void };
export const SellerWalletTab: React.FC<WalletProps> = ({ onSubscription }) => {
  const { currentStore } = useStore();
  return <SellerWalletContent onSubscription={onSubscription} key={`${currentStore.id}:${currentStore.slug}`} />;
};

const SellerWalletContent: React.FC<WalletProps> = ({ onSubscription }) => {
  const {
    currentStore,
    stores,
    orders,
    payoutRequests: localPayoutRequests,
    requestPayout,
    formatPrice,
    toPersianDigits,
  } = useStore();
  const { success, error } = useToast();
  const [shabaNumber, setShabaNumber] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [submitting, setSubmitting] = useState<'withdrawal' | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [submitted, setSubmitted] = useState(false);
  const [withdrawalError, setWithdrawalError] = useState('');
  const [withdrawalUnconfirmed, setWithdrawalUnconfirmed] = useState(false);
  const [statementRefresh, setStatementRefresh] = useState(0);
  const [breakdownType, setBreakdownType] = useState<'pending' | 'reserved' | 'transferred' | null>(null);
  const shabaId = useId();
  const amountId = useId();
  const breakdownTitleId = useId();
  const mockMode = isMockMode();
  const { id: storeId, slug } = currentStore;
  const readLive = !mockMode && !!storeId && !!slug;
  const balance = useWalletRead(readLive, useCallback(async signal => {
    const result = await storeApi.getOwnedBalance(slug, { signal });
    if (result?.storeId !== storeId || !Number.isSafeInteger(result.availableAmount)) throw new Error('Invalid wallet balance');
    return result;
  }, [slug, storeId]));
  const breakdown = useWalletRead(readLive, useCallback(async signal => {
    const result = await storeApi.getWalletBreakdown(slug, { signal });
    if (result?.storeId !== storeId || !Number.isSafeInteger(result.pendingProfit)) throw new Error('Invalid wallet breakdown');
    return result;
  }, [slug, storeId]));
  const payoutHistory = useWalletRead(readLive, useCallback(async signal => {
    const result = await storeApi.getPayouts(slug, { signal });
    if (result.some(payout => payout.storeId !== storeId)) throw new Error('Invalid store payout');
    return result;
  }, [slug, storeId]));
  const earlyHistory = useWalletRead(readLive, useCallback(async signal => {
    const result = await storeApi.getEarlyWithdrawals(slug, { signal });
    if (result.some(withdrawal => withdrawal.storeId !== storeId)) throw new Error('Invalid store withdrawal');
    return result;
  }, [slug, storeId]));
  const serverOrders = useWalletRead(readLive, useCallback(signal => storeApi.getStoreOrders(slug, { signal }), [slug]));
  const serverBalance = balance.data;
  const walletBreakdown = breakdown.data;
  const breakdownLoaded = mockMode || walletBreakdown !== null;
  const breakdownFailed = breakdown.status === 'failed';
  // No invented floor: when the platform has not published a minimum,
  // say so instead of printing a fallback number as fact.
  const minimumKnown = mockMode || walletBreakdown?.settlementSettings?.earlyWithdrawalMinimumToman !== undefined;
  const minimum = mockMode ? 500000 : (walletBreakdown?.settlementSettings?.earlyWithdrawalMinimumToman ?? Number.POSITIVE_INFINITY);
  const earlyWithdrawalFeePct = walletBreakdown?.settlementSettings?.earlyWithdrawalFeePct;
  const balanceLoadFailed = balance.status === 'failed';
  const balanceLoaded = mockMode || serverBalance !== null;
  const earlyWithdrawals = earlyHistory.data ?? [];

  const storeOrders = (Array.isArray(serverOrders.data) ? serverOrders.data : orders).filter(order => order.storeId === storeId);
  const mockPayouts = localPayoutRequests.filter(payout => payout.storeId === storeId);

  const releasedOrders = storeOrders.filter((o) => o.profitReleased);
  const releasedProfit = releasedOrders.reduce((sum, o) => sum + (o.dropshipperProfit || 0), 0);
  const totalApprovedPayouts = mockPayouts.filter((p) => p.status === 'approved').reduce((sum, p) => sum + p.amount, 0);

  // Fallback calculations for mock mode (strictly based on bonusStatus === 'released')
  const referredStores = stores.filter((s) => s.referrerSellerId === currentStore.id);
  const mockReleasedBonus = referredStores.filter((s) => (s as any).bonusStatus === 'released').length * 100000;
  const mockLockedBonus = referredStores.filter((s) => (s as any).bonusStatus === 'locked' || (s as any).bonusStatus === undefined).length * 100000;
  const mockAvailable = Math.max(0, releasedProfit + mockReleasedBonus - totalApprovedPayouts);

  const availableBalance = serverBalance?.availableAmount ?? (mockMode ? mockAvailable : 0);
  const releasedBonusTotal = serverBalance?.bonusAvailable ?? (mockMode ? mockReleasedBonus : null);
  const lockedBonusTotal = serverBalance?.bonusLocked ?? (mockMode ? mockLockedBonus : null);
  const referralCommissionEarned = serverBalance?.referralCommissionEarned ?? 0;

  // Orders awaiting customer delivery confirmation or pending review
  const pendingOrders = storeOrders.filter(order => !order.profitReleased && !['cancelled', 'returned', 'refunded'].includes(order.status) &&
    (order.paymentStatus === 'paid' || (mockMode && order.paymentStatus == null)));
  const pendingBalance = walletBreakdown?.pendingProfit ?? pendingOrders.reduce((sum, order) => sum + (order.dropshipperProfit || 0), 0);

  const pendingPayouts = mockMode
    ? mockPayouts.filter(payout => payout.status === 'pending').map(payout => ({ ...payout, createdAt: undefined }))
    : (payoutHistory.data ?? []).filter(payout => ['pending', 'approved', 'processing'].includes(payout.status));
  const transferredPayouts = (payoutHistory.data ?? []).filter(payout => ['transfer_confirmed', 'completed'].includes(payout.status));
  const reservedBalance = serverBalance?.unsettledAmount ?? (mockMode ? pendingPayouts.reduce((sum, payout) => sum + payout.amount, 0) : null);
  const hasWithdrawalForm = balanceLoaded && breakdownLoaded && availableBalance >= minimum;
  const draftAmount = Number(withdrawAmount);
  // Settlement truncates a basis-point calculation to a whole toman.
  const estimatedFee = !mockMode && earlyWithdrawalFeePct != null && Number.isFinite(earlyWithdrawalFeePct)
    && Number.isSafeInteger(draftAmount) && draftAmount >= minimum && (withdrawalUnconfirmed || draftAmount <= availableBalance)
    ? Number(BigInt(draftAmount) * BigInt(Math.round(earlyWithdrawalFeePct * 100)) / 10000n) : null;

  const releaseText = ({ returnWindowDaysLeft: days }: { returnWindowDaysLeft?: unknown }): { text: string; urgent: boolean } => {
    if (typeof days !== 'number') return { text: 'زمان آزادسازی هنوز مشخص نیست', urgent: false };
    if (days > 0) return { text: `${toPersianDigits(days)} روز تا پایان مهلت مرجوعی`, urgent: days <= 2 };
    return { text: 'مهلت مرجوعی پایان یافته؛ در انتظار آزادسازی', urgent: false };
  };

  const submitLiveWithdrawal = async (amount: number) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting('withdrawal');
    setWithdrawalError('');
    setSubmitted(false);
    try {
      await storeApi.requestEarlyWithdrawal(slug, amount, shabaNumber, storeId);
      if (!mounted.current) return;
      setWithdrawalUnconfirmed(false);
      setSubmitted(true);
      setWithdrawAmount('');
      balance.reload();
      breakdown.reload();
      payoutHistory.reload();
      earlyHistory.reload();
      setStatementRefresh(value => value + 1);
    } catch (cause) {
      if (!mounted.current) return;
      const unknown = financeOutcomeUnknown(cause);
      setWithdrawalUnconfirmed(unknown);
      setWithdrawalError(unknown ? 'نتیجهٔ ثبت درخواست برداشت هنوز مشخص نیست.' : (cause as ApiError).message);
      if (unknown) {
        balance.reload();
        breakdown.reload();
        earlyHistory.reload();
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setSubmitting(null);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current || !hasWithdrawalForm || withdrawalUnconfirmed) return;
    setWithdrawalError('');
    setSubmitted(false);
    if (!isValidIranianSheba(shabaNumber)) {
      setWithdrawalError('این شماره شبا درست نیست؛ باید با IR شروع شود و ۲۴ رقم معتبر داشته باشد.');
      return;
    }
    const amountNum = draftAmount;
    if (!Number.isSafeInteger(amountNum) || amountNum <= 0) {
      setWithdrawalError('مبلغ برداشت را به‌صورت عدد صحیح و مثبت وارد کن.');
      return;
    }
    if (amountNum < minimum) {
      const label = mockMode ? 'حداقل مبلغ قابل برداشت' : 'حداقل مبلغ برداشت زودهنگام';
      setWithdrawalError(`${label} ${formatPrice(minimum)} تومان است.`);
      return;
    }
    if (amountNum > availableBalance) {
      setWithdrawalError('این مبلغ از پول آماده برداشتت بیشتر است.');
      return;
    }
    if (!mockMode) {
      await submitLiveWithdrawal(amountNum);
      return;
    }

    if (requestPayout(storeId, amountNum, shabaNumber, 'بانک نمونه')) {
      setSubmitted(true);
      setWithdrawAmount('');
      success('درخواست برداشت آزمایشی ثبت شد.');
    }
  };

  const closeBreakdown = () => setBreakdownType(null);
  const breakdownTitle = breakdownType === 'pending' ? 'سفارش‌هایی که سودشان هنوز آزاد نشده' :
    breakdownType === 'transferred' ? 'واریزهای تأییدشدهٔ اخیر' : 'درخواست‌های واریز در جریان';
  const displayedPayouts = breakdownType === 'transferred' ? transferredPayouts : pendingPayouts;

  return (
    <div className="space-y-4 pb-6 sm:space-y-5">
      <SupplierSectionHeading title="کیف پول" description="موجودی آمادهٔ برداشت، وضعیت واریزها و گردش حساب فروشگاهت را ببین." icon={<Wallet />} help="موجودی قابل برداشت سود آزادشدهٔ توست. سود در راه بعد از پایان مهلت مرجوعی هر سفارش آزاد می‌شود. درخواست برداشت را از همین بخش ثبت می‌کنی." />

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <section className="min-w-0 rounded-2xl border border-brand-border bg-brand-bg p-5 text-slate-900 shadow-sm sm:p-6">
          <h3 className="flex items-center text-sm font-bold text-brand-deep">
            {balanceLoaded && availableBalance < 0 ? 'موجودی کیف پولت منفی است' : 'پولی که همین حالا می‌توانی برداشت کنی'}
            {balanceLoaded && availableBalance < 0 && (
              <HelpExplainer title="موجودی منفی یعنی چه؟" text="موجودی منفی یعنی هزینهٔ مرجوعی یا کارمزد از سود آزادشده‌ات بیشتر شده و به پلتفرم بدهکار هستی. تا وقتی موجودی مثبت نشود درخواست برداشت ثبت نمی‌شود؛ سود فروش‌های بعدی اول همین بدهی را کم می‌کند." />
            )}
          </h3>
          {balanceLoaded ? (
            <strong className="mt-2 block break-words text-3xl font-black tabular-nums sm:text-4xl"><bdi dir="ltr">{formatPrice(availableBalance)}</bdi> <span className="text-base font-bold text-slate-600">تومان</span></strong>
          ) : <p className="mt-2 text-sm text-slate-600">{balanceLoadFailed ? 'دریافت موجودی انجام نشد.' : 'در حال دریافت موجودی…'}</p>}
          <p className="mt-2 text-xs leading-6 text-slate-600">سود پس از بررسی وضعیت سفارش و پایان مهلت مرجوعی همان سفارش آزاد می‌شود.</p>
          {balanceLoaded && availableBalance < 0 && <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm leading-7 text-amber-800">
            فعلاً برداشت ممکن نیست؛ سود فروش‌های بعدی اول همین بدهی را کم می‌کند.
          </p>}

          <div className="mt-3 divide-y divide-brand-border border-t border-brand-border text-sm">
            <button type="button" aria-haspopup="dialog" onClick={() => setBreakdownType('pending')} className={walletStatusClass}>
              <span className="flex items-center gap-2 text-slate-600"><Eye aria-hidden="true" className="size-4 shrink-0" />در انتظار آزادسازی{!walletBreakdown && ' (برآورد محلی)'}</span>
              {(walletBreakdown || mockMode || serverOrders.status === 'ready') && <strong className="tabular-nums">{formatPrice(pendingBalance)} تومان</strong>}
            </button>
            <button type="button" aria-haspopup="dialog" onClick={() => setBreakdownType('reserved')} className={walletStatusClass}>
              <span className="flex items-center gap-2 text-slate-600"><Eye aria-hidden="true" className="size-4 shrink-0" />درخواست‌شده برای واریز</span>
              {reservedBalance !== null && <strong className="tabular-nums">{formatPrice(reservedBalance)} تومان</strong>}
            </button>
            {!mockMode && <button type="button" aria-haspopup="dialog" onClick={() => setBreakdownType('transferred')} className={walletStatusClass}>
              <span className="flex items-center gap-2 text-slate-600"><Eye aria-hidden="true" className="size-4 shrink-0" />واریزشده‌های اخیر</span>
              {payoutHistory.status === 'ready' && <strong className="tabular-nums">{formatPrice(transferredPayouts.reduce((sum, payout) => sum + payout.amount, 0))} تومان</strong>}
            </button>}
          </div>

          {(releasedBonusTotal !== null || lockedBonusTotal !== null) && <details className="mt-2 border-t border-brand-border pt-2">
            <summary className={summaryClass + ' focus-visible:ring-brand'}>جزئیات هدیه‌ها</summary>
            <dl className="divide-y divide-brand-border text-sm">
                <div className="flex flex-wrap justify-between gap-x-3 px-2 py-2">
                  <dt className="text-slate-600">هدیه‌های آماده برداشت</dt>
                  {releasedBonusTotal !== null && <dd className="font-bold tabular-nums">{formatPrice(releasedBonusTotal)} تومان</dd>}
                  {referralCommissionEarned > 0 && <dd className="w-full text-xs leading-6 text-slate-600">{formatPrice(referralCommissionEarned)} تومان پاداش دعوت از همکار</dd>}
                </div>
                <div className="flex flex-wrap justify-between gap-x-3 px-2 py-2">
                  <dt className="text-slate-600">هدیه‌های قفل‌شده</dt>
                  {lockedBonusTotal !== null && <dd className="font-bold tabular-nums">{formatPrice(lockedBonusTotal)} تومان</dd>}
                  {lockedBonusTotal !== null && lockedBonusTotal > 0 && <dd className="w-full text-xs leading-6 text-slate-600">هدیه با اولین فروش فروشگاهی که دعوت کرده‌ای آزاد می‌شود.</dd>}
                </div>
            </dl>
          </details>}
        </section>

        <section className={panelClass}>
          <h3 className="flex items-center gap-2 text-base font-extrabold text-[var(--ui-ink)]"><ArrowDownToLine aria-hidden="true" className="size-4 text-brand-deep" strokeWidth={1.5} /> برداشت پول به حساب بانکی‌ات</h3>
          {breakdownFailed && <div role="status" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
            <p>دریافت تنظیمات برداشت انجام نشد.</p>
            <button type="button" onClick={breakdown.reload} className={retryClass}>دریافت دوبارهٔ تنظیمات</button>
          </div>}
          {(!balanceLoaded || !breakdownLoaded) && !balanceLoadFailed && !breakdownFailed && (
            <p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">در حال دریافت موجودی…</p>
          )}
          {balanceLoadFailed && <div role="status" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
            <p>برای بررسی امکان برداشت، موجودی کیف پول لازم است.</p>
            <button type="button" onClick={balance.reload} className={retryClass}>دریافت دوبارهٔ موجودی</button>
          </div>}
          {balanceLoaded && breakdownLoaded && availableBalance < minimum && !withdrawalUnconfirmed && (
            <p className="rounded-xl bg-slate-50 p-3 text-sm leading-7 text-slate-700">
              {availableBalance < 0
                ? <>موجودی کیف پولت منفی است (<bdi dir="ltr">{formatPrice(availableBalance)}</bdi> تومان) و برداشت فعلاً ممکن نیست.</>
                : <>موجودی قابل برداشتت <bdi dir="ltr">{formatPrice(availableBalance)}</bdi> تومان است. {minimumKnown
                  ? <>حداقل مبلغ برداشت زودهنگام {formatPrice(minimum)} تومان است؛ برداشت زودهنگام فعلاً ممکن نیست.</>
                  : 'حداقل مبلغ برداشت زودهنگام هنوز از سمت پلتفرم اعلام نشده است.'}</>}
            </p>
          )}

          {submitted && <p role="status" className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
            <CheckCircle2 aria-hidden="true" className="size-4" strokeWidth={1.5} /> درخواست برداشت ثبت شد و در انتظار بررسی است.
          </p>}

          {(hasWithdrawalForm || withdrawalUnconfirmed) && (
            <form onSubmit={handleWithdraw} className="space-y-3">
              <div className="space-y-1">
                <label htmlFor={shabaId} className="block text-sm font-bold text-slate-700">شماره شبای حسابت</label>
                <input
                  id={shabaId}
                  type="text"
                  name="shaba"
                  value={shabaNumber}
                  onChange={(e) => { setShabaNumber(e.target.value); setWithdrawalError(''); }}
                  placeholder="IRxxxxxxxxxxxxxxxxxxxxxxxx"
                  aria-describedby={shabaId + '-help'}
                  className={fieldClass + ' font-mono tracking-wider'}
                  dir="ltr"
                  readOnly={submitting !== null || withdrawalUnconfirmed}
                  required
                />
                <p id={shabaId + '-help'} className="text-xs leading-6 text-slate-600"><bdi dir="ltr">IR</bdi> و ۲۴ رقم شبا را وارد کن. اعتبارسنجی شبا، ساختار و رقم کنترلی شماره را بررسی می‌کند.</p>
                <div className="flex flex-wrap items-start justify-between gap-x-3 text-xs leading-6 text-slate-600">
                  {currentStore.ownerName ? <span>به نام مالک فروشگاه ({currentStore.ownerName})</span> : <span>نام مالک فروشگاه ثبت نشده است</span>}
                  <span className="flex items-center gap-1 font-bold text-emerald-700"><ShieldCheck aria-hidden="true" className="size-3.5" strokeWidth={1.5} /> درستی شبا را بررسی می‌کنیم</span>
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor={amountId} className="block text-sm font-bold text-slate-700">مبلغ برداشت (تومان)</label>
                <input
                  id={amountId}
                  type="number"
                  inputMode="numeric"
                  name="amount"
                  min={minimum}
                  max={availableBalance}
                  value={withdrawAmount}
                  onChange={(e) => { setWithdrawAmount(e.target.value); setWithdrawalError(''); }}
                  aria-describedby={amountId + '-help'}
                  className={fieldClass + ' font-bold tabular-nums'}
                  readOnly={submitting !== null || withdrawalUnconfirmed}
                  required
                />
                <p id={amountId + '-help'} className="text-xs leading-6 text-slate-600">
                  {mockMode
                    ? 'کمترین برداشت: ' + formatPrice(minimum) + ' تومان'
                    : 'حداقل مبلغ برداشت زودهنگام: ' + formatPrice(minimum) + ' تومان (' + (earlyWithdrawalFeePct != null ? 'کارمزد ' + toPersianDigits(earlyWithdrawalFeePct) + '٪' : 'کارمزد طبق تنظیمات مدیر') + ')'}
                </p>
                {!withdrawalUnconfirmed && (
                  <button type="button" disabled={submitting !== null} onClick={() => { setWithdrawAmount(String(availableBalance)); setWithdrawalError(''); }} className="min-h-11 rounded-xl bg-brand-soft px-3 text-sm font-bold text-brand-deep hover:bg-brand-border focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">
                    برداشت همه موجودی ({formatPrice(availableBalance)} تومان)
                  </button>
                )}
                {estimatedFee !== null && earlyWithdrawalFeePct != null && (
                  <p className="text-xs leading-6 text-slate-700">
                    کارمزد برداشت زودهنگام ({toPersianDigits(earlyWithdrawalFeePct)}٪): {formatPrice(estimatedFee)} تومان
                    <br />مبلغ خالص دریافتی: {formatPrice(draftAmount - estimatedFee)} تومان
                  </p>
                )}
              </div>

              {withdrawalError && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-sm leading-6 text-rose-800">
                <p>{withdrawalError}</p>
                {withdrawalUnconfirmed && <p>سوابق برداشت را بررسی کن یا همین مبلغ و شبا را برای دریافت نتیجه دوباره بفرست.</p>}
              </div>}
              <button type={withdrawalUnconfirmed ? 'button' : 'submit'} disabled={submitting !== null}
                onClick={withdrawalUnconfirmed ? () => void submitLiveWithdrawal(draftAmount) : undefined}
                className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white hover:bg-[var(--ui-accent-dark)] focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50">
                {submitting === 'withdrawal' ? 'در حال ثبت درخواست…' : withdrawalUnconfirmed ? 'پیگیری همین درخواست' : 'ثبت درخواست برداشت'}
              </button>
            </form>
          )}
        </section>
      </div>

      {breakdownType && (
        <SupplierDialog titleId={breakdownTitleId} onDismiss={closeBreakdown}>
          <SupplierDialogHeading id={breakdownTitleId} title={breakdownTitle} onClose={closeBreakdown} />
          {breakdownType === 'pending' ? (
            !mockMode && serverOrders.status !== 'ready' ? (
              <SupplierResourceState loading={serverOrders.status === 'loading'} error="دریافت وضعیت سفارش‌ها انجام نشد." retry={serverOrders.reload} />
            ) : pendingOrders.length === 0 ? (
              <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">در فهرست سفارش‌های اخیر، موردی در انتظار آزاد شدن سود دیده نشد.</p>
            ) : (
              <ul className="space-y-2">
                {pendingOrders.map(order => {
                  const release = releaseText(order as typeof order & { returnWindowDaysLeft?: unknown });
                  return (
                    <li key={order.id} className="space-y-1 rounded-xl bg-[var(--ui-tint)] p-3">
                      <div className="flex flex-wrap justify-between gap-x-3 text-sm font-bold text-slate-800">
                        <span>سفارش <bdi dir="ltr" className="break-all">{order.orderNumber}</bdi></span>
                        <span className="text-emerald-700">{formatPrice(order.dropshipperProfit || 0)} تومان</span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-x-3 text-xs leading-6 text-slate-600">
                        <time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleDateString('fa-IR')}</time>
                        <span className={release.urgent ? 'font-bold text-rose-700' : 'font-bold text-amber-800'}>{release.text}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          ) : !mockMode && payoutHistory.status !== 'ready' ? (
            <SupplierResourceState loading={payoutHistory.status === 'loading'} error="دریافت وضعیت واریزها انجام نشد." retry={payoutHistory.reload} />
          ) : displayedPayouts.length === 0 ? (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">در فهرست واریزهای اخیر، موردی با این وضعیت دیده نشد.</p>
          ) : (
            <ul className="space-y-2">
              {displayedPayouts.map(payout => {
                const date = payout.requestDate || settlementDate(payout.createdAt);
                return (
                  <li key={payout.id} className="space-y-1 rounded-xl bg-[var(--ui-tint)] p-3">
                    <div className="flex flex-wrap justify-between gap-x-3 text-sm font-bold text-slate-800">
                      <span>درخواست واریز</span>
                      <span className="text-brand-deep">{formatPrice(payout.amount)} تومان</span>
                    </div>
                    <div className="flex flex-wrap justify-between gap-x-3 text-xs leading-6 text-slate-600">
                      {date && <span>تاریخ درخواست: {date}</span>}
                      <span className="font-bold text-brand-deep">{settlementStatus(payout.status)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </SupplierDialog>
      )}

      {!mockMode && (
        <section className={panelClass} aria-labelledby="seller-early-withdrawals">
          <h3 id="seller-early-withdrawals" className="text-base font-extrabold text-[var(--ui-ink)]">برداشت‌های زودهنگام</h3>
          {earlyHistory.status === 'ready' && earlyWithdrawals.length === 0 && <p className="text-sm text-slate-600">هنوز برداشت زودهنگامی ثبت نشده است.</p>}
          {earlyHistory.status !== 'ready' && <SupplierResourceState loading={earlyHistory.status === 'loading'} error="دریافت سوابق برداشت زودهنگام انجام نشد." retry={earlyHistory.reload} />}
          {earlyWithdrawals.length > 0 && <ul className="divide-y divide-slate-100">
            {earlyWithdrawals.map(withdrawal => {
              const payout = payoutHistory.data?.find(item => item.id === withdrawal.payoutRequestId);
              let status = settlementStatus(withdrawal.status);
              if (withdrawal.status === 'approved') status = payout ? settlementStatus(payout.status) : 'تأیید شد';
              const date = settlementDate(withdrawal.createdAt);
              return (
                <li key={withdrawal.id} className="space-y-1 py-3 text-sm first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <span className="text-slate-600">{formatPrice(withdrawal.grossAmount)} تومان (کارمزد {formatPrice(withdrawal.feeAmount)}، خالص {formatPrice(withdrawal.netAmount)})</span>
                    <span className="rounded-xl bg-brand-soft px-2 py-1 text-xs font-bold text-brand-deep">{status}</span>
                  </div>
                  {date && <time dateTime={withdrawal.createdAt} className="text-xs text-slate-600">{date}</time>}
                  {withdrawal.status === 'rejected' && withdrawal.rejectionReason && <p className="text-xs text-rose-800">{withdrawal.rejectionReason}</p>}
                </li>
              );
            })}
          </ul>}
        </section>
      )}

      {!mockMode && currentStore?.slug && currentStore.id && (
        <AccountStatement key={currentStore.id} role="seller" slug={currentStore.slug} storeId={currentStore.id} refresh={statementRefresh} />
      )}

      {!mockMode && breakdownLoaded && walletBreakdown && (
        <details className={panelClass}>
          <summary className={summaryClass + ' text-[var(--ui-ink)] focus-visible:ring-brand'}>تفکیک موجودی کیف پول</summary>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <div className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-600">سود سفارش‌های در راه</dt><dd className="font-bold text-slate-800">{formatPrice(walletBreakdown.pendingProfit)} تومان</dd></div>
            <div className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-600">سود آزادشده</dt><dd className="font-bold text-slate-800">{formatPrice(walletBreakdown.releasedProfit)} تومان</dd></div>
            <div className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-600">برداشت‌های زودهنگام در انتظار</dt><dd className="font-bold text-slate-800">{formatPrice(walletBreakdown.pendingEarlyGross)} تومان</dd></div>
            {walletBreakdown.settlementSettings?.settlementDay != null && (
              <div className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-600">روز تسویه ماهانه</dt><dd className="font-bold text-slate-800">{toPersianDigits(walletBreakdown.settlementSettings.settlementDay)}م هر ماه</dd></div>
            )}
          </dl>
        </details>
      )}

      {showPaidSellerPlans && onSubscription && <section className={panelClass}>
        <h3 className="flex items-center gap-2 font-bold text-brand-deep"><Crown size={18} aria-hidden="true" />اشتراک حساب</h3>
        <p className="text-sm leading-7 text-slate-600">طرح، مدت و مبلغ تمدید را پیش از برداشت از کیف پول همین فروشگاه بررسی کن.</p>
        <button type="button" className="min-h-11 rounded-xl border border-brand-border px-3 text-sm font-bold text-brand-deep hover:bg-brand-soft" disabled={submitting !== null || withdrawalUnconfirmed} onClick={onSubscription}>مدیریت اشتراک</button>
      </section>}
    </div>
  );
};
