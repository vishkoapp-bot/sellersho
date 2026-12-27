import { useState, type ReactNode } from 'react';
import {
  Check, ChevronLeft, Lock, Package, Percent, TriangleAlert,
} from 'lucide-react';
import { SellerActivity } from './SellerActivity';
import { useStore } from '../../context/StoreContext';
import { isMockMode } from '../../services/apiClient';
import { recordStoreLinkShared, shareStoreLink } from '../../services/storeLinkShare';
import { SellerCatalogStatus, SellerStoreShare } from './SellerCatalogStatus';
import type { SellerDashboardTab } from '../../utils/routing';
import { HelpExplainer } from '../common/HelpExplainer';
import type { SellerWorkFilter } from './SellerNavigation';
import { useSellerGoalSignals } from './useSellerGoalSignals';
import { suggestedNextStep, type RoadmapStepId } from './sellerGoalRoadmap';

interface Props {
  onWork?: (work?: { slug: string; count: number }) => void;
  onNavigateTab: (tab: string, work?: SellerWorkFilter, options?: { flow?: 'add' }) => void;
  sectionHref: (tab: SellerDashboardTab, work?: SellerWorkFilter) => string;
  storefrontHref?: string;
}

const primaryCta = 'flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-base font-extrabold text-white hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60';
const ghostCta = 'flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-brand-border bg-white px-4 py-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand';
const cardClass = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';

function SellerShortcut({ tab, work, onNavigateTab, sectionHref, children, className }: {
  tab: SellerDashboardTab;
  work?: SellerWorkFilter;
  onNavigateTab: Props['onNavigateTab'];
  sectionHref: Props['sectionHref'];
  children: ReactNode;
  className?: string;
}) {
  return (
    <a href={sectionHref(tab, work)} className={className} onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onNavigateTab(tab, work);
    }}>{children}</a>
  );
}

function Amount({ value, formatPrice }: { value?: number | null; formatPrice: (value: number) => string }) {
  if (value === undefined) return <div className="h-5 w-20 rounded bg-slate-100 motion-safe:animate-pulse" aria-label="در حال بارگذاری مبلغ" />;
  if (value === null) return <p className="text-[11px] text-rose-800">بارگذاری مبلغ انجام نشد.</p>;
  return <div className="break-words text-sm font-extrabold tabular-nums text-slate-900 sm:text-base"><bdi dir="ltr">{formatPrice(value)}</bdi> <span className="text-[10px] font-normal text-slate-500">تومان</span></div>;
}

const stepCopy: Record<RoadmapStepId, { title: string; detail: string; cta: string }> = {
  store: { title: 'ساخت فروشگاه', detail: 'نام و آدرس فروشگاهت ثبت شد.', cta: 'ساخت فروشگاه' },
  product: { title: 'افزودن اولین محصول', detail: 'از کالاهای آمادهٔ سلرشو انتخاب کن؛ خرید و انبار با ماست.', cta: 'افزودن اولین محصول' },
  margin: { title: 'تنظیم سود تو', detail: 'سود هر کالا داخل مراحل افزودن کالا تنظیم می‌شود؛ روی کارت کالا می‌بینی‌اش.', cta: 'بررسی کالاها و سود' },
  share: { title: 'اشتراک‌گذاری لینک فروشگاه', detail: 'لینکت را بفرست و اولین سفارش را بگیر.', cta: 'اشتراک‌گذاری لینک فروشگاه' },
};

export function SellerOverviewTab({ onWork, onNavigateTab, sectionHref, storefrontHref }: Props) {
  const { currentStore, formatPrice, toPersianDigits } = useStore();
  const goal = useSellerGoalSignals(onWork);
  const { signals, roadmap, counts } = goal;
  const [shareMessage, setShareMessage] = useState('');
  const mockMode = isMockMode();

  const shareStore = async () => {
    if (!storefrontHref) return;
    const url = new URL(storefrontHref, window.location.origin).href;
    const outcome = await shareStoreLink(currentStore?.slug, url);
    if (outcome.recorded) goal.markShared();
    setShareMessage(outcome.message);
  };

  const confirmSent = shareMessage.includes("کپی شد") && <button type="button" className={ghostCta} onClick={async () => {
    if (currentStore.slug && await recordStoreLinkShared(currentStore.slug)) { goal.markShared(); setShareMessage("اشتراک لینک ثبت شد."); }
    else setShareMessage("لینک کپی شد، اما تأیید ارسال ثبت نشد. تنظیمات حریم خصوصی و اتصال را بررسی کن.");
  }}>لینک را برای مشتری فرستادم</button>;
  const stepAction = (step: RoadmapStepId) => {
    if (step === 'store') onNavigateTab('store-setup');
    else if (step === 'product') onNavigateTab('catalog', undefined, { flow: 'add' });
    else if (step === 'margin') onNavigateTab('catalog', (signals.attentionCount ?? 0) > 0 ? 'attention' : undefined);
    else void shareStore();
  };

  const signalsBanner = (goal.signalsFailed || goal.work?.failed) && (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
      <p className="min-w-0 flex-1 font-bold leading-7">
        بعضی آمار فروشگاه دریافت نشد. برای بررسی سفارش‌ها و کالاها دوباره تلاش کن.
      </p>
      <button type="button" onClick={goal.retry}
        className="min-h-11 rounded-xl border border-rose-200 bg-white px-3 font-bold focus-visible:outline-2 focus-visible:outline-brand">
        تلاش دوباره
      </button>
    </div>
  );

  const contractBanner = signals.contractPending && (
    <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-800" aria-label="قرارداد همکاری">
      <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
      <p className="min-w-0 flex-1 text-sm font-bold leading-7">قدم صفر: قرارداد همکاری را تأیید کن تا فروشگاهت بدون وقفه کار کند.</p>
      <SellerShortcut tab="store-setup" onNavigateTab={onNavigateTab} sectionHref={sectionHref}
        className="inline-flex min-h-11 items-center rounded-xl border border-amber-200 bg-white px-3 text-sm font-bold text-amber-800 focus-visible:outline-2 focus-visible:outline-brand">
        دیدن قرارداد
      </SellerShortcut>
    </section>
  );

  // A failed setup-signals read leaves hasOrders unknown; a store that
  // already has products must not fall back to the setup view on that
  // failure alone — it keeps the active home, with the error banner.
  const setupUnknownWithProducts = goal.setupFailed && signals.selectedCount > 0;
  if (!roadmap.complete && !setupUnknownWithProducts && !signals.orderFollowUp) {
    const next = roadmap.nextStep ?? 'product';
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4">
        {signalsBanner}
        {contractBanner}
        <section aria-labelledby="seller-roadmap-title">
          <h2 id="seller-roadmap-title" className="flex items-center gap-1 text-xl font-black leading-9 text-slate-900">
            سلام{currentStore?.name ? <>، <bdi>{currentStore.name}</bdi></> : ''}؛ فروشگاهت را در ۴ قدم راه بینداز
            <HelpExplainer title="نقشهٔ راه فروشگاه" text="این چهار قدم از دادهٔ واقعی فروشگاهت خوانده می‌شود: ساخت فروشگاه، افزودن اولین محصول، تنظیم سود داخل همان فلو افزودن، و اشتراک‌گذاری لینک. وقتی هر چهار قدم تمام شود، این صفحه به نمای فروش و سفارش‌ها تبدیل می‌شود." />
          </h2>
          <p className="mt-1 text-sm leading-7 text-slate-600">
            هر قدم را که تمام کنی، قدم بعدی خودش جلویت می‌آید. لازم نیست جایی را بگردی.
          </p>
        </section>

        <section className={cardClass} aria-label="پیشرفت راه‌اندازی">
          <p className="text-sm font-extrabold text-slate-900">
            پیشرفت راه‌اندازی: {toPersianDigits(roadmap.doneCount)} از {toPersianDigits(roadmap.steps.length)}
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full border border-brand-border bg-brand-bg" role="progressbar"
            aria-valuemin={0} aria-valuemax={roadmap.steps.length} aria-valuenow={roadmap.doneCount}
            aria-label={`پیشرفت راه‌اندازی ${toPersianDigits(roadmap.doneCount)} از ${toPersianDigits(roadmap.steps.length)}`}>
            <div className="h-full rounded-full bg-brand-border" style={{ width: `${(roadmap.doneCount / roadmap.steps.length) * 100}%` }} />
          </div>
          <ol className="mt-2 divide-y divide-slate-100">
            {roadmap.steps.map((step, index) => {
              const lockReason = step.state === 'locked'
                ? step.id === 'margin' ? 'اول یک کالا اضافه کن؛ سودش روی کارت خودش تنظیم می‌شود.'
                  : step.id === 'share' && signals.selectedCount > 0 && signals.publishedCount === 0
                    ? 'کالا داری، اما هنوز هیچ‌کدام منتشرشده و قابل خرید نیست؛ اول مشکل قیمت، موجودی یا نمایش کالا را رفع کن تا لینک فروشگاه چیزی برای فروش داشته باشد.'
                  : step.id === 'share' && signals.selectedCount > 0 && signals.publishedCount === undefined
                    ? 'وضعیت قابل خرید بودن کالاها هنوز مشخص نیست؛ وقتی دریافت شد، این قدم باز می‌شود.'
                  : step.id === 'share' ? 'اول کالا اضافه کن تا فروشگاهت چیزی برای فروش داشته باشد.'
                  : 'بعد از قدم قبلی باز می‌شود.'
                : undefined;
              const stepDetail = step.id === 'margin' && step.state === 'next' && signals.publishedCount === 0
                ? 'کالا انتخاب شده، اما هنوز منتشرشده و قابل خرید نیست؛ مشکل قیمت، موجودی یا نمایش آن را بررسی کن. اگر درصدی وارد نکنی، سود خودکار اعمال می‌شود.'
                : step.id === 'margin' && step.state === 'next' && signals.publishedCount === undefined
                  ? 'وضعیت منتشرشده و قابل خرید بودن کالاها دریافت نشد؛ با «تلاش دوباره» بررسی کن. اگر درصدی وارد نکنی، سود خودکار اعمال می‌شود.'
                  : stepCopy[step.id].detail;
              const inner = <>
                <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-extrabold ${
                  step.state === 'done' ? 'border border-brand-border bg-brand-soft text-brand-deep'
                    : step.state === 'next' ? 'border border-brand-border bg-brand-soft text-brand-deep ring-2 ring-brand-border' : 'bg-slate-100 text-slate-500'}`}>
                  {step.state === 'done' ? <Check className="size-4" /> : step.state === 'locked' ? <Lock className="size-3.5" /> : toPersianDigits(index + 1)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-base font-extrabold ${step.state === 'locked' ? 'text-slate-500' : 'text-slate-900'}`}>
                    {stepCopy[step.id].title}
                    <span className="sr-only">{step.state === 'done' ? ' (انجام شده)' : step.state === 'next' ? ' (قدم بعدی)' : ' (قفل)'}</span>
                  </span>
                  <span className="block text-sm leading-6 text-slate-600">{lockReason ?? stepDetail}</span>
                </span>
                {step.state !== 'locked' && <ChevronLeft aria-hidden="true" className="mt-1 size-5 shrink-0 text-slate-500" />}
              </>;
              return (
                <li key={step.id}>
                  {step.state === 'locked'
                    ? <div className="flex items-start gap-3 py-3" aria-disabled="true">{inner}</div>
                    : <button type="button" onClick={() => stepAction(step.id)}
                        className="flex min-h-11 w-full items-start gap-3 rounded-xl py-3 text-start hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand">
                        {inner}
                      </button>}
                </li>
              );
            })}
          </ol>
        </section>

        <button type="button" className={primaryCta} onClick={() => stepAction(next)}>
          {stepCopy[next].cta}
          <span className="text-xs font-semibold opacity-90">قدم بعدی تو همین است</span>
        </button>
        {(signals.attentionCount ?? 0) > 0 && (
          <button type="button" className={ghostCta} onClick={() => onNavigateTab('catalog', 'attention')}>
            {toPersianDigits(signals.attentionCount ?? 0)} کالا نیازمند رسیدگی است؛ اول آن‌ها را ببین
          </button>
        )}
        <p aria-live="polite" className="text-sm font-bold text-brand-deep empty:hidden">{shareMessage}</p>{confirmSent}
        <SellerShortcut tab="goals" onNavigateTab={onNavigateTab} sectionHref={sectionHref} className={ghostCta}>
          دیدن همهٔ هدف‌ها
        </SellerShortcut>

      </div>
    );
  }

  const suggestion = suggestedNextStep(signals);
  const totalSales = goal.report === null ? null : goal.report?.revenue;
  const orderCount = goal.report?.orders;
  const units = goal.report?.units;
  const suggestionCard = (
    <section className={cardClass + " seller-next"} aria-label="کارهای امروز">
      <p className="inline-flex rounded-full bg-brand-soft px-3 py-1 text-xs font-extrabold text-brand-deep">اولویت امروز</p>
      {suggestion === 'orders-follow-up' && <>
        <h3 id="seller-next-step-title" className="mt-2 text-lg font-black leading-8 text-slate-900">
          {toPersianDigits(signals.orderFollowUp ?? 0)} سفارش نیاز به پیگیری دارد
        </h3>
        <p className="mt-1 text-sm leading-7 text-slate-600">اختلاف تحویل / منتظر تأیید مشتری؛ اول این‌ها را ببین.</p>
        <SellerShortcut tab="orders" work="follow-up" onNavigateTab={onNavigateTab} sectionHref={sectionHref} className={`${primaryCta} mt-3`}>
          دیدن سفارش‌های نیازمند پیگیری
        </SellerShortcut>
      </>}
      {suggestion === 'catalog-attention' && <>
        <h3 id="seller-next-step-title" className="mt-2 text-lg font-black leading-8 text-slate-900">
          {toPersianDigits(signals.attentionCount ?? 0)} کالا نیازمند رسیدگی است
        </h3>
        <p className="mt-1 text-sm leading-7 text-slate-600">مشکل قیمت، موجودی یا نمایش دارند و ممکن است فروخته نشوند.</p>
        <SellerShortcut tab="catalog" work="attention" onNavigateTab={onNavigateTab} sectionHref={sectionHref} className={`${primaryCta} mt-3`}>
          رسیدگی به کالاها
        </SellerShortcut>
      </>}
      {suggestion === 'add-product' && <>
        <h3 id="seller-next-step-title" className="mt-2 text-lg font-black leading-8 text-slate-900">فروشگاهت کالای قابل خرید ندارد</h3>
        <p className="mt-1 text-sm leading-7 text-slate-600">از کالاهای آمادهٔ سلرشو انتخاب کن؛ سودت روی همان کارت تنظیم می‌شود.</p>
        <button type="button" className={`${primaryCta} mt-3`} onClick={() => onNavigateTab('catalog', undefined, { flow: 'add' })}>
          افزودن محصول
        </button>
      </>}
      {suggestion === 'share-link' && <>
        <h3 id="seller-next-step-title" className="mt-2 text-lg font-black leading-8 text-slate-900">لینک فروشگاهت را به اشتراک بگذار</h3>
        <p className="mt-1 text-sm leading-7 text-slate-600">
          {signals.publishedCount !== undefined
            ? `${toPersianDigits(signals.publishedCount)} کالای آمادهٔ فروش داری؛ حالا مشتری لازم است.`
            : 'وضعیت قابل خرید بودن کالاها هنوز مشخص نیست؛ با «تلاش دوباره» بررسی‌اش کن و بعد لینک را به اشتراک بگذار.'}
        </p>
        <button type="button" className={`${primaryCta} mt-3`} onClick={() => void shareStore()}>
          اشتراک‌گذاری لینک فروشگاه
        </button>
      </>}
      {suggestion === 'add-more-products' && <>
        <h3 id="seller-next-step-title" className="mt-2 text-lg font-black leading-8 text-slate-900">کالای بیشتری به فروشگاهت اضافه کن</h3>
        <p className="mt-1 text-sm leading-7 text-slate-600">کالای بیشتر یعنی شانس فروش بیشتر؛ سود هر کالا روی کارت خودش تنظیم می‌شود.</p>
        <button type="button" className={`${primaryCta} mt-3`} onClick={() => onNavigateTab('catalog', undefined, { flow: 'add' })}>
          افزودن محصول
        </button>
      </>}
      <p aria-live="polite" className="mt-2 text-sm font-bold text-brand-deep empty:hidden">{shareMessage}</p>{confirmSent}
    </section>
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      {signalsBanner}
      {contractBanner}
      <section aria-labelledby="seller-active-home-title" className="flex flex-wrap items-center justify-between gap-3">
        <div>
        <h2 id="seller-active-home-title" className="text-xl font-black leading-9 text-slate-900">
          سلام{currentStore?.name ? <>، <bdi>{currentStore.name}</bdi></> : ''}
        </h2>
        <p className="mt-1 text-sm leading-7 text-slate-600">خلاصهٔ عملکرد فروشگاه</p>
        </div>
        {storefrontHref && <div className="min-w-0 max-w-full"><SellerStoreShare href={storefrontHref} onRecorded={goal.markShared} /></div>}
      </section>

      {suggestionCard}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3" aria-label="خلاصهٔ فروش و درآمد">
        <div className={cardClass}>
          <dl>
            <div className="min-w-0">
              <dt className="text-xs font-bold text-slate-600">فروش ۳۰ روز اخیر</dt>
              <dd><Amount value={totalSales} formatPrice={formatPrice} /></dd>
              {orderCount != null && units != null && (
                <dd className="text-xs text-slate-600"><span className="sr-only">۳۰ روز اخیر</span>{toPersianDigits(orderCount)} سفارش · {toPersianDigits(units)} کالا</dd>
              )}
            </div>
          </dl>
        </div>
        <div className={cardClass}>
          <dl>
            <div className="min-w-0">
              <dt className="text-xs font-bold text-slate-600">موجودی قابل برداشت</dt>
              <dd><Amount value={goal.availableBalance} formatPrice={formatPrice} /></dd>
              {(goal.availableBalance ?? 0) < 0 && (
                <dd className="text-xs leading-5 text-amber-800">
                  موجودی منفی یعنی هزینه‌ای مثل مرجوعی یا جریمه از سودت بیشتر شده؛
                  تا وقتی موجودی مثبت نشود درخواست برداشت ثبت نمی‌شود و سود فروش‌های بعدی اول این بدهی را جبران می‌کند.
                </dd>
              )}
            </div>
          </dl>
        </div>
        <div className={cardClass + " col-span-2 lg:col-span-1"}>
          <dl>
            <div className="min-w-0">
              <dt className="text-xs font-bold text-slate-600">سود در راه</dt>
              <dd><Amount value={goal.pendingProfit} formatPrice={formatPrice} /></dd>
              <dd className="text-xs leading-5 text-slate-600">پس از پایان مهلت مرجوعی آزاد می‌شود.</dd>
            </div>
          </dl>
        </div>
      </section>
      {(goal.report === null || goal.availableBalance === null || goal.pendingProfit === null) && (
        <button type="button" onClick={goal.retry}
          className="min-h-11 rounded-xl px-2 text-sm font-bold text-brand-deep underline focus-visible:outline-2 focus-visible:outline-brand">
          تلاش دوباره برای دریافت مبالغ
        </button>
      )}


      {!mockMode && storefrontHref && <SellerActivity key={currentStore.id} navigate={onNavigateTab} />}
      <section className="grid gap-3 md:grid-cols-2" aria-label="محصول‌ها و سود">
        <SellerShortcut tab="catalog" onNavigateTab={onNavigateTab} sectionHref={sectionHref}
          className={`${cardClass} flex items-center gap-3 hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand`}>
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep">
            <Package aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-extrabold text-slate-900">محصول‌های من</span>
            <span className="block text-sm leading-6 text-slate-600">
              {toPersianDigits(signals.selectedCount)} کالا انتخاب‌شده
              {signals.publishedCount !== undefined && <> · {toPersianDigits(signals.publishedCount)} منتشرشده و قابل خرید</>}
              {(signals.attentionCount ?? 0) > 0 && <> · {toPersianDigits(signals.attentionCount ?? 0)} نیازمند رسیدگی</>}
            </span>
          </span>
          <ChevronLeft aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
        </SellerShortcut>
        <SellerShortcut tab="pricing" onNavigateTab={onNavigateTab} sectionHref={sectionHref}
          className={`${cardClass} flex items-center gap-3 hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand`}>
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep">
            <Percent aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-extrabold text-slate-900">سود کالاها</span>
            <span className="block text-sm leading-6 text-slate-600">سود هر کالا را خودت تعیین می‌کنی؛ اگر درصدی وارد نکنی، سود خودکار اعمال می‌شود.</span>
          </span>
          <ChevronLeft aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
        </SellerShortcut>
        <SellerShortcut tab="goals" onNavigateTab={onNavigateTab} sectionHref={sectionHref} className={ghostCta + " md:col-span-2"}>
          دیدن همهٔ هدف‌ها
        </SellerShortcut>
      </section>

      {!mockMode && <SellerCatalogStatus selected={signals.selectedCount} counts={counts}
        onAttention={() => onNavigateTab('catalog', 'attention')} onRetry={goal.retry} />}


    </div>
  );
}
