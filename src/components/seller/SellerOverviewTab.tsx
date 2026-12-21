import { useEffect, useState, type ReactNode } from 'react';
import { Award, BarChart3, Check, ChevronDown, ChevronLeft, DollarSign, ExternalLink, Package, ShoppingBag } from 'lucide-react';
import { storeLogo } from '../storefront/templates/templateContent';
import { useStore } from '../../context/StoreContext';
import { storeApi, type SellerReportResponse } from '../../services/storeApi';
import { isMockMode } from '../../services/apiClient';
import { isUsableContract } from '../../services/contractApi';
import { getSellerWorkCounts } from '../../services/panelWorkApi';
import { countSellerVariantAttention } from '../../services/variantWorkspaceApi';
import type { SellerDashboardTab } from '../../utils/routing';
import { PanelWorkQueue } from '../common/PanelWorkQueue';
import type { SellerWorkFilter } from './SellerNavigation';

interface Props {
  onNavigateTab: (tab: string, work?: SellerWorkFilter) => void;
  sectionHref: (tab: SellerDashboardTab, work?: SellerWorkFilter) => string;
  storefrontHref?: string;
}

const summaryClass = 'flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg font-bold text-slate-800 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden';
const linkClass = 'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand';

function SellerShortcut({ tab, onNavigateTab, sectionHref, children, className = linkClass }: {
  tab: SellerDashboardTab;
  onNavigateTab: Props['onNavigateTab'];
  sectionHref: Props['sectionHref'];
  children: ReactNode;
  className?: string;
}) {
  return (
    <a href={sectionHref(tab)} className={className} onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onNavigateTab(tab);
    }}>{children}</a>
  );
}

function SellerSetupChecklist({ onNavigateTab, sectionHref }: Pick<Props, 'onNavigateTab' | 'sectionHref'>) {
  const { currentStore, platformSettings, toPersianDigits } = useStore();
  const [serverSignedVersion, setServerSignedVersion] = useState<number | null>(null);
  const [serverActiveCount, setServerActiveCount] = useState<number | null>(null);
  useEffect(() => {
    if (!currentStore?.id) return;
    let cancelled = false;
    storeApi.getOwnedStores().then(owned => {
      const mine = owned.find(store => store.id === currentStore.id);
      if (!cancelled && typeof mine?.signedContractVersion === 'number') setServerSignedVersion(mine.signedContractVersion);
    }).catch(() => undefined);
    if (currentStore.slug) {
      storeApi.getStoreBySlug(currentStore.slug).then(store => {
        if (!cancelled && Array.isArray(store.activeProductIds)) setServerActiveCount(store.activeProductIds.length);
      }).catch(() => undefined);
    }
    return () => { cancelled = true; };
  }, [currentStore?.id, currentStore?.slug]);
  if (!currentStore) return null;

  const latest = platformSettings.contracts?.sellerContractVersion ?? 0;
  const published = isUsableContract({ version: latest, text: platformSettings.contracts?.sellerContractText });
  const signed = Math.max(serverSignedVersion ?? 0, currentStore.signedContractVersion ?? 0);
  const steps = [
    ...(published ? [{ done: signed >= latest, title: 'قرارداد همکاری را تأیید کن', detail: 'متن قرارداد را در مشخصات فروشگاه ببین.', tab: 'store-setup' as const, action: 'دیدن قرارداد' }] : []),
    { done: (serverActiveCount ?? currentStore.activeProductIds?.length ?? 0) > 0, title: 'اولین کالا را به ویترین اضافه کن', detail: 'از فهرست کالاها انتخاب کن و «تأیید و ذخیره» را بزن. بعد می‌توانی سود هر کالا را تنظیم کنی.', tab: 'catalog', action: 'انتخاب کالا' },
    { done: !!currentStore.templateId, title: 'ظاهر فروشگاه را انتخاب کن', detail: 'با یک قالب آماده شروع کن و رنگ و بنر را متناسب با فروشگاهت تنظیم کن.', tab: 'template', action: 'انتخاب قالب' },
    { done: !!(currentStore.tagline?.trim() && storeLogo(currentStore)), title: 'شعار و لوگوی فروشگاه را اضافه کن', detail: 'شعار را در مشخصات فروشگاه و لوگو را در ظاهر فروشگاه تنظیم کن. هر دو اختیاری‌اند.', tab: currentStore.tagline?.trim() ? 'template' : 'store-setup', action: currentStore.tagline?.trim() ? 'افزودن لوگو' : 'افزودن شعار' },
  ] as const;
  const [next, ...remaining] = steps.filter(step => !step.done);
  if (!next) return <p className="business-overview-complete"><Check aria-hidden="true" className="size-4 shrink-0" /> راه‌اندازی فروشگاه کامل است</p>;
  const completed = steps.length - remaining.length - 1;

  return (
    <section aria-labelledby="seller-next-title" className="business-overview-next">
      <div className="business-overview-next-header">
        <p className="business-overview-kicker">قدم بعدی راه‌اندازی</p>
        <div className="business-overview-progress" role="img"
          aria-label={`${toPersianDigits(completed)} از ${toPersianDigits(steps.length)} مرحله انجام شده`}>
          {steps.map(step => <span key={step.tab + step.title} data-done={step.done} />)}
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="seller-next-title">{next.title}</h2>
          <p className="business-overview-next-copy">{next.detail}</p>
        </div>
        <SellerShortcut tab={next.tab} onNavigateTab={onNavigateTab} sectionHref={sectionHref}
          className="business-overview-next-action">
          {next.action}<ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
        </SellerShortcut>
      </div>
      {remaining.length > 0 && (
        <details className="group business-overview-next-more">
          <summary className={summaryClass}><ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" /> {toPersianDigits(remaining.length)} کار دیگر برای راه‌اندازی</summary>
          <ul className="divide-y divide-brand-border">
            {remaining.map(step => (
              <li key={step.title} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-sm">{step.title}</span>
                <SellerShortcut tab={step.tab} onNavigateTab={onNavigateTab} sectionHref={sectionHref}>{step.action}</SellerShortcut>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

type OverviewRead<T> = { slug: string; value?: T | null };

function overviewValue<T>(reading: OverviewRead<T> | undefined, slug: string) {
  return reading?.slug === slug ? reading.value : undefined;
}

function SellerOverviewAmount({ value, formatPrice }: { value?: number | null; formatPrice: (value: number) => string }) {
  if (value === undefined) return <div className="h-5 w-20 rounded bg-slate-100 motion-safe:animate-pulse" aria-label="در حال بارگذاری مبلغ" />;
  if (value === null) return <p className="text-[11px] text-rose-600">بارگذاری مبلغ انجام نشد.</p>;
  return <div className="break-words text-base font-extrabold tabular-nums text-slate-900">{formatPrice(value)} <span className="text-[10px] font-normal text-slate-500">تومان</span></div>;
}

export function SellerOverviewTab({ onNavigateTab, sectionHref, storefrontHref }: Props) {
  const { currentStore, formatPrice, toPersianDigits } = useStore();
  const slug = currentStore.slug;
  const [report, setReport] = useState<OverviewRead<SellerReportResponse>>();
  const [balance, setBalance] = useState<OverviewRead<number>>();
  const [pending, setPending] = useState<OverviewRead<number>>();
  const [rewardOpen, setRewardOpen] = useState(false);
  const [workAttempt, setWorkAttempt] = useState(0);
  const [work, setWork] = useState<{ store: string; orders?: number; products?: number; failed?: boolean }>();
  const mockMode = isMockMode();
  useEffect(() => {
    if (mockMode || !slug || !currentStore.id) return;
    const controller = new AbortController();
    const store = currentStore.id;
    setWork(undefined);
    void Promise.allSettled([
      getSellerWorkCounts(slug, controller.signal),
      countSellerVariantAttention(store, controller.signal),
    ]).then(([orders, variants]) => {
      if (controller.signal.aborted) return;
      setWork({ store,
        orders: orders.status === 'fulfilled' ? orders.value.orderFollowUp : undefined,
        products: variants.status === 'fulfilled' ? variants.value : undefined,
        failed: orders.status === 'rejected' || variants.status === 'rejected',
      });
    });
    return () => controller.abort();
  }, [slug, currentStore.id, mockMode, workAttempt]);
  const activeWork = work?.store === currentStore.id ? work : undefined;
  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    const { signal } = controller;
    const read = <T,>(request: Promise<T>, publish: (reading: OverviewRead<T>) => void) => {
      publish({ slug });
      request.then(
        (value) => { if (!signal.aborted) publish({ slug, value }); },
        () => { if (!signal.aborted) publish({ slug, value: null }); },
      );
    };
    read(storeApi.getSellerReport(slug, undefined, undefined, { signal }), setReport);
    read(storeApi.getOwnedBalance(slug, { signal }).then(result => result.availableAmount), setBalance);
    read(storeApi.getWalletBreakdown(slug, { signal }).then(result => result.pendingProfit), setPending);
    return () => controller.abort();
  }, [slug]);

  const currentReport = overviewValue(report, slug);
  const totalSales = currentReport === null ? null : currentReport?.revenue;
  const orderCount = currentReport?.orders;
  const units = currentReport?.units;
  const avgOrder = currentReport == null ? currentReport
    : currentReport.orders > 0 ? Math.round(currentReport.revenue / currentReport.orders) : 0;
  const availableValue = overviewValue(balance, slug);
  const pendingValue = overviewValue(pending, slug);

  const setupFirst = !mockMode && activeWork?.orders === 0 && activeWork.products === 0;
  const checklist = <SellerSetupChecklist key={currentStore.id} onNavigateTab={onNavigateTab} sectionHref={sectionHref} />;
  return (
    <div className="business-overview">
      <div className="business-overview-lead">
        {setupFirst && checklist}
        {!mockMode && <PanelWorkQueue compactEmpty
          loading={Boolean(slug && !activeWork)}
          error={activeWork?.failed ? 'دریافت بخشی از شمارنده‌ها انجام نشد.' : undefined}
          retry={() => setWorkAttempt(value => value + 1)}
          items={[
            { icon: ShoppingBag, label: 'سفارش‌های نیازمند پیگیری', count: activeWork?.orders, urgent: true, href: sectionHref('orders', 'follow-up'), open: () => onNavigateTab('orders', 'follow-up') },
            { icon: Package, label: 'کالاهای غیرفعال یا ناموجود', count: activeWork?.products, href: sectionHref('catalog', 'attention'), open: () => onNavigateTab('catalog', 'attention') },
          ]}
        />}
        {!setupFirst && checklist}
      </div>

      <section aria-labelledby="seller-quick-actions" className="business-overview-actions">
        <h2 id="seller-quick-actions" className="text-base font-extrabold text-slate-900">کارهای پرکاربرد</h2>
        <ul className="mt-2 grid gap-1 sm:grid-cols-3">
          <li>
            <SellerShortcut tab="catalog" onNavigateTab={onNavigateTab} sectionHref={sectionHref} className={`${linkClass} w-full`}>
              <Package aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">انتخاب کالا</span>
              <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
            </SellerShortcut>
          </li>
          <li>
            <SellerShortcut tab="pricing" onNavigateTab={onNavigateTab} sectionHref={sectionHref} className={`${linkClass} w-full`}>
              <DollarSign aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">تنظیم سود فروشگاه</span>
              <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
            </SellerShortcut>
          </li>
          {storefrontHref && <li>
            <a href={storefrontHref} target="_blank" rel="noopener noreferrer" aria-label="مشاهدهٔ ویترین عمومی در زبانهٔ جدید"
              className={`${linkClass} w-full text-start`}>
              <span className="min-w-0 flex-1">ویترین عمومی</span>
              <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
            </a>
          </li>}
        </ul>
      </section>

      <details className="business-overview-report panel-surface group px-4 py-1 sm:px-5">
        <summary className={summaryClass}>
          <BarChart3 aria-hidden="true" className="size-5 shrink-0 text-brand-deep" />
          <span className="flex-1">خلاصهٔ فروش و کیف پول</span>
          {totalSales != null && Number.isFinite(totalSales) && (
            <span className="business-overview-report-peek">
              <bdi>{formatPrice(totalSales)} تومان</bdi>
              <small>فروش ۳۱ روز اخیر</small>
            </span>
          )}
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-500 group-open:rotate-180" />
        </summary>
        <div className="business-overview-report-grid">
          <section aria-labelledby="seller-wallet-summary">
            <h3 id="seller-wallet-summary">کیف پول</h3>
            <dl className="business-overview-metrics grid grid-cols-2 gap-2">
              <div className="min-w-0 py-1">
                <dt className="text-xs font-bold text-slate-700">موجودی قابل برداشت</dt>
                <dd><SellerOverviewAmount value={availableValue} formatPrice={formatPrice} /></dd>
              </div>
              <div className="min-w-0 py-1">
                <dt className="text-xs font-bold text-slate-700">سود در راه</dt>
                <dd>
                  <SellerOverviewAmount value={pendingValue} formatPrice={formatPrice} />
                  <p className="text-xs leading-5 text-slate-600">پس از پایان مهلت مرجوعی آزاد می‌شود.</p>
                </dd>
              </div>
            </dl>
          </section>
          <section aria-labelledby="seller-sales-summary">
            <h3 id="seller-sales-summary">عملکرد فروش</h3>
            <dl className="business-overview-metrics grid grid-cols-2 gap-2">
              <div className="min-w-0 py-1">
                <dt className="text-xs font-bold text-slate-700">مبلغ فروش</dt>
                <dd>
                  <SellerOverviewAmount value={totalSales} formatPrice={formatPrice} />
                  <p className="text-xs leading-5 text-slate-600">۳۱ روز اخیر</p>
                  {orderCount != null && units != null && <p className="text-xs text-slate-600">{toPersianDigits(orderCount)} سفارش · {toPersianDigits(units)} کالا</p>}
                </dd>
              </div>
              <div className="min-w-0 py-1">
                <dt className="text-xs font-bold text-slate-700">میانگین مبلغ هر سفارش</dt>
                <dd>
                  <SellerOverviewAmount value={avgOrder} formatPrice={formatPrice} />
                  <p className="text-xs leading-5 text-slate-600">۳۱ روز اخیر</p>
                </dd>
              </div>
            </dl>
          </section>
        </div>
        <div className="flex flex-wrap gap-1">
          <SellerShortcut tab="wallet" onNavigateTab={onNavigateTab} sectionHref={sectionHref}>کیف پول و تسویه <ChevronLeft aria-hidden="true" className="size-4" /></SellerShortcut>
          <SellerShortcut tab="analytics" onNavigateTab={onNavigateTab} sectionHref={sectionHref}>تحلیل فروش <ChevronLeft aria-hidden="true" className="size-4" /></SellerShortcut>
        </div>
      </details>
      {/* 4. Network reward (live: collapsible, real values) */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <button
          type="button"
          onClick={() => setRewardOpen((v) => !v)}
          aria-expanded={rewardOpen}
          className="w-full p-3.5 flex items-center justify-between gap-2 text-right min-h-[52px]"
        >
          <span className="flex items-center gap-1.5">
            <Award className="w-4 h-4 text-brand-deep"  strokeWidth={1.5}/>
            <span className="text-xs font-bold text-slate-800">پاداش همکاری فروشگاه‌ها</span>
            <span className="text-[10px] text-slate-400">وقتی همه فروشگاه‌ها با هم زیاد بفروشند، به همه پاداش می‌رسد</span>
          </span>
          <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 motion-safe:transition-transform ${rewardOpen ? "rotate-180" : ""}`}  strokeWidth={1.5}/>
        </button>
        {rewardOpen && (
          <div className="px-3.5 pb-3.5 space-y-2.5">
            <p className="text-[11px] text-slate-500 leading-relaxed">وقتی مجموع فروش همه فروشگاه‌ها به ۵۰۰ عدد برسد، نصف اختلاف قیمت تأمین (پاداش شبکه) به کیف پول شما اضافه می‌شود.</p>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-600">فروش همه فروشگاه‌ها در این دوره:</span>
                <span className="font-bold text-slate-800">{toPersianDigits(0)} از {toPersianDigits(500)} عدد</span>
              </div>
              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div className="h-full bg-gradient-to-l from-brand-deep to-brand-deep rounded-full" style={{ width: '0%' }} />
              </div>
              <p className="text-[10px] text-slate-400">آمار فروش همه فروشگاه‌ها هنوز در دسترس نیست.</p>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl flex items-center justify-between text-[11px]">
              <span className="text-slate-600">پاداش احتمالی شما:</span>
              <strong className="text-slate-500 font-bold text-xs">{formatPrice(0)} تومان</strong>
            </div>
            <p className="text-[10px] text-slate-400">وقتی فروش گروهی به حد لازم برسد، پاداش شما حساب و این‌جا نشان داده می‌شود.</p>
          </div>
        )}
      </div>
    </div>
  );
}
