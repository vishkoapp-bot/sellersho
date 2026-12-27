import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { getSellerOrderPage } from '../../services/panelWorkApi';
import { isMockMode } from '../../services/apiClient';
import { OrderDetailModal } from '../common/OrderDetailModal';
import { ContextSupportButton } from '../support/ContextSupportButton';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import { SupplierEmptyState, SupplierResourceState } from '../supplier/SupplierResourceState';
import { normalizeGeoName, toLatinDigits } from '../ProvinceCityPicker';
import { useCursorList } from '../common/useCursorList';
import { sellerOrderEarnings, sellerOrderPaymentLabel } from '../../utils/orderPresentation';
import type { Order } from '../../types';
import { Package, Truck, CheckCircle2, Clock, Search, Eye, AlertCircle, XCircle } from 'lucide-react';

const ORDER_FILTERS = [
  { followUp: false, label: 'همه سفارش‌ها' },
  { followUp: true, label: 'نیازمند پیگیری' },
] as const;

const primaryActionClass = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-brand-deep px-3 py-2 text-sm font-bold text-white hover:bg-brand focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2';
const secondaryActionClass = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-brand-border px-3 py-2 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand';

// Live shared date helper shape (fa-IR, year + long month + day; '—' when
// missing/invalid), as used for Et(createdAt) in the live row header.
const formatOrderDate = (value: string): string => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
};

// Live order normalizer is a light camelCase pass-through (the live API
// already serves camelCase); accept snake_case defensively so a raw
// backend row still renders, without changing any field semantics.
export const normalizeOrder = (raw: any): any => {
  const ci = raw.customerInfo || {};
  return {
    ...raw,
    orderNumber: String(raw.orderNumber ?? raw.order_number ?? ''),
    trackingCode: String(raw.trackingCode ?? raw.tracking_code ?? ''),
    trackingNumber: String(raw.trackingNumber ?? raw.tracking_number ?? ''),
    createdAt: raw.createdAt ?? raw.created_at ?? '',
    payableAmount: raw.payableAmount ?? raw.payable_amount ?? raw.totalAmount ?? raw.total_amount ?? 0,
    dropshipperProfit: raw.dropshipperProfit ?? raw.dropshipper_profit,
    profitReleased: raw.profitReleased ?? raw.profit_released,
    paymentStatus: raw.paymentStatus ?? raw.payment_status ?? null,
    disputeReason: raw.disputeReason ?? raw.dispute_reason,
    customerInfo: {
      ...ci,
      province: ci.province ?? raw.customerProvince ?? raw.customer_province ?? '',
      city: ci.city ?? raw.customerCity ?? raw.customer_city ?? '',
    },
    items: (raw.items || []).map((it: any) => {
      const title = it.product?.title || it.productTitle || it.product_title;
      return {
        ...it,
        product: title ? { ...it.product, title } : undefined,
        variantName: it.variant?.name ?? it.variant_name ?? it.variantName ?? '',
      };
    }),
  };
};

const PaymentStatusBadge: React.FC<{ order: Pick<Order, 'status' | 'paymentStatus'> }> = ({ order }) => {
  const label = sellerOrderPaymentLabel(order);
  if (!label) return null;
  const paid = order.paymentStatus === 'paid' || order.paymentStatus === 'refunded';
  const failed = order.paymentStatus === 'failed';
  const waiting = order.status !== 'cancelled' && order.paymentStatus === 'pending';
  const tone = paid ? 'text-brand-deep bg-brand-soft border-brand-border'
    : failed ? 'text-rose-800 bg-rose-50 border-rose-200'
    : waiting ? 'text-amber-800 bg-amber-50 border-amber-200'
    : 'text-slate-600 bg-slate-100 border-slate-200';
  const Icon = paid ? CheckCircle2 : failed ? XCircle : Clock;
  return (
    <span className={'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ' + tone}>
      <Icon aria-hidden="true" className="size-3" />
      <span>{label}</span>
    </span>
  );
};

interface SellerOrdersTabProps {
  onNavigateTab?: (tab: string) => void;
  storefrontHref?: string;
  followUpOnly?: boolean;
  onFollowUpChange?: (enabled: boolean) => void;
}

const orderStatusLabels: Record<string, string> = {
  cancelled: 'لغو شده',
  delivered_confirmed: 'به دست مشتری رسید',
  delivered: 'به دست مشتری رسید',
  delivered_unconfirmed: 'رسیده؛ منتظر تأیید مشتری',
  delivery_disputed: 'مشتری گفته به دستش نرسیده',
  shipped: 'فرستاده شده؛ در راه است',
  processing: 'در حال آماده‌سازی',
  picking: 'در حال آماده‌سازی',
  picked: 'در حال بسته‌بندی',
  packed: 'آمادهٔ ارسال',
};

const orderStatusLabel = (status: string, paymentStatus?: string) => status === 'pending'
  ? (paymentStatus === 'paid' ? 'در صف آماده‌سازی' : 'سفارش ثبت شده')
  : (orderStatusLabels[status] ?? 'وضعیت سفارش در دست بررسی');

export const SellerOrdersTab: React.FC<SellerOrdersTabProps> = ({ onNavigateTab, storefrontHref, followUpOnly = false, onFollowUpChange }) => {
  const { orders, currentStore, formatPrice, toPersianDigits } = useStore();
  const saved = window.history.state?.sellerOrderQuery;
  const initialQuery = saved?.shop === currentStore.id && typeof saved?.term === 'string' ? saved.term : '';
  const [searchTerm, setSearchTerm] = useState(initialQuery);
  const [search, setSearch] = useState(initialQuery);
  const applySearch = (term: string) => {
    window.history.replaceState({ ...window.history.state, sellerOrderQuery: { shop: currentStore.id, term } }, '');
    setSearch(term);
  };
  const [selectedOrder, setSelectedOrder] = useState<ReturnType<typeof normalizeOrder> | null>(null);
  const lastOrder = useRef<typeof selectedOrder>(null);
  const closingDetails = useRef(false);
  const storeId = currentStore.id;
  useEffect(() => {
    const restoreDetails = (event: PopStateEvent) => {
      const marker = event.state?.sellerOrderPanel;
      const order = lastOrder.current;
      closingDetails.current = false;
      setSelectedOrder(marker?.shop === storeId && marker?.order === order?.id ? order : null);
    };
    window.addEventListener('popstate', restoreDetails);
    return () => window.removeEventListener('popstate', restoreDetails);
  }, [storeId]);
  function showDetails(order: ReturnType<typeof normalizeOrder>) {
    const historyState = window.history.state;
    const state = { ...historyState, sellerOrderPanel: { shop: storeId, order: order.id } };
    if (historyState?.sellerOrderPanel?.shop === storeId) window.history.replaceState(state, '');
    else window.history.pushState(state, '');
    lastOrder.current = order;
    setSelectedOrder(order);
  }
  function closeDetails() {
    if (closingDetails.current) return;
    if (window.history.state?.sellerOrderPanel?.shop === storeId) {
      closingDetails.current = true;
      window.history.back();
    } else setSelectedOrder(null);
  }
  const mockOrders = isMockMode() ? orders : undefined;
  const fetchPage = useCallback(async (cursor: string, signal: AbortSignal) => {
    if (mockOrders) return {
      items: mockOrders
        .filter(order => order.storeId === currentStore.id || currentStore.ownerType === 'central')
        .map(normalizeOrder)
        .filter(order => (!followUpOnly || (order.paymentStatus === 'paid' && ['delivery_disputed', 'delivered_unconfirmed'].includes(order.status))) &&
          [order.orderNumber, order.trackingCode, order.trackingNumber, order.customerInfo.city].some(value =>
            toLatinDigits(normalizeGeoName(String(value))).toLowerCase().includes(search))),
      nextCursor: '',
    };
    if (!currentStore?.slug) return { items: [], nextCursor: '' };
    return getSellerOrderPage(currentStore.slug, { work: followUpOnly ? 'follow-up' : undefined, search, cursor, signal });
  }, [currentStore?.slug, currentStore?.id, currentStore?.ownerType, mockOrders, followUpOnly, search]);
  const { items, loading, pending, error, retry, loadMore } = useCursorList(fetchPage, 'دریافت سفارش‌های فروشگاه انجام نشد.');
  const filteredOrders = items.map(normalizeOrder);
  const clearSearch = () => { applySearch(''); setSearchTerm(''); };

  const getStatusBadge = (status: string, paymentStatus?: string, disputeReason?: string) => {
    const label = orderStatusLabel(status, paymentStatus);
    switch (status) {
      case 'cancelled':
        return (
          <span className="text-[10px] font-bold text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full flex items-center gap-1">
            <XCircle className="w-3 h-3" />
            <span>{label}</span>
          </span>
        );
      case 'delivered_confirmed':
      case 'delivered':
        return (
          <span className="text-[10px] font-bold text-brand-deep bg-brand-soft border border-brand-border px-2 py-0.5 rounded-full flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3 text-brand-deep" strokeWidth={1.5} />
            <span>{label}</span>
          </span>
        );
      case 'delivered_unconfirmed':
        return (
          <span className="text-[10px] font-bold text-brand-deep bg-brand-soft border border-brand-border px-2 py-0.5 rounded-full flex items-center gap-1">
            <Clock className="w-3 h-3 text-brand-deep" />
            <span>{label}</span>
          </span>
        );
      case 'delivery_disputed':
        return (
          <span className="inline-flex flex-col gap-0.5">
            <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full flex items-center gap-1">
              <AlertCircle className="w-3 h-3" />
              <span>{label}</span>
            </span>
            {disputeReason ? (
              <span className="text-[10px] font-normal text-rose-700 leading-relaxed">دلیل ثبت‌شده: {disputeReason}</span>
            ) : null}
          </span>
        );
      case 'shipped':
        return (
          <span className="text-[10px] font-bold text-brand-deep bg-brand-soft border border-brand-border px-2 py-0.5 rounded-full flex items-center gap-1">
            <Truck className="w-3 h-3" />
            <span>{label}</span>
          </span>
        );
      default:
        return (
          <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full flex items-center gap-1">
            <Clock className="w-3 h-3" />
            <span>{label}</span>
          </span>
        );
    }
  };

  return (
    <div className="space-y-4 pb-6 sm:space-y-5">
      <SupplierSectionHeading title="سفارش‌های من" description="وضعیت ارسال، پرداخت و سود سفارش‌های فروشگاهت را پیگیری کن. ارسال کالا با پلتفرم است." icon={<Truck />} help="سفارش‌های فروشگاهت اینجاست. «نیازمند پیگیری» یعنی اختلاف تحویل یا منتظر تأیید مشتری؛ اول آن‌ها را ببین. خرید، انبار و ارسال کالا با پلتفرم است و سود هر سفارش بعد از پایان مهلت مرجوعی آزاد می‌شود." />

      <div className="panel-surface space-y-3 p-3 sm:p-4">
        <form role="search" className="flex items-center gap-2" onSubmit={event => {
          event.preventDefault();
          applySearch(toLatinDigits(normalizeGeoName(searchTerm)).toLowerCase());
        }}>
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-3.5 size-4 text-[var(--ui-muted)]" strokeWidth={1.75} />
            <input type="search" name="orderSearch" aria-label="جستجوی سفارش‌ها" autoComplete="off" enterKeyHint="search" placeholder="شماره سفارش، شهر یا کد رهگیری"
              value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-brand-border bg-brand-bg ps-9 pe-3 text-base focus:bg-white sm:text-sm" />
          </div>
          <button type="submit" className={secondaryActionClass}>جستجو</button>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label="وضعیت سفارش" className="flex flex-wrap gap-2">
            {ORDER_FILTERS.map(({ followUp, label }) => (
              <button key={label} type="button" aria-pressed={followUpOnly === followUp} onClick={() => onFollowUpChange?.(followUp)}
                className={`min-h-11 rounded-xl border px-3 text-sm font-bold transition-colors ${followUpOnly === followUp ? 'border-brand-deep bg-brand-soft text-brand-deep' : 'border-brand-border text-brand-deep hover:bg-brand-soft'}`}>
                {label}
              </button>
            ))}
          </div>
          {search && <button type="button" onClick={clearSearch} className={secondaryActionClass}>پاک کردن جستجو</button>}
        </div>
      </div>

      <SupplierResourceState loading={loading} error={error} retry={retry} />
      {!loading && !error && filteredOrders.length === 0 && (
        search ? <SupplierEmptyState icon={<Package />} title="با این جستجو سفارشی پیدا نشد." />
          : followUpOnly ? <SupplierEmptyState icon={<Package />} title="سفارشی در صف پیگیری نیست."
            action={<button type="button" onClick={() => onFollowUpChange?.(false)} className={secondaryActionClass}>دیدن همه سفارش‌ها</button>} />
            : <SupplierEmptyState icon={<Package />} title="هنوز سفارشی نداری" description="برای اولین فروش، لینک فروشگاهت را با مشتری‌ها به اشتراک بگذار."
              action={(onNavigateTab || storefrontHref) && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {onNavigateTab && <button type="button" onClick={() => onNavigateTab('links')} className={primaryActionClass}>گرفتن لینک فروشگاه</button>}
                  {storefrontHref && <a href={storefrontHref} target="_blank" rel="noopener noreferrer" className={secondaryActionClass}
                    aria-label="مشاهدهٔ فروشگاه من در زبانهٔ جدید">مشاهدهٔ فروشگاه من</a>}
                </div>
              )} />
      )}
      {filteredOrders.length > 0 && (
        <div className="space-y-2.5">
          {filteredOrders.map((order) => {
            const earnings = sellerOrderEarnings(order);
            return (
            <article
              key={order.id}
              className="panel-surface space-y-3 p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-brand-border pb-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-brand-deep">سفارش <bdi dir="ltr" className="break-all font-mono">{order.orderNumber}</bdi></h3>
                  <time dateTime={order.createdAt || undefined} className="mt-1 block text-xs text-slate-600">{formatOrderDate(order.createdAt)}</time>
                </div>
                <div className="flex flex-wrap items-start gap-1.5">
                  {getStatusBadge(order.status, order.paymentStatus, order.disputeReason)}
                  <PaymentStatusBadge order={order} />
                </div>
              </div>

              {order.paymentStatus === "paid" && ["delivery_disputed", "delivered_unconfirmed"].includes(order.status) && <p className="rounded-xl bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                {order.status === "delivery_disputed" ? "تحویل مورد اختلاف است. جزئیات را بررسی کن و شماره سفارش را برای پشتیبانی بفرست." : "در انتظار تأیید مشتری است. وضعیت تحویل را از جزئیات سفارش بررسی کن."}
                {order.createdAt && Number.isFinite(Date.parse(order.createdAt)) && <> · {toPersianDigits(Math.max(0, Math.floor((Date.now() - Date.parse(order.createdAt)) / 86400000)))} روز از ثبت سفارش</>}
              </p>}
              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-brand-border bg-brand-bg p-3 text-sm">
                <div className="min-w-0">
                  <dt className="text-xs text-slate-600">مبلغ سفارش</dt>
                  <dd className="break-words font-bold tabular-nums text-slate-800">{formatPrice(order.payableAmount)} تومان</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-slate-600">{earnings.label}</dt>
                  <dd className={'break-words font-bold tabular-nums ' + (earnings.released ? 'text-brand-deep' : 'text-slate-800')}>
                    {earnings.amount == null ? '—' : formatPrice(earnings.amount) + ' تومان'}
                  </dd>
                </div>
              </dl>

              {(order.customerInfo.province || order.customerInfo.city || order.trackingNumber || order.trackingCode) && (
                <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600">
                  {(order.customerInfo.province || order.customerInfo.city) && <div className="flex flex-wrap gap-1"><dt>مقصد</dt><dd className="font-bold text-slate-800">{[order.customerInfo.province, order.customerInfo.city].filter(Boolean).join('، ')}</dd></div>}
                  {order.trackingNumber && <div className="flex min-w-0 flex-wrap gap-1"><dt>شماره مرسوله</dt><dd><bdi dir="ltr" className="break-all font-mono font-bold text-brand-deep">{order.trackingNumber}</bdi></dd></div>}
                  {order.trackingCode && order.trackingCode !== order.trackingNumber && <div className="flex min-w-0 flex-wrap gap-1"><dt>کد پیگیری سفارش</dt><dd><bdi dir="ltr" className="break-all font-mono font-bold text-brand-deep">{order.trackingCode}</bdi></dd></div>}
                </dl>
              )}

              {order.items.length > 0 && (
                <ul className="divide-y divide-slate-100 text-xs text-slate-600">
                  {order.items.map((item: any, idx: number) => (
                    <li key={idx} className="flex items-start justify-between gap-3 py-1.5">
                      <span className="min-w-0 break-words">
                        {item.product?.title || 'کالای سفارشی'}
                        {item.variantName ? <span> — {item.variantName}</span> : null}
                      </span>
                      <span className="shrink-0 font-bold">{toPersianDigits(item.quantity)} عدد</span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap items-start gap-x-3 gap-y-1 border-t border-slate-100 pt-3">
                <button type="button" onClick={() => showDetails(order)} className={primaryActionClass}>
                  <Eye aria-hidden="true" className="size-4" strokeWidth={1.5} />
                  دیدن جزئیات
                </button>
                {!isMockMode() && (
                  <details className="min-w-0">
                    <summary className="min-h-11 cursor-pointer rounded-xl px-2 py-2.5 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">پشتیبانی</summary>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <ContextSupportButton role="seller" kind="order" referenceId={order.id} storeId={currentStore.id} />
                      {order.trackingCode && order.paymentStatus === 'paid' && <ContextSupportButton role="seller" kind="shipment" referenceType="order_fulfillment" referenceId={order.id} storeId={currentStore.id} />}
                    </div>
                  </details>
                )}
              </div>
            </article>
            );
          })}
        </div>
      )}

      {loadMore && <button type="button" onClick={loadMore} disabled={pending} className={`${secondaryActionClass} disabled:opacity-60`}>{pending ? 'در حال دریافت سفارش‌های قدیمی‌تر…' : 'بارگذاری سفارش‌های قدیمی‌تر'}</button>}

      <OrderDetailModal
        isOpen={!!selectedOrder}
        order={selectedOrder}
        hideSensitiveCustomerInfo={true}
        statusLabel={selectedOrder ? orderStatusLabel(selectedOrder.status, selectedOrder.paymentStatus) : undefined}
        trackingNumber={selectedOrder?.trackingNumber}
        onClose={closeDetails}
      />
    </div>
  );
};
