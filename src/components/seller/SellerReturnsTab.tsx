import React, { useState, useCallback } from 'react';
import { useStore } from '../../context/StoreContext';
import { getSellerReturnPage } from '../../services/panelWorkApi';
import { isMockMode } from '../../services/apiClient';
import { toLatinDigits } from '../ProvinceCityPicker';
import { ContextSupportButton } from '../support/ContextSupportButton';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import { SupplierEmptyState, SupplierResourceState } from '../supplier/SupplierResourceState';
import { RotateCcw, Search, RefreshCw, CheckCircle2, Clock, XCircle, Package, Truck } from 'lucide-react';
import { useCursorList } from '../common/useCursorList';

// W5 (live parity): seller returns tab rebuilt to the live component
// (SellerDashboardView-MERGED.js, returns component ~byte 179800-187000).
// Live record shape is snake_case (return_code, order_number, created_at,
// items[{product_title, variant_name, qty, qc_status}], refunded_amount,
// return_shipping_amount, return_shipping_bearer, wallet_credited_amount,
// profit_locked, profit_reduced_amount). The tab is read-only: live shows
// no approve/reject actions. CamelCase fallbacks are accepted defensively
// without changing backend semantics.

// Live shared date helper shape (fa-IR, year + long month + day; '—' when
// missing/invalid), as used for Et(created_at) in the live record subline.
const formatReturnDate = (value: string): string => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
};

// Live return status map (gs in the live bundle).
const STATUS_MAP: Record<string, { label: string; cls: string; Icon: any }> = {
  requested: { label: 'درخواست‌شده', cls: 'text-amber-700 bg-amber-50 border-amber-200', Icon: Clock },
  approved: { label: 'تأییدشده', cls: 'text-brand-deep bg-brand-soft border-brand-border', Icon: CheckCircle2 },
  rejected: { label: 'ردشده', cls: 'text-rose-700 bg-rose-50 border-rose-200', Icon: XCircle },
  shipped: { label: 'در مسیر مرجوعی', cls: 'text-brand-deep bg-brand-soft border-brand-border', Icon: Truck },
  received: { label: 'دریافت‌شده', cls: 'text-brand-deep bg-brand-soft border-brand-border', Icon: Package },
  refunded: { label: 'بازپرداخت‌شده', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200', Icon: CheckCircle2 },
  completed: { label: 'تکمیل‌شده', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200', Icon: CheckCircle2 },
  cancelled: { label: 'لغوشده', cls: 'text-slate-500 bg-slate-100 border-slate-200', Icon: XCircle },
};
const UNKNOWN_STATUS = { label: 'وضعیت در دست بررسی', cls: 'text-slate-500 bg-slate-100 border-slate-200', Icon: Clock };
const actionClass = 'min-h-11 shrink-0 rounded-xl border border-brand-border px-3 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50';

// Live QC badge (jn in the live bundle): ok "سالم", defective "معیوب",
// anything else "در انتظار بررسی".
const QcBadge: React.FC<{ status: string | undefined }> = ({ status }) => {
  if (status === 'ok') {
    return (
      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">سالم</span>
    );
  }
  if (status === 'defective') {
    return (
      <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">معیوب</span>
    );
  }
  return (
    <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">در انتظار بررسی</span>
  );
};

// Live return-shipping bearer line (fn in the live bundle).
const bearerLine = (bearer: string | undefined): string | null => {
  switch (bearer) {
    case 'supplier':
      return 'سهم هزینه بر عهدهٔ تأمین‌کننده است.';
    case 'customer':
      return 'سهم هزینه بر عهدهٔ مشتری است.';
    case 'mixed':
      return 'هزینه مرجوعی ترکیبی است (بخشی تأمین‌کننده، بخشی مشتری)';
    default:
      return null;
  }
};

// Accept the live snake_case record first, with camelCase fallbacks.
const normalizeReturn = (raw: any): any => ({
  ...raw,
  id: raw.id ?? raw.returnId ?? raw.return_id ?? '',
  returnCode: raw.return_code ?? raw.returnCode ?? '',
  orderNumber: raw.order_number ?? raw.orderNumber ?? raw.orderId ?? raw.order_id ?? '',
  trackingNumber: raw.tracking_number ?? raw.trackingNumber ?? '',
  createdAt: raw.created_at ?? raw.createdAt ?? '',
  status: raw.status ?? '',
  items: (raw.items || []).map((it: any) => ({
    ...it,
    productTitle: it.product_title ?? it.productTitle ?? it.title ?? '',
    variantName: it.variant_name ?? it.variantName ?? '',
    qty: it.qty ?? it.quantity ?? 0,
    qcStatus: it.qc_status ?? it.qcStatus,
  })),
  refundedAmount: raw.refunded_amount ?? raw.refundedAmount ?? null,
  returnShippingAmount: raw.return_shipping_amount ?? raw.returnShippingAmount ?? null,
  returnShippingBearer: raw.return_shipping_bearer ?? raw.returnShippingBearer,
  walletCreditedAmount: raw.wallet_credited_amount ?? raw.walletCreditedAmount ?? null,
  profitLocked: raw.profit_locked ?? raw.profitLocked ?? false,
  profitReducedAmount: raw.profit_reduced_amount ?? raw.profitReducedAmount ?? 0,
});

export const SellerReturnsTab: React.FC<{ onWallet?: () => void; onOrder?: (order: string) => void }> = ({ onWallet, onOrder }) => {
  const { currentStore, formatPrice, toPersianDigits } = useStore();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const fetchPage = useCallback(async (cursor: string, signal: AbortSignal) => {
    if (isMockMode() || !currentStore?.slug) return { items: [], nextCursor: '' };
    return getSellerReturnPage(currentStore.slug, { search, cursor, signal });
  }, [currentStore?.slug, search]);
  const { items, loading, pending, error, refresh, retry, loadMore } = useCursorList(fetchPage, 'دریافت مرجوعی‌های فروشگاه انجام نشد.');
  const [statusFilter, setStatusFilter] = useState("");
  const returns = items.map(normalizeReturn).filter(row => !statusFilter || row.status === statusFilter);

  return (
    <div className="space-y-4 pb-6 sm:space-y-5">
      <SupplierSectionHeading title="مرجوعی‌های مشتریان" description="وضعیت مرجوعی‌ها و اثرشان روی سود فروشگاهت را ببین. بررسی کالا و بازپرداخت با پلتفرم است." icon={<RotateCcw />} help="مرجوعی‌ها به انبار مرکزی برمی‌گردند و بررسی کالا و بازپرداخت با پلتفرم است. اثر هر مرجوعی روی سودت همین‌جا دیده می‌شود؛ کالای معیوب یا اشتباه از موجودی تأمین‌کننده کم می‌شود، نه از سود تو." />

      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex items-center gap-2">
          <form role="search" className="flex min-w-0 flex-1 items-center gap-2" onSubmit={event => {
            event.preventDefault();
            setSearch(toLatinDigits(query.trim()).toLowerCase());
          }}>
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute inset-s-3 top-3.5 size-4 text-slate-500" strokeWidth={1.5} />
              <input type="search" aria-label="جستجوی مرجوعی‌ها" enterKeyHint="search" placeholder="کد مرجوعی یا شماره سفارش"
                value={query} onChange={e => setQuery(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-brand-bg ps-9 pe-3 text-sm focus:bg-white focus-visible:ring-2 focus-visible:ring-brand" />
            </div>
            <button type="submit" className={actionClass}>جستجو</button>
          </form>
          <button type="button" onClick={refresh} disabled={pending} aria-label="تازه‌سازی مرجوعی‌ها"
            className="grid size-11 shrink-0 place-items-center rounded-xl border border-brand-border text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">
            <RefreshCw aria-hidden="true" className="size-4" strokeWidth={1.5} />
          </button>
        </div>
        <label className="flex flex-wrap items-center gap-2 text-sm">وضعیت در نتایج دریافت‌شده<select className="min-h-11 rounded-xl border border-brand-border bg-white px-3" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="">همه</option>{Object.entries(STATUS_MAP).map(([value, info]) => <option key={value} value={value}>{info.label}</option>)}</select></label>
        {search && <button type="button" className={actionClass} onClick={() => { setQuery(''); setSearch(''); }}>پاک کردن جستجو</button>}
      </div>

      <SupplierResourceState loading={loading} error={error} retry={retry} />

      {!loading && !error && returns.length === 0 && (
        statusFilter ? <p role="status">در نتایج دریافت‌شده موردی با این وضعیت نیست.</p> : search ? <SupplierEmptyState icon={<RotateCcw />} title="با این جستجو مرجوعی‌ای پیدا نشد." />
          : <SupplierEmptyState icon={<RotateCcw />} title="هنوز مرجوعی‌ای برای فروشگاهت ثبت نشده است." description="وقتی مشتری کالایی را مرجوع کند، وضعیتش اینجا نمایش داده می‌شود." />
      )}

      {returns.map((r: any) => {
        const status = STATUS_MAP[r.status] ?? UNKNOWN_STATUS;
        const StatusIcon = status.Icon;
        const bearer = bearerLine(r.returnShippingBearer);
        return (
          <article key={r.id || r.returnCode} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-slate-900">مرجوعی <bdi dir="ltr" className="break-all font-mono">{r.returnCode || String(r.id).slice(0, 8)}</bdi></h3>
                <p className="mt-1 text-xs text-slate-600">
                  سفارش <bdi dir="ltr" className="break-all">{r.orderNumber}</bdi> · <time dateTime={r.createdAt || undefined}>{formatReturnDate(r.createdAt)}</time>
                </p>
              </div>
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs font-bold ${status.cls}`}>
                <StatusIcon aria-hidden="true" className="size-3 shrink-0" />
                {status.label}
              </span>
            </div>

            {r.trackingNumber && <p className="text-xs text-slate-600">شماره مرسولهٔ برگشتی <bdi dir="ltr" className="break-all font-mono font-bold text-brand-deep">{r.trackingNumber}</bdi></p>}
            {onOrder && r.orderNumber && <button className={actionClass} type="button" onClick={() => onOrder(String(r.orderNumber))}>دیدن سفارش مرتبط</button>}
            {onWallet && <button className={actionClass} type="button" onClick={onWallet}>بررسی گردش حساب</button>}
            {r.profitLocked ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800">با باز بودن این مرجوعی، سود سفارش در انتظار آزادسازی است.</p>
            ) : r.profitReducedAmount > 0 ? (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-bold text-rose-800">{formatPrice(r.profitReducedAmount)} تومان از سود این سفارش کسر شد.</p>
            ) : null}

            <ul className="space-y-1">
              {(r.items || []).map((item: any, idx: number) => (
                <li key={item.id ?? idx} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-bg px-3 py-2 text-sm">
                  <span className="min-w-0 break-words font-bold text-slate-700">
                    {item.productTitle || 'کالای مرجوعی'}
                    {item.variantName ? ` — ${item.variantName}` : ''}
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-500">{toPersianDigits(item.qty)} عدد</span>
                    {(item.qcStatus === 'ok' || item.qcStatus === 'defective' || !['cancelled', 'rejected'].includes(r.status)) && <QcBadge status={item.qcStatus} />}
                  </span>
                </li>
              ))}
            </ul>

            {(r.refundedAmount != null || r.returnShippingAmount != null || bearer || r.walletCreditedAmount != null) && (
              <details>
                <summary className="min-h-11 cursor-pointer rounded-xl px-2 py-2.5 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">جزئیات بازپرداخت و هزینهٔ مرجوعی</summary>
                <dl className="space-y-1 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
                  {r.refundedAmount != null && <div className="flex flex-wrap justify-between gap-x-4">
                    <dt>بهای برگشتی</dt>
                    <dd className="font-bold text-slate-800">{formatPrice(r.refundedAmount)} تومان</dd>
                  </div>}
                  {r.returnShippingAmount != null && (
                    <div className="flex flex-wrap justify-between gap-x-4">
                      <dt>هزینه مرجوعی</dt>
                      <dd className="font-bold text-slate-800">{formatPrice(r.returnShippingAmount)} تومان</dd>
                      {bearer && <dd className="w-full text-xs leading-6">{bearer}</dd>}
                    </div>
                  )}
                  {r.returnShippingAmount == null && bearer && <div><dt className="sr-only">پرداخت‌کنندهٔ هزینهٔ مرجوعی</dt><dd>{bearer}</dd></div>}
                  {r.walletCreditedAmount != null && (
                    <div className="flex flex-wrap justify-between gap-x-4 border-t border-slate-200 pt-1">
                      <dt>{r.walletCreditedAmount < 0 ? 'کسر خالص از کیف پول مشتری' : 'واریز خالص به کیف پول مشتری'}</dt>
                      <dd className="font-bold text-slate-800">{formatPrice(Math.abs(r.walletCreditedAmount))} تومان</dd>
                    </div>
                  )}
                </dl>
              </details>
            )}

            <ContextSupportButton role="seller" kind="return" referenceId={r.id} storeId={currentStore.id} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-brand-border px-2.5 text-xs font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand" />
          </article>
        );
      })}
      {loadMore && <button type="button" onClick={loadMore} disabled={pending} className={actionClass}>{pending ? 'در حال دریافت مرجوعی‌های قدیمی‌تر…' : 'بارگذاری مرجوعی‌های قدیمی‌تر'}</button>}
    </div>
  );
};
