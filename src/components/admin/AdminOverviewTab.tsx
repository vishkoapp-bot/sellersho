import React, { useEffect, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { AdminFullReportModal } from './AdminFullReportModal';
import { apiRequest, isMockMode } from '../../services/apiClient';
import { ClipboardCheck, ArrowLeft, ShieldCheck, DollarSign, Store, Building2, Activity, FileSpreadsheet, AlertTriangle, CheckCircle2, ChevronLeft, PackageCheck, Truck } from 'lucide-react';
import { adminSectionHref, approvalHref, type ApprovalFilter } from './AdminNavigation';
import { RouteLoading } from '../common/RouteLoading';
import { AdminRegistrationStats } from './AdminRegistrationStats';

interface Props {
  supervisor?: boolean;
  onNavigateTab: (tab: string, filter?: ApprovalFilter) => void;
}

// Live endpoint shapes, proven from /opt/drup/dist/assets/index-MERGED.js
// (the live adminApi object there; the AdminDashboardView chunk itself only
// holds the call sites ve.getOverviewSummary() etc.):
//   GET /admin/overview/summary -> { data: OverviewSummary }
//   GET /admin/overview/trends?days=30 -> { data: TrendPoint[] }
//   GET /admin/overview/funnel -> { data: OverviewFunnel }
//   GET /admin/overview/leaders -> { data: { suppliers, stores } }
//   GET /admin/overview/alerts -> { data: OverviewAlert[] }
//   GET /admin/jobs -> { jobs: ServerJob[] }
// These fetchers are defined locally in this file on purpose: adminApi.ts
// is owned by another workstream and must not be edited here.
interface OverviewSummary {
  todayGMV: number;
  todayOrders: number;
  todayProfit: number;
  d7GMV: number;
  d7Orders: number;
  d7Profit: number;
  d30GMV: number;
  d30Profit: number;
  totalGMV: number;
  totalProfit: number;
  activeStores: number;
  activeSuppliers: number;
}

interface TrendPoint {
  gmv: number;
  orders: number;
}

interface OverviewFunnel {
  placed: number;
  packed: number;
  shipped: number;
  delivered: number;
  confirmed: number;
  disputed: number;
  cancelled: number;
}

interface LeaderRow {
  id: string;
  name: string;
  orders: number;
  gmv: number;
}

interface OverviewAlert {
  id: string;
  title: string;
  count: number;
  severity: 'high' | 'medium' | 'low';
  tab: string;
  items?: string[];
  amount?: number;
}

interface ServerJob {
  lastRunError?: unknown;
}

interface LeadersData {
  suppliers: LeaderRow[];
  stores: LeaderRow[];
}

const SEVERITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };

const SEVERITY_STYLES: Record<string, string> = {
  high: 'bg-rose-50 text-rose-800',
  medium: 'bg-amber-50 text-amber-900',
  low: 'bg-brand-soft text-brand-deep',
};

const everydayTasks = [
  { section: 'catalog', label: 'بررسی کالاها', hint: 'مشاهدهٔ پیشنهادها و ثبت نتیجهٔ بررسی', Icon: PackageCheck },
  { section: 'suppliers', label: 'مدیریت تأمین‌کنندگان', hint: 'بررسی درخواست‌ها و وضعیت همکاری', Icon: Building2 },
  { section: 'orders', label: 'رهگیری سفارش‌ها', hint: 'یافتن سفارش و دیدن وضعیت ارسال آن', Icon: Truck },
] as const;

// Live line/bar charts (Wn / Dn in the live bundle, viewBox "0 0 100 32").
// The chart geometry below reproduces their math; the surrounding labels
// are the live ones verbatim.
const TrendLineChart: React.FC<{ values: number[] }> = ({ values }) => {
  const { line, area } = React.useMemo(() => {
    const n = values.length;
    if (n < 2) return { line: '', area: '' };
    const max = Math.max(...values, 0);
    const height = 32;
    const path = `M${values.map((v, i) => {
      const x = 100 - (i / (n - 1)) * 100;
      const y = max > 0 ? height - 3 - (v / max) * (height - 8) : height - 3;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    }).join(' L')}`;
    return { line: path, area: `${path} L0,${height} L100,${height} Z` };
  }, [values]);
  if (values.length < 2) return null;
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" style={{ height: 64 }} className="w-full" role="img" aria-hidden="true">
      <path d={area} fill="var(--color-brand)" fillOpacity={0.12} />
      <path d={line} fill="none" stroke="var(--color-brand)" strokeWidth={1.4} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
};

const TrendBarChart: React.FC<{ values: number[] }> = ({ values }) => {
  const bars = React.useMemo(() => {
    const n = values.length;
    if (n === 0) return [];
    const max = Math.max(...values, 0);
    const width = 100;
    const height = 32;
    const barWidth = width / n;
    const w = Math.max(barWidth * 0.55, 0.8);
    return values.map((v, i) => {
      const x = width - (i + 1) * barWidth + (barWidth - w) / 2;
      const h = max > 0 ? Math.max((v / max) * (height - 6), v > 0 ? 1.5 : 0) : 0;
      return { x, y: height - h, w, h };
    });
  }, [values]);
  if (values.length === 0) return null;
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" style={{ height: 64 }} className="w-full" role="img" aria-hidden="true">
      {bars.map((b, i) => (
        <rect key={i} x={b.x.toFixed(2)} y={b.y.toFixed(2)} width={b.w.toFixed(2)} height={b.h.toFixed(2)} rx={0.8} fill={values[i] > 0 ? 'var(--color-brand)' : 'var(--color-slate-200)'} fillOpacity={values[i] > 0 ? 0.85 : 1} />
      ))}
    </svg>
  );
};

const EmptyState: React.FC<{ title: string; description: string }> = ({ title, description }) => (
  <div className="flex flex-col items-center text-center py-10 px-4 gap-2">
    <p className="text-sm font-bold text-slate-700">{title}</p>
    <p className="text-xs text-slate-500 max-w-xs leading-relaxed">{description}</p>
  </div>
);

const ErrorCard: React.FC<{ title: string; description: string; onRetry: () => void }> = ({ title, description, onRetry }) => (
  <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-7 text-rose-800">
    <p className="font-bold">{title}</p>
    <p>{description}</p>
    <button type="button" onClick={onRetry} className="min-h-11 rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white">تلاش مجدد</button>
  </div>
);

export const AdminOverviewTab: React.FC<Props> = ({ onNavigateTab, supervisor }) => {
  const { orders, stores, storeStatuses, products, formatPrice, toPersianDigits } = useStore();
  const [showFullReport, setShowFullReport] = useState(false);
  const [summary, setSummary] = useState<OverviewSummary | null>(null);
  const [trends, setTrends] = useState<TrendPoint[] | null>(null);
  const [funnel, setFunnel] = useState<OverviewFunnel | null>(null);
  const [leaders, setLeaders] = useState<LeadersData | null>(null);
  const [alerts, setAlerts] = useState<OverviewAlert[] | null>(null);
  const [jobs, setJobs] = useState<ServerJob[] | null>(null);
  const retryAlerts = React.useRef<() => void>(() => {});
  const [errors, setErrors] = useState<Record<string, boolean>>({});

  // D5: per-endpoint retry loaders (trends / leaders only). A retry clears
  // just that endpoint's error so the section shows its loading state
  // again, then refetches that endpoint alone — the other five fetches
  // are not repeated.
  const loadTrends = () => {
    setErrors((prev) => ({ ...prev, trends: false }));
    apiRequest<{ data: TrendPoint[] }>('/admin/overview/trends?days=30', { method: 'GET', auth: true })
      .then((res) => setTrends(res.data || []))
      .catch(() => setErrors((prev) => ({ ...prev, trends: true })));
  };
  const loadLeaders = () => {
    setErrors((prev) => ({ ...prev, leaders: false }));
    apiRequest<{ data: LeadersData }>('/admin/overview/leaders', { method: 'GET', auth: true })
      .then((res) => {
        setLeaders({
          suppliers: res.data?.suppliers || [],
          stores: res.data?.stores || [],
        });
      })
      .catch(() => setErrors((prev) => ({ ...prev, leaders: true })));
  };

  useEffect(() => {
    let cancelled = false;
    const markError = (key: string) => {
      if (!cancelled) setErrors((prev) => ({ ...prev, [key]: true }));
    };
    apiRequest<{ data: OverviewSummary }>('/admin/overview/summary', { method: 'GET', auth: true })
      .then((res) => { if (!cancelled) setSummary(res.data); })
      .catch(() => markError('summary'));
    loadTrends();
    apiRequest<{ data: OverviewFunnel }>('/admin/overview/funnel', { method: 'GET', auth: true })
      .then((res) => { if (!cancelled) setFunnel(res.data); })
      .catch(() => markError('funnel'));
    loadLeaders();
    const controller = new AbortController();
    let refreshing = false;
    const refreshAlerts = async () => {
      if (document.hidden || refreshing) return;
      refreshing = true;
      try {
        const res = await apiRequest<{ data: OverviewAlert[] }>('/admin/overview/alerts', {
          method: 'GET', auth: true, cache: 'no-store', signal: controller.signal,
        });
        if (!cancelled) {
          if (!Array.isArray(res.data)) throw new Error();
          setAlerts(res.data);
          setErrors(prev => ({ ...prev, alerts: false }));
        }
      } catch { markError('alerts'); }
      finally { refreshing = false; }
    };
    retryAlerts.current = () => {
      if (refreshing) return;
      setAlerts(null);
      setErrors(prev => ({ ...prev, alerts: false }));
      void refreshAlerts();
    };
    void refreshAlerts();
    window.addEventListener('focus', refreshAlerts);
    const timer = window.setInterval(refreshAlerts, 60000);
    apiRequest<{ jobs: ServerJob[] }>('/admin/jobs', { method: 'GET', auth: true })
      .then((res) => { if (!cancelled) setJobs(res.jobs || []); })
      .catch(() => markError('jobs'));
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshAlerts);
    };
  }, []);

  const ErrorBadge: React.FC<{ errorKey: string }> = ({ errorKey }) =>
    errors[errorKey] ? (
      <span className="text-[9px] font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-full px-1.5 py-0.5">خطا در دریافت داده</span>
    ) : null;

  // Live client fallbacks (used only when the summary has not arrived):
  // GMV = sum of payableAmount, profit = sum of platformProfit, active
  // stores = stores not suspended, active suppliers = distinct supplierIds
  // over products. Live also prefers a store's own status field first;
  // the candidate carries store status in storeStatuses, so that is used.
  const clientGMV = orders.reduce((sum, o) => sum + o.payableAmount, 0);
  const clientProfit = orders.reduce((sum, o) => sum + (o.platformProfit || 0), 0);
  const clientActiveStores = stores.filter((s) => storeStatuses[s.id] !== 'suspended').length;
  const clientActiveSuppliers = new Set(products.map((p) => p.supplierId).filter(Boolean)).size;

  const mock = isMockMode();
  const showFigure = summary != null || mock;
  const todayGMV = summary ? summary.todayGMV : clientGMV;
  const todayOrders = summary ? summary.todayOrders : orders.length;
  const todayProfit = summary ? summary.todayProfit : clientProfit;
  const d7GMVAvg = summary ? Math.round(summary.d7GMV / 7) : 0;
  const d7OrdersAvg = summary ? Math.round((summary.d7Orders / 7) * 10) / 10 : 0;
  const d7ProfitAvg = summary ? Math.round(summary.d7Profit / 7) : 0;
  const d30GMV = summary ? summary.d30GMV : 0;
  const d30Profit = summary ? summary.d30Profit : 0;
  const totalGMV = summary ? summary.totalGMV : clientGMV;
  const totalProfit = summary ? summary.totalProfit : clientProfit;
  const totalStores = summary ? summary.activeStores : clientActiveStores;
  const totalSuppliers = summary ? summary.activeSuppliers : clientActiveSuppliers;

  const hasAnyError = Object.values(errors).some(Boolean);
  // D5: name WHICH endpoint(s) failed in the header badge tooltip, so the
  // next triage does not need a code hunt. The badge copy itself is unchanged.
  const failedKeys = Object.keys(errors).filter((k) => errors[k]);

  const jobsStatus = (): string => {
    if (jobs === null) return '—';
    if (jobs.length === 0) return 'غیرفعال';
    const errorCount = jobs.filter((j) => j.lastRunError).length;
    return errorCount > 0 ? `فعال — ${toPersianDigits(errorCount)} خطا` : 'فعال — بدون خطا';
  };
  const jobsHaveError = jobs !== null && jobs.length > 0 && jobs.some((j) => j.lastRunError);

  const pendingChanges = !errors.alerts && alerts?.find(alert => alert.id === 'pendingStoreChanges');
  const sortedAlerts = (alerts || []).slice().sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9),
  );

  const alertSubtitle = (alert: OverviewAlert): string => {
    const fa = toPersianDigits(alert.count);
    switch (alert.id) {
      case 'stockouts':
        return `${fa} کالا با موجودی صفر${alert.items && alert.items.length > 0 ? ' — ' + alert.items.slice(0, 3).join('، ') : ''}`;
      case 'pendingPayouts':
        return `${fa} درخواست به مبلغ ${formatPrice(alert.amount || 0)} تومان`;
      case 'openDisputes':
        return `${fa} اختلاف در انتظار رسیدگی`;
      case 'shipmentsAwaitingReceive':
        return `${fa} محموله ارسال‌شده و هنوز دریافت‌نشده`;
      case 'returnsAwaitingQC':
        return `${fa} مرجوعی در صف تأیید و کنترل کیفیت`;
      case 'pendingStores':
        return `${fa} فروشگاه در انتظار تأیید شما`;
      case 'pendingStoreChanges':
        return `${fa} درخواست تغییر نام، نشانی یا دامنه در انتظار تأیید شما`;
      case 'pendingProposals':
        return `${fa} کالای پیشنهادی در صف بررسی`;
      case 'stuckPayments':
        return `${fa} سفارش با پرداخت ناموفق یا معلق بیش از ۲۴ ساعت`;
      case 'profitLockBacklog':
        return `${fa} سفارش به مبلغ ${formatPrice(alert.amount || 0)} تومان سود در انتظار آزادسازی`;
      default:
        return `${fa} مورد`;
    }
  };

  const funnelStages = funnel
    ? [
        { label: 'ثبت‌شده', value: funnel.placed },
        { label: 'آماده‌سازی و بسته‌بندی', value: funnel.packed },
        { label: 'ارسال‌شده', value: funnel.shipped },
        { label: 'تحویل‌شده', value: funnel.delivered },
        { label: 'تأیید نهایی', value: funnel.confirmed },
      ]
    : [];
  const funnelMax = Math.max(1, ...funnelStages.map((s) => s.value));

  const hasTrendData = trends !== null && trends.some((t) => t.gmv > 0 || t.orders > 0);

  const renderLeaderRow = (row: LeaderRow, rank: number) => (
    <div key={row.id} className="flex items-center gap-2 py-1.5 border-b border-slate-100 last:border-0">
      <span className="w-5 h-5 rounded-full bg-brand/10 text-brand-deep text-[10px] font-extrabold flex items-center justify-center shrink-0">{toPersianDigits(rank)}</span>
      <span className="text-[11px] font-bold text-slate-800 truncate flex-1">{row.name}</span>
      <span className="text-[10px] text-slate-500 shrink-0">{toPersianDigits(row.orders)} سفارش</span>
      <span className="text-[11px] font-extrabold text-slate-900 shrink-0">{formatPrice(row.gmv)}</span>
    </div>
  );

  const week = trends?.slice(-7).map(day => day.orders) ?? [];
  const peak = Math.max(...week, 1);
  const pending = !errors.alerts && alerts ? alerts
    .filter(alert => ['pendingStoreChanges', 'pendingProposals'].includes(alert.id))
    .reduce((sum, alert) => sum + alert.count, 0) : null;
  const figures = [
    {
      label: 'فروش امروز', definition: 'مجموع مبلغ سفارش‌های امروز پیش از کسر سهم‌ها و هزینه‌ها',
      value: showFigure ? formatPrice(todayGMV) : null, unit: 'تومان',
      context: 'میانگین روزانه در ۷ روز گذشته', comparison: summary ? formatPrice(d7GMVAvg) : null,
    },
    {
      label: 'سفارش‌های امروز', value: showFigure ? toPersianDigits(todayOrders) : null, unit: 'عدد',
      context: 'میانگین روزانه در ۷ روز گذشته', comparison: summary ? toPersianDigits(d7OrdersAvg) : null,
    },
    {
      label: 'فروشگاه فعال', value: showFigure ? toPersianDigits(totalStores) : null, unit: '',
      context: 'تأمین‌کننده فعال', comparison: showFigure ? toPersianDigits(totalSuppliers) : null,
    },
    {
      label: 'سود امروز پلتفرم', value: showFigure ? formatPrice(todayProfit) : null, unit: 'تومان',
      context: 'میانگین روزانه در ۷ روز گذشته', comparison: summary ? formatPrice(d7ProfitAvg) : null,
    },
    {
      label: 'فروش ۳۰ روز گذشته', value: summary ? formatPrice(d30GMV) : null, unit: 'تومان',
      context: 'سود همین دوره', comparison: summary ? formatPrice(d30Profit) : null,
    },
  ];
  const [sales, orderVolume, activeStores, profit, monthlySales] = figures;
  const showFigures = (items: typeof figures, label = 'آمار فروش و سفارش‌ها', compare = true) => (
      <dl aria-label={label} className="admin-overview-figures panel-surface">
        {items.map(({ label, definition, value, unit, context, comparison }, index) => (
          <div key={label}>
            <dt title={definition} className="text-sm font-semibold leading-6 text-[var(--ui-muted)]">
              {label} {index === 0 && <ErrorBadge errorKey="summary" />}
            </dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-1 text-[var(--ui-ink)] tabular-nums">
              <bdi dir="ltr" className="text-xl font-bold wrap-anywhere sm:text-2xl">{value ?? '—'}</bdi>
              {value !== null && <span className="text-sm text-[var(--ui-muted)]">{unit}</span>}
            </dd>
            {compare && <dd className="mt-2 text-sm leading-5 text-[var(--ui-muted)]">
              <span className="block">{context}</span>
              <bdi className="font-semibold tabular-nums">{comparison ?? '—'}</bdi>
              {comparison !== null && <span className="ms-1">{unit}</span>}
            </dd>}
          </div>
        ))}
      </dl>
  );
  const otherAlerts = supervisor ? sortedAlerts.filter(alert => alert.id !== 'pendingStoreChanges') : sortedAlerts;
  const inbox = (
      <section className="panel-surface p-4 sm:p-5" aria-labelledby="admin-overview-alerts">
        <div className={supervisor ? "sr-only" : "mb-2 flex items-center justify-between gap-2"}>
          <h2 id="admin-overview-alerts" className="flex items-center gap-2 text-base font-bold text-slate-900">
            <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-brand-deep" strokeWidth={1.5} />
            <span>کارهای نیازمند رسیدگی</span>
            <ErrorBadge errorKey="alerts" />
          </h2>
          {sortedAlerts.length > 0 && (
            <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--ui-muted)]">{toPersianDigits(sortedAlerts.length)} هشدار</span>
          )}
        </div>
        {errors.alerts ? (
          <p role="alert" className="py-2 text-sm text-rose-800">هشدارهای مدیریت دریافت نشدند.{' '}
            <button type="button" className="underline" onClick={() => retryAlerts.current()}>تلاش دوباره</button>
          </p>
        ) : alerts === null ? (
          <RouteLoading label="در حال دریافت هشدارها…" compact />
        ) : otherAlerts.length === 0 ? (
          supervisor && pendingChanges ? null :
          <div className="flex items-center gap-2 py-2 text-brand-deep">
            <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <p className="text-sm leading-6">کار فوری برای رسیدگی وجود ندارد.</p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--ui-line)] border-t border-[var(--ui-line)]">
            {otherAlerts.map((alert) => {
              const style = SEVERITY_STYLES[alert.severity] || SEVERITY_STYLES.low;
              return (
                <li key={alert.id}>
                  <button type="button" onClick={() => onNavigateTab(alert.tab, alert.id === 'pendingStoreChanges' ? 'stores' : 'all')} className="flex min-h-14 w-full items-center gap-3 px-2 py-2 text-start hover:bg-brand-bg">
                    {supervisor && <span className="office-icon"><AlertTriangle size={20} aria-hidden /></span>}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-slate-900">{alert.title}</span>
                      <span className="block text-sm leading-6 text-[var(--ui-muted)]">{alertSubtitle(alert)}</span>
                    </span>
                    <bdi className={`rounded-lg px-2 py-1 text-sm font-bold tabular-nums ${style}`}>{toPersianDigits(alert.count)}</bdi>
                    <ChevronLeft aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-muted)]" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
  );
  const reports = (
    <>
      {/* 30-day trend charts */}
      <div className="panel-surface space-y-3 p-4 sm:p-5">
        <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
          فروش هر روز در ۳۰ روز گذشته <ErrorBadge errorKey="trends" />
        </h3>
        {errors['trends'] ? (
          <ErrorCard title="دریافت نمودار فروش ناموفق بود" description="نمودار ۳۰ روز گذشته بارگذاری نشد؛ فروش‌ها ثبت شده‌اند، فقط نمایش نمودار به‌روز نیست." onRetry={loadTrends} />
        ) : trends === null ? (
          <RouteLoading label="در حال دریافت نمودار فروش…" compact />
        ) : hasTrendData ? (
          <>
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-bold text-slate-500">مبلغ فروش هر روز (تومان) — هر نقطه یک روز است</span>
              </div>
              <TrendLineChart values={(trends || []).map((t) => t.gmv)} />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-bold text-slate-500">تعداد سفارش هر روز — هر ستون یک روز است</span>
              </div>
              <TrendBarChart values={(trends || []).map((t) => t.orders)} />
            </div>
          </>
        ) : (
          <EmptyState title="هنوز فروشی ثبت نشده است" description="وقتی اولین سفارش‌ها بیایند، نمودار فروش و تعداد سفارش هر روز همین‌جا کشیده می‌شود." />
        )}
      </div>

      {/* Funnel */}
      <div className="panel-surface p-4 sm:p-5">
        <h3 className="mb-3 flex items-center gap-2 text-base font-bold text-slate-900">
          <span title="هر سفارش از «ثبت‌شده» شروع می‌شود و قدم‌به‌قدم به «تأیید نهایی» می‌رسد. هر ردیف می‌گوید همین حالا چند سفارش در آن مرحله مانده است.">سفارش‌ها الان در چه مرحله‌ای‌اند؟</span>
          <ErrorBadge errorKey="funnel" />
        </h3>
        {funnel == null ? (
          <p className="text-[11px] text-slate-400 py-2 text-center">—</p>
        ) : (
          <>
            <div className="space-y-1.5">
              {funnelStages.map((stage) => (
                <div key={stage.label} className="grid grid-cols-[minmax(96px,1fr)_minmax(24px,2fr)_auto] items-center gap-3">
                  <span className="text-sm text-[var(--ui-muted)]">{stage.label}</span>
                  <div className="h-2 overflow-hidden rounded-sm bg-brand-soft" aria-hidden="true">
                    <div className="h-full bg-brand" style={{ inlineSize: `${(stage.value / funnelMax) * 100}%` }} />
                  </div>
                  <bdi className="min-w-[4ch] text-end text-sm font-bold tabular-nums">{toPersianDigits(stage.value)}</bdi>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-3 mt-2 pt-2 border-t border-slate-100 text-[10px] text-slate-500">
              {/* DELIBERATE deviation from live: live renders x($.disputed) /
                  x($.cancelled) directly, which prints the literal string
                  "undefined" when the server omits those fields (live's own
                  display bug, seen in the 2026-11-04 comparison). The ?? 0
                  guard below makes that rendering impossible. */}
              <span>در اختلاف: <strong className="text-rose-600">{toPersianDigits(funnel.disputed ?? 0)}</strong></span>
              <span>لغوشده: <strong className="text-slate-700">{toPersianDigits(funnel.cancelled ?? 0)}</strong></span>
            </div>
          </>
        )}
      </div>

      {/* Leaders */}
      <div className="grid grid-cols-1 gap-2.5">
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4">
          <h3 className="text-xs font-extrabold text-slate-800 mb-1 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-purple-600" strokeWidth={1.5} />
            تأمین‌کنندگانی که بیشتر فروخته‌اند <span className="text-[10px] font-normal text-slate-400">(به ترتیب مبلغ فروش)</span>
          </h3>
          {errors['leaders'] ? (
            <ErrorCard title="دریافت برترین‌ها ناموفق بود" description="فهرست تأمین‌کنندگان و فروشگاه‌های پرفروش بارگذاری نشد." onRetry={loadLeaders} />
          ) : leaders === null ? (
            <p className="text-[11px] text-slate-400 py-2 text-center">— در حال دریافت…</p>
          ) : leaders.suppliers.length === 0 ? (
            <EmptyState title="هنوز فروشی ثبت نشده است" description="وقتی کالای یک تأمین‌کننده فروخته شود، نامش با تعداد سفارش و مبلغ فروش همین‌جا می‌آید." />
          ) : (
            leaders.suppliers.map((row, i) => renderLeaderRow(row, i + 1))
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4">
          <h3 className="text-xs font-extrabold text-slate-800 mb-1 flex items-center gap-1.5">
            <Store className="w-4 h-4 text-brand-deep" strokeWidth={1.5} />
            فروشگاه‌هایی که بیشتر فروخته‌اند <span className="text-[10px] font-normal text-slate-400">(به ترتیب مبلغ فروش)</span>
          </h3>
          {errors['leaders'] ? (
            <ErrorCard title="دریافت برترین‌ها ناموفق بود" description="فهرست تأمین‌کنندگان و فروشگاه‌های پرفروش بارگذاری نشد." onRetry={loadLeaders} />
          ) : leaders === null ? (
            <p className="text-[11px] text-slate-400 py-2 text-center">— در حال دریافت…</p>
          ) : leaders.stores.length === 0 ? (
            <EmptyState title="هنوز فروشی ثبت نشده است" description="وقتی فروشگاهی اولین فروشش را بکند، نامش با تعداد سفارش و مبلغ فروش همین‌جا می‌آید." />
          ) : (
            leaders.stores.map((row, i) => renderLeaderRow(row, i + 1))
          )}
        </div>
      </div>

      {/* All-time dark card */}
      <div className="bg-slate-900 rounded-2xl p-4 text-white">
        <p className="text-[11px] font-bold text-slate-300 mb-2.5">از روز اول تا امروز (جمع کل)</p>
        <div className="grid grid-cols-2 gap-2.5 text-[11px]">
          <div>
            <span className="text-slate-400 block leading-5">کل فروش از ابتدا</span>
            <strong className="text-sm">
              {showFigure ? formatPrice(totalGMV) : '—'} <span className="text-[9px] font-normal text-slate-400">تومان</span>
            </strong>
          </div>
          <div>
            <span className="text-slate-400 block leading-5">کل سود پلتفرم از ابتدا</span>
            <strong className="text-sm text-emerald-400">
              {showFigure ? `+${formatPrice(totalProfit)}` : '—'} <span className="text-[9px] font-normal text-slate-400">تومان</span>
            </strong>
          </div>
          <div>
            <span className="text-slate-400 block">فروشگاه‌های فعال</span>
            <strong className="text-sm">
              {showFigure ? toPersianDigits(totalStores) : '—'} <span className="text-[9px] font-normal text-slate-400">فروشگاه</span>
            </strong>
          </div>
          <div>
            <span className="text-slate-400 block">تأمین‌کنندگان فعال</span>
            <strong className="text-sm">
              {showFigure ? toPersianDigits(totalSuppliers) : '—'} <span className="text-[9px] font-normal text-slate-400">شرکت</span>
            </strong>
          </div>
        </div>
      </div>

      {/* Live trailing shortcuts */}
      <div className="grid grid-cols-2 gap-2.5">
        <button onClick={() => onNavigateTab('commission')} className="min-h-[56px] p-3.5 bg-white border border-slate-200/90 rounded-2xl text-right flex items-center gap-2 hover:bg-slate-50 shadow-2xs">
          <DollarSign className="w-4 h-4 text-emerald-600 shrink-0" strokeWidth={1.5} />
          <div>
            <span className="text-[11px] font-bold text-slate-800 block leading-5">سهم‌ها و هزینه‌ها</span>
            <span className="text-[10px] text-slate-400 block leading-5">سهم پلتفرم و هزینه ارسال را تنظیم کن</span>
          </div>
        </button>

        <button onClick={() => onNavigateTab('ad-network')} className="min-h-[56px] p-3.5 bg-white border border-slate-200/90 rounded-2xl text-right flex items-center gap-2 hover:bg-slate-50 shadow-2xs">
          <Activity className="w-4 h-4 text-brand-deep shrink-0" strokeWidth={1.5} />
          <div>
            <span className="text-[11px] font-bold text-slate-800 block leading-5">بررسی تقلب در تبلیغات</span>
            <span className="text-[10px] text-slate-400 block leading-5">کلیک‌ها و حراج تبلیغات را ببین</span>
          </div>
        </button>
      </div>
    </>
  );
  return (
    <div className={supervisor ? 'admin-home' : 'space-y-4 pb-6'}>
      {supervisor ? <>
        <div className="office-home-primary">
          {showFigures([orderVolume, sales, activeStores], 'آمار امروز', false)}
          <div className="admin-queue">
            <div className="admin-queue-heading"><h2>اولویت‌های امروز</h2></div>
            <a className="admin-store-changes" href={approvalHref('stores')} onClick={event => {
              if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              event.preventDefault();
              onNavigateTab('approvals', 'stores');
            }}>
              <span className="office-icon"><Store size={20} aria-hidden /></span>
              تغییرات فروشگاه‌ها
              {pendingChanges && <b>{toPersianDigits(pendingChanges.count)} در انتظار تأیید</b>}
              <ChevronLeft size={16} strokeWidth={1.5} aria-hidden />
            </a>
            {inbox}
          </div>
        </div>
        <div className="office-home-secondary">
          <div className="office-hero">
            <span><ClipboardCheck size={20} aria-hidden /> در انتظار رسیدگی</span>
            <strong>{pending === null ? '—' : toPersianDigits(pending) + ' درخواست'}</strong>
            <small>تغییرات فروشگاه و پیشنهادهای کالا</small>
            <a href={adminSectionHref('approvals')} onClick={event => {
              if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              onNavigateTab('approvals');
            }}>بررسی درخواست‌ها <ArrowLeft size={19} aria-hidden /></a>
          </div>
          <section className="office-card">
            <h2>سفارش‌ها <small>۷ روز اخیر</small></h2>
            {errors.trends ? <button type="button" onClick={loadTrends}>تلاش دوباره</button>
              : trends === null ? <RouteLoading compact label="دریافت سفارش‌ها" />
              : week.length ? <>
                <div className="office-bars" role="img" aria-label={'سفارش به ترتیب روز ' + week.map(n => toPersianDigits(n)).join('، ')}>
                  {week.map((count, day) => <span key={day} title={toPersianDigits(count) + ' سفارش'}
                    style={{ height: count / peak * 100 + '%' }} />)}
                </div>
                <p className="office-between">مجموع دوره <b>{toPersianDigits(week.reduce((a, b) => a + b, 0))} سفارش</b></p>
              </> : <p>نموداری برای این دوره ثبت نشده است.</p>}
          </section>
        </div>
        <AdminRegistrationStats onNavigateTab={tab => onNavigateTab(tab)} />
      </> : <>
      <a href={approvalHref('stores')} onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigateTab('approvals', 'stores');
      }} className="panel-surface flex min-h-16 items-center gap-3 p-3 text-start hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand sm:px-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep">
          <Store className="size-5" strokeWidth={1.5} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-extrabold leading-6 text-slate-900">
            بررسی تغییرات فروشگاه‌ها
            {pendingChanges && <span className="rounded-full bg-amber-50 px-2 text-xs font-bold leading-6 text-amber-900">
              {toPersianDigits(pendingChanges.count)} در انتظار تأیید
            </span>}
          </span>
          <span className="block text-sm leading-6 text-[var(--ui-muted)]">نام، نشانی و دامنهٔ درخواستی دراپ‌شیپرها</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-2 text-sm font-bold text-brand-deep sm:min-h-11 sm:rounded-xl sm:bg-brand-deep sm:px-4 sm:text-white">
          <span className="hidden sm:inline">بررسی درخواست‌ها</span>
          <ChevronLeft className="size-5" aria-hidden="true" />
        </span>
      </a>
      <nav aria-label="مسیرهای اصلی مدیریت" className="panel-surface grid overflow-hidden divide-y divide-[var(--ui-line)] md:grid-cols-3 md:divide-y-0 md:divide-x md:divide-x-reverse">
        {everydayTasks.map(({ section, label, hint, Icon }) => (
          <a key={section} href={adminSectionHref(section)} onClick={event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onNavigateTab(section);
          }} className="flex min-h-16 min-w-0 items-center gap-3 p-3 text-start hover:bg-brand-bg focus-visible:-outline-offset-2">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-deep"><Icon className="size-5" strokeWidth={1.5} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-extrabold leading-6 text-slate-900">{label}</span>
              <span className="block text-sm leading-5 text-[var(--ui-muted)]">{hint}</span>
            </span>
            <ChevronLeft className="size-4 shrink-0 text-brand-deep" aria-hidden="true" />
          </a>
        ))}
      </nav>
      <AdminRegistrationStats onNavigateTab={tab => onNavigateTab(tab)} />
        {inbox}
      </>}
      <section aria-label="خلاصهٔ عملکرد" className="panel-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <ShieldCheck aria-hidden="true" className="size-5 text-brand-deep" /> نمای کلی سلرشو
          </h2>
          {hasAnyError && <span title={`خطا در دریافت: ${failedKeys.join('، ')}`} className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900">خطا در دریافت برخی داده‌ها</span>}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 rounded-xl bg-slate-50 px-3 py-2 text-sm leading-6">
          <dl className="flex flex-wrap gap-x-2 text-slate-700">
            <dt>عملیات خودکار سرور</dt>
            <dd className={`font-bold ${jobsHaveError ? 'text-rose-800' : 'text-slate-900'}`}>{jobsStatus()} <ErrorBadge errorKey="jobs" /></dd>
          </dl>
          {jobs !== null && jobs.length > 0 && (
            <button type="button" onClick={() => onNavigateTab('jobs-queue')} className="inline-flex min-h-11 items-center text-xs font-bold text-brand-deep underline underline-offset-4">دیدن جزئیات</button>
          )}
        </div>
      </section>

      {supervisor ? <>
        {showFigures([profit, monthlySales], 'سود و فروش دوره')}
        {showFigures([
          { ...orderVolume, label: 'میانگین سفارش روزانه در ۷ روز گذشته', value: orderVolume.comparison },
          { ...sales, label: 'میانگین فروش روزانه در ۷ روز گذشته', definition: undefined, value: sales.comparison },
          { ...activeStores, label: activeStores.context, value: activeStores.comparison },
        ], 'میانگین‌ها و تأمین‌کنندگان', false)}
      </> : showFigures([sales, orderVolume, profit, monthlySales])}
      {supervisor ? <details className="admin-reports">
        <summary>گزارش فروش، سفارش‌ها و برترین‌ها</summary>
        {reports}
      </details> : reports}
      {/* Full report (live trailing button + modal; label corrected to live's) */}
      <button
        onClick={() => setShowFullReport(true)}
        className="w-full min-h-[48px] px-4 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow-xs transition-colors flex items-center justify-center gap-1.5"
      >
        <FileSpreadsheet className="w-4 h-4 text-brand" strokeWidth={1.5} />
        <span>دیدن گزارش کامل فروش و سود</span>
      </button>

      <AdminFullReportModal
        isOpen={showFullReport}
        onClose={() => setShowFullReport(false)}
      />
    </div>
  );
};
