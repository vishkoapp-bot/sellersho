import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { storeApi } from '../../services/storeApi';
import { TrendingUp, TrendingDown, Minus, ShoppingBag, DollarSign, Wallet, BarChart3, Package, Star } from 'lucide-react';
import { PanelAction, PanelEmpty, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';

const panelClass = 'merchant-sheet space-y-3';
const summaryClass = 'min-h-11 cursor-pointer rounded-lg py-3 text-sm font-bold text-slate-900 focus-visible:ring-2 focus-visible:ring-brand';

// Live parity (W1): port of live's seller "آمار فروش" tab (live bundle
// SellerDashboardView-MERGED.js, component En + helpers On/Wn/Rn/Ln).
// Live's /seller/analytics response shape (NOT the candidate backend's
// old SellerAnalytics shape {stores, orders, totalSales, deliveredOrders,
// views, conversionRate}): totalRevenue, orderCount, avgOrderValue,
// sellerProfit, periodComparison, views, conversionRate, statusBreakdown,
// daily, topProducts, productRows. Until the candidate backend serves
// this live shape, this tab renders live's empty state for a response
// without live fields — see the report; do NOT fake chart/table rows
// from the old shape.
// Live empty-state rule (verbatim): real stats appear once the first
// paid order exists; before that, orderCount<=0 AND no status rows AND
// no product rows => the "هنوز فروشی ثبت نشده" card.
interface PeriodValues {
  revenue: number;
  orders: number;
  avgOrderValue: number;
  profit: number;
}

interface LiveSellerAnalytics {
  totalRevenue: number;
  orderCount: number;
  avgOrderValue: number;
  sellerProfit: number;
  views?: number;
  conversionRate?: number;
  periodComparison?: { current: PeriodValues; previous: PeriodValues };
  statusBreakdown?: Array<{ status: string; count: number }>;
  daily?: Array<{ date: string; revenue: number; orders: number }>;
  topProducts?: Array<{ productId: string; name: string; quantity: number; revenue: number }>;
  productRows?: Array<{
    productId: string;
    name: string;
    quantity: number;
    revenue: number;
    profit: number;
    returnRate: number;
    returnedQty: number;
    views?: number;
    conversionRate?: number;
    reviewsCount: number;
    rating: number;
    stock: number;
    daysLeft: number | null;
  }>;
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'در انتظار پرداخت',
  processing: 'در حال آماده‌سازی',
  picking: 'در حال جمع‌آوری',
  picked: 'جمع‌آوری شده',
  packed: 'بسته‌بندی شده',
  shipped: 'ارسال شده',
  delivered: 'تحویل شده',
  delivered_confirmed: 'تحویل شده',
  delivered_unconfirmed: 'رسیده به مقصد',
  delivery_disputed: 'در حال بررسی اختلاف',
  cancelled: 'لغو شده',
};

const percentChange = (current: number, previous: number): number | null =>
  previous === 0 ? (current === 0 ? 0 : null) : ((current - previous) / Math.abs(previous)) * 100;

const formatChartDate = (date: string): string => {
  // Backend day strings are 'YYYY-MM-DD'; slice defensively so a full
  // timestamp can never produce an Invalid Date (Intl.format throws on
  // one and blanked the whole tab).
  const d = new Date(`${(date || '').slice(0, 10)}T12:00:00`);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'short' }).format(d);
};

const PeriodComparison: React.FC<{
  current: number;
  previous: number;
  formatValue: (v: number) => string;
  unit?: string;
  toPersianDigits: (v: string | number) => string;
}> = ({ current, previous, formatValue, unit, toPersianDigits }) => {
  const delta = percentChange(current, previous);
  const direction = delta === null ? 'none' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  const color = direction === 'up' ? 'text-brand-deep' : direction === 'down' ? 'text-rose-700' : 'text-slate-600';
  const Icon = direction === 'up' ? TrendingUp : direction === 'down' ? TrendingDown : Minus;
  return (
    <div className="mt-2 space-y-1">
      <p className="text-xs text-slate-600">
        ۳۰ روز اخیر: <span className="font-bold text-slate-600">{formatValue(current)}</span>
        {unit && <span> {unit}</span>}
      </p>
      <p className={`flex items-center gap-1 text-xs font-bold ${color}`}>
        <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
        {delta === null ? (
          <span>دوره قبل فروشی نبود</span>
        ) : (
          <span>{toPersianDigits(Math.abs(delta).toFixed(1))}٪ نسبت به دوره قبل</span>
        )}
      </p>
    </div>
  );
};

export const SalesChart: React.FC<{
  daily: Array<{ date: string; revenue: number; orders: number }>;
  formatPrice: (v: number) => string;
  toPersianDigits: (v: string | number) => string;
}> = ({ daily, formatPrice, toPersianDigits }) => {
  const peak = Math.max(0, ...daily.map((d) => d.revenue));
  const max = peak || 1;
  const width = 306;
  const height = 108;
  const step = width / daily.length;
  const barWidth = Math.max(2, step * 0.86);
  return (
    <div dir="ltr" className="mx-auto w-full max-w-2xl">
      <svg viewBox="0 0 320 140" className="w-full h-auto" role="img" aria-label={`نمودار فروش ${toPersianDigits(daily.length)} روز`}>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={6} x2={312} y1={10 + height * (1 - f)} y2={10 + height * (1 - f)} stroke="var(--color-brand-border)" strokeWidth={1.5} strokeDasharray="3 3" />
        ))}
        {daily.map((d, j) => {
          const barHeight = (d.revenue / max) * height;
          const x = 6 + j * step + (step - barWidth) / 2;
          const y = 10 + height - barHeight;
          return (
            <g key={d.date}>
              <rect x={x} y={y} width={barWidth} height={Math.max(barHeight, d.revenue > 0 ? 2 : 0)} rx={Math.min(3, barWidth / 2)} fill={d.revenue === peak ? '#006049' : '#8dd5b6'}>
                <title>{`${formatChartDate(d.date)} — ${formatPrice(d.revenue)} تومان • ${toPersianDigits(d.orders)} سفارش`}</title>
              </rect>
              {j % Math.max(1, Math.ceil(daily.length / 5)) === 0 && (
                <text x={x + barWidth / 2} y={134} textAnchor="middle" fontSize={8} fill="var(--m-muted)">
                  {formatChartDate(d.date)}
                </text>
              )}
            </g>
          );
        })}
        <text x={312} y={8} textAnchor="end" fontSize={8} className="fill-brand-deep">
          {formatPrice(peak)}
        </text>
      </svg>
    </div>
  );
};

export function SellerSalesPeriod({ daily, formatPrice, toPersianDigits }: React.ComponentProps<typeof SalesChart>) {
  const [range, setRange] = useState<'week' | 'month' | 'custom'>('week');
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(daily.length - 1);
  const days = range === 'custom' ? daily.slice(start, end + 1) : daily.slice(range === 'week' ? -7 : -30);
  const total = days.reduce((sum, day) => sum + day.revenue, 0);
  const orders = days.reduce((sum, day) => sum + day.orders, 0);
  return <section className="merchant-stack seller-period">
    <div className="merchant-tabs" role="group" aria-label="بازهٔ نمودار فروش">
      {([['week', '۷ روز اخیر'], ['month', '۳۰ روز اخیر'], ['custom', 'انتخاب بازه']] as const).map(([key, label]) =>
        <button key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}>{label}</button>)}
    </div>
    <div className="merchant-sheet merchant-stack">
      {range === 'custom' && <div className="merchant-fields">
        <label>از تاریخ<select value={start} onChange={event => setStart(Number(event.target.value))}>
          {daily.map(({ date }, index) => <option key={date} value={index} disabled={index > end}>{formatChartDate(date)}</option>)}
        </select></label>
        <label>تا تاریخ<select value={end} onChange={event => setEnd(Number(event.target.value))}>
          {daily.map(({ date }, index) => <option key={date} value={index} disabled={index < start}>{formatChartDate(date)}</option>)}
        </select></label>
      </div>}
      <div aria-live="polite">
        <h3>مبلغ فروش (تومان)</h3>
        <strong className="seller-sales-total">{formatPrice(total)}</strong>
        <p className="merchant-meta">{toPersianDigits(orders)} سفارش در این بازه</p>
      </div>
      <SalesChart daily={days} formatPrice={formatPrice} toPersianDigits={toPersianDigits} />
      <details>
        <summary className={summaryClass}>فروش روزانه</summary>
        <ul className="divide-y divide-slate-100 text-sm text-slate-700">
          {days.map(day => <li key={day.date} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
            <time dateTime={day.date}>{formatChartDate(day.date)}</time>
            <span>{formatPrice(day.revenue)} تومان · {toPersianDigits(day.orders)} سفارش</span>
          </li>)}
        </ul>
      </details>
    </div>
  </section>;
}

export const SellerAnalyticsTab: React.FC<{ onCatalog?: () => void }> = ({ onCatalog }) => {
  const { currentStore, formatPrice, toPersianDigits } = useStore();
  const [result, setResult] = useState<{ storeId: string; data: LiveSellerAnalytics | null }>();
  const sequence = useRef(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const storeId = currentStore?.id;
  const data = result?.storeId === storeId ? result?.data : undefined;

  useEffect(() => {
    if (!storeId) return;
    const controller = new AbortController();
    const request = ++sequence.current;
    let cancelled = false;
    const isCurrent = () => !cancelled && request === sequence.current;
    setLoading(true);
    setFailed(false);
    (storeApi.getSellerAnalytics(storeId, { signal: controller.signal }) as unknown as Promise<LiveSellerAnalytics>)
      .then((data) => {
        if (!isCurrent()) return;
        setResult({ storeId, data: data || null });
        setFailed(!data);
      })
      .catch(() => {
        if (!isCurrent()) return;
        setResult({ storeId, data: null });
        setFailed(true);
      })
      .finally(() => { if (isCurrent()) setLoading(false); });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [storeId, attempt]);

  const cards = useMemo(() => {
    if (!data) return [];
    const period = data.periodComparison;
    return [
      { icon: TrendingUp, label: 'مجموع فروش (همهٔ زمان)', value: formatPrice(data.totalRevenue), unit: 'تومان', period: period ? { current: period.current.revenue, previous: period.previous.revenue, format: formatPrice, unit: 'تومان' } : undefined },
      { icon: ShoppingBag, label: 'تعداد سفارش‌ها (همهٔ زمان)', value: toPersianDigits(data.orderCount), unit: '', period: period ? { current: period.current.orders, previous: period.previous.orders, format: (v: number) => toPersianDigits(v), unit: '' } : undefined },
      { icon: DollarSign, label: 'میانگین ارزش سفارش (همهٔ زمان)', value: formatPrice(data.avgOrderValue), unit: 'تومان', period: period ? { current: period.current.avgOrderValue, previous: period.previous.avgOrderValue, format: formatPrice, unit: 'تومان' } : undefined },
      { icon: Wallet, label: 'سود تو (همهٔ زمان)', value: formatPrice(data.sellerProfit), unit: 'تومان', period: period ? { current: period.current.profit, previous: period.previous.profit, format: formatPrice, unit: 'تومان' } : undefined },
    ];
  }, [data, formatPrice, toPersianDigits]);

  const heading = <PanelTitle title="گزارش فروش" subtitle="عملکرد فروشگاهت را در طول زمان ببین." help="درآمد و تعداد خریدهای پرداخت‌شده را با دورهٔ قبل مقایسه کن. بازدیدها و روند فروش برای ۳۰ روز اخیر هستند. گزارش کالاها شامل سود پیش از برداشت و مرجوعی‌هاست." />;
  const pending = loading || result?.storeId !== storeId;
  if (pending || failed) {
    return (
      <div className="merchant-stack seller-report">
        {heading}
        {failed ? <PanelIssue retry={() => { setLoading(true); setAttempt(value => value + 1); }}>بارگذاری تحلیل فروش انجام نشد.</PanelIssue>
          : <PanelLoading label="دریافت روند فروش" rows={5} />}
      </div>
    );
  }

  const statusRows = data?.statusBreakdown ?? [];
  const productRows = data?.productRows ?? [];
  const topProducts = data?.topProducts ?? [];
  const daily = data?.daily ?? [];
  const hasData = (data?.views ?? 0) > 0 || ((data?.orderCount ?? 0) > 0) || statusRows.length > 0 || productRows.length > 0;

  if (data && !hasData) {
    return (
      <div className="merchant-stack seller-report">
        {heading}
        <PanelEmpty icon={<BarChart3 size={24} />} title="هنوز فروشی ثبت نشده است."
          detail="با اولین پرداخت، گزارش فروش اینجا نمایش داده می‌شود."
          action={<PanelAction onClick={onCatalog ?? (() => setAttempt(value => value + 1))}>{onCatalog ? 'بررسی کالاها' : 'بررسی دوباره'}</PanelAction>} />
      </div>
    );
  }

  if (!data) return null;

  const statusTotal = statusRows.reduce((sum, row) => sum + row.count, 0);

  return (
    <div className="merchant-stack seller-report">
        {heading}
      {!data.orderCount && !!data.views && <div className={panelClass}>فروشگاهت {toPersianDigits(data.views)} بازدید داشته و هنوز خریدی ثبت نشده است. موجودی و قیمت کالاها را بررسی کن. {onCatalog && <button type="button" className="min-h-11 px-3 font-bold text-brand-deep underline" onClick={onCatalog}>بررسی کالاها</button>}</div>}
      {daily.length ? <SellerSalesPeriod daily={daily} key={daily[0].date + daily.length} formatPrice={formatPrice} toPersianDigits={toPersianDigits} />
        : <p className="merchant-sheet">آمار روزانه‌ای برای این دوره ثبت نشده است.</p>}
      <dl className="merchant-strip seller-metrics">
        {cards.map(card => (
          <div key={card.label}>
            <dt>{card.label}</dt>
            <dd>{card.value}{card.unit && <small> {card.unit}</small>}</dd>
            {card.period && (
              <dd><PeriodComparison current={card.period.current} previous={card.period.previous} formatValue={card.period.format} unit={card.period.unit || undefined} toPersianDigits={toPersianDigits} /></dd>
            )}
          </div>
        ))}
      </dl>



      <section className={panelClass}>
        <div className="merchant-line"><h3>بازدید و تبدیل — ۳۰ روز اخیر</h3>
          <HelpExplainer title="بازدید و تبدیل" text="بازدید هر مرورگر در هر روز یک بار شمرده می‌شود. نرخ تبدیل از تقسیم سفارش‌های پرداخت‌شده بر تعداد بازدید به دست می‌آید." />
        </div>
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-brand-bg p-3">
          <div>
            <dt className="text-xs text-slate-600">بازدید فروشگاه</dt>
            <dd className="text-base font-bold text-slate-900">{toPersianDigits(data.views ?? 0)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-600">نرخ تبدیل بازدید به سفارش</dt>
            <dd className="text-base font-bold text-slate-900">
              {(data.views ?? 0) > 0 ? `${toPersianDigits(((data.conversionRate ?? 0) * 100).toFixed(1))}٪` : 'بازدیدی ثبت نشده'}
            </dd>
          </div>
        </dl>
      </section>

      {statusRows.length > 0 && (
        <details className={panelClass}>
          <summary className={summaryClass}>وضعیت سفارش‌های پرداخت‌شده (همهٔ زمان)</summary>
          <ul className="divide-y divide-slate-50">
            {statusRows.map((row) => (
              <li key={row.status} className="py-2 flex items-center gap-3">
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-bold text-slate-800">{STATUS_LABELS[row.status] || row.status}</span>
                  <span className="mt-1 block h-1.5 rounded-lg bg-slate-100 overflow-hidden">
                    <span className="block h-full rounded-lg bg-brand-border" style={{ width: `${statusTotal > 0 ? Math.max(2, (row.count / statusTotal) * 100) : 0}%` }} />
                  </span>
                </span>
                <span className="text-xs font-bold text-slate-900 shrink-0">{toPersianDigits(row.count)} سفارش</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <section className={panelClass + ' seller-best'}>
        <h3 className="mb-3 text-sm font-bold text-slate-800">پرفروش‌ترین محصولات (همهٔ زمان)</h3>
        {topProducts.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-4">اطلاعات جزئی محصولات هنوز ثبت نشده است.</p>
        ) : (
          <ul className="divide-y divide-slate-50">
            {topProducts.map((p, i) => (
              <li key={p.productId} className="py-3 flex items-center gap-3">
                <span className="w-6 h-6 rounded-lg bg-brand-soft border border-brand-border flex items-center justify-center text-xs font-bold text-brand-deep shrink-0">{toPersianDigits(i + 1)}</span>
                <Package className="w-4 h-4 text-slate-300 shrink-0" strokeWidth={1.5} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-slate-800 break-words">{p.name}</p>
                  <p className="text-xs text-slate-400">{toPersianDigits(p.quantity)} عدد فروخته‌شده</p>
                </div>
                <div className="text-end shrink-0">
                  <p className="text-xs font-bold text-slate-900">{formatPrice(p.revenue)}</p>
                  <p className="text-xs text-slate-400">تومان</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className={panelClass}>
        <summary id="seller-analytics-products" className={summaryClass}>همه محصولات فعال من</summary>
        <div className="merchant-line">موجودی و فروش
          <HelpExplainer title="موجودی و فروش" text="فروش و سود مجموع سفارش‌های پرداخت‌شده است. روزهای باقی‌ماندهٔ موجودی بر اساس سرعت فروش در ۳۰ روز اخیر برآورد می‌شود." />
        </div>
        {productRows.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-4">محصول فعالی در فروشگاه ثبت نشده است.</p>
        ) : (
          <div role="region" aria-labelledby="seller-analytics-products" tabIndex={0} className="overflow-x-auto rounded-lg focus-visible:ring-2 focus-visible:ring-brand">
            <table className="w-full merchant-table">
              <thead>
                <tr className="text-slate-400 text-start border-b border-slate-100">
                  <th className="py-2 pe-2 font-bold">محصول</th>
                  <th className="py-2 pe-2 font-bold">فروش</th>
                  <th className="py-2 pe-2 font-bold">مبلغ فروش</th>
                  <th className="py-2 pe-2 font-bold">سود</th>
                  <th className="py-2 pe-2 font-bold">مرجوعی</th>
                  <th className="py-2 pe-2 font-bold">بازدید ۳۰ روز</th>
                  <th className="py-2 pe-2 font-bold">تبدیل</th>
                  <th className="py-2 pe-2 font-bold">امتیاز</th>
                  <th className="py-2 pe-2 font-bold">موجودی</th>
                  <th className="py-2 font-bold">روزهای باقی‌مانده</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {productRows.map((row) => {
                  const returnPct = row.returnRate * 100;
                  const highReturn = row.returnRate > 0.1;
                  const lowDays = row.daysLeft !== null && row.daysLeft < 7;
                  return (
                    <tr key={row.productId} className="align-top">
                      <td data-label="محصول" className="py-3 pe-2 font-bold text-slate-800 break-words">
                        <span className="block break-words">{row.name}</span>
                      </td>
                      <td data-label="فروش" className="py-3 pe-2 text-slate-600">{toPersianDigits(row.quantity)} عدد</td>
                      <td data-label="مبلغ فروش" className="py-3 pe-2 font-bold text-slate-900 whitespace-nowrap">{formatPrice(row.revenue)} تومان</td>
                      <td data-label="سود" className="py-3 pe-2 text-brand-deep font-bold whitespace-nowrap">{formatPrice(row.profit)} تومان</td>
                      <td data-label="مرجوعی" className={`py-3 pe-2 whitespace-nowrap ${highReturn ? 'text-rose-600 font-bold' : 'text-slate-600'}`}>
                        {toPersianDigits(returnPct.toFixed(1))}٪
                        {row.returnedQty > 0 && <span className="block text-xs font-normal text-slate-400">{toPersianDigits(row.returnedQty)} عدد برگشتی</span>}
                        {highReturn && <span className="block text-xs">مرجوعی بالاست</span>}
                      </td>
                      <td data-label="بازدید ۳۰ روز" className="py-3 pe-2 text-slate-600 whitespace-nowrap">{toPersianDigits(row.views ?? 0)} بازدید</td>
                      <td data-label="تبدیل" className="py-3 pe-2 text-slate-600 whitespace-nowrap">
                        {(row.views ?? 0) > 0 ? (
                          <>{toPersianDigits(((row.conversionRate ?? 0) * 100).toFixed(1))}٪</>
                        ) : (
                          <span className="text-slate-400">بازدیدی ندارد</span>
                        )}
                      </td>
                      <td data-label="امتیاز" className="py-3 pe-2 text-slate-600 whitespace-nowrap">
                        {row.reviewsCount > 0 ? (
                          <span className="inline-flex items-center gap-1">
                            <Star className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                            {toPersianDigits(row.rating.toFixed(1))}
                            <span className="text-slate-400">({toPersianDigits(row.reviewsCount)} نظر)</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">نظری ندارد</span>
                        )}
                      </td>
                      <td data-label="موجودی" className="py-3 pe-2 text-slate-600">{toPersianDigits(row.stock)} عدد</td>
                      <td data-label="روزهای باقی‌مانده" className={`py-3 whitespace-nowrap ${lowDays ? 'text-rose-600 font-bold' : 'text-slate-600'}`}>
                        {row.daysLeft === null ? (
                          <span className="text-slate-400">بدون فروش اخیر</span>
                        ) : (
                          <>
                            {toPersianDigits(Math.floor(row.daysLeft))} روز
                            {lowDays && <span className="block text-xs">موجودی رو به اتمام است</span>}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </div>
  );
};
