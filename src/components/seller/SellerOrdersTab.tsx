import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { getSellerOrderPage } from '../../services/panelWorkApi';
import { isMockMode } from '../../services/apiClient';
import { OrderDetailModal } from '../common/OrderDetailModal';
import { ContextSupportButton } from '../support/ContextSupportButton';
import { fa, PanelTitle, PanelLoading, PanelIssue, PanelAction, PanelEmpty } from '../common/MerchantUI';
import { normalizeGeoName, toLatinDigits } from '../ProvinceCityPicker';
import { useCursorList } from '../common/useCursorList';
import { sellerTrackingCode, sellerOrderEarnings, sellerOrderPaymentLabel } from '../../utils/orderPresentation';
import type { Order } from '../../types';
import { Package, Truck, CheckCircle2, Clock, Search, Eye, AlertCircle, XCircle } from 'lucide-react';

const ORDER_FILTERS = [
  { followUp: false, label: 'همه سفارش‌ها' },
  { followUp: true, label: 'نیازمند پیگیری' },
] as const;

const secondaryActionClass = 'merchant-link';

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
  return {
    ...raw,
    orderNumber: String(raw.orderNumber ?? raw.order_number ?? ''),
    trackingCode: String(raw.trackingCode ?? raw.tracking_code ?? ''),
    trackingNumber: String(raw.trackingNumber ?? raw.tracking_number ?? ''),
    createdAt: raw.createdAt ?? raw.created_at ?? '',
    payableAmount: raw.payableAmount ?? raw.payable_amount ?? raw.totalAmount ?? raw.total_amount,
    dropshipperProfit: raw.dropshipperProfit ?? raw.dropshipper_profit,
    profitReleased: raw.profitReleased ?? raw.profit_released,
    paymentStatus: raw.paymentStatus ?? raw.payment_status ?? null,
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
  const tone = failed || waiting ? ' merchant-warning' : '';
  const Icon = paid ? CheckCircle2 : failed ? XCircle : Clock;
  return (
    <span className={'merchant-tag' + tone}>
      <Icon aria-hidden="true" className="size-4" />
      <span>{label}</span>
    </span>
  );
};

interface SellerOrdersTabProps {
  onNavigateTab?: (tab: string) => void;
  onAddProduct?: () => void;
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

export const SellerOrdersTab: React.FC<SellerOrdersTabProps> = ({ onNavigateTab, onAddProduct, storefrontHref, followUpOnly = false, onFollowUpChange }) => {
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
          [order.orderNumber, order.trackingCode, order.trackingNumber].some(value =>
            toLatinDigits(normalizeGeoName(String(value))).toLowerCase().includes(search))),
      nextCursor: '',
    };
    if (!currentStore?.slug) return { items: [], nextCursor: '' };
    return getSellerOrderPage(currentStore.slug, { work: followUpOnly ? 'follow-up' : undefined, search, cursor, signal });
  }, [currentStore?.slug, currentStore?.id, currentStore?.ownerType, mockOrders, followUpOnly, search]);
  const { items, loading, pending, error, retry, loadMore } = useCursorList(fetchPage, 'دریافت سفارش‌های فروشگاه انجام نشد.');
  const filteredOrders = items.map(normalizeOrder);
  const clearSearch = () => { applySearch(''); setSearchTerm(''); };

  const needsProduct = currentStore.activeProductIds?.length === 0 && onAddProduct;
  const getStatusBadge = (status: string, paymentStatus?: string) => {
    const problem = status === 'delivery_disputed';
    const Icon = status === 'cancelled' ? XCircle : status === 'shipped' ? Truck
      : status === 'delivered' || status === 'delivered_confirmed' ? CheckCircle2 : problem ? AlertCircle : Clock;
    return <>
      <span className={problem ? 'merchant-tag merchant-warning' : 'merchant-tag'}>
        <Icon aria-hidden="true" size={16} />{orderStatusLabel(status, paymentStatus)}
      </span>
    </>;
  };

  return (
    <div className="merchant-stack seller-orders">
      <PanelTitle title={followUpOnly ? 'پیگیری سفارش' : 'سفارش‌ها'} subtitle={followUpOnly ? 'وضعیت تحویل را بررسی کن و اگر مشکلی هست به پشتیبانی پیام بده.' : 'آماده‌سازی و ارسال با سلرشو است.'}
        status={!loading && !error && filteredOrders.length > 0 ? `${fa(filteredOrders.length)} سفارش دریافت شد` : undefined}
        help="سفارش‌های دارای اختلاف تحویل یا در انتظار تأیید خریدار در بخش نیازمند پیگیری قرار دارند. آماده‌سازی و ارسال با پلتفرم است. سود هر سفارش پس از پایان مهلت مرجوعی آزاد می‌شود." />
      <div className="merchant-stack seller-order-body">
      <div role="group" aria-label="وضعیت سفارش" className="merchant-tabs">
        {ORDER_FILTERS.map(({ followUp, label }) => (
          <button key={label} type="button" aria-pressed={followUpOnly === followUp}
            onClick={() => onFollowUpChange?.(followUp)}>{label}</button>
        ))}
      </div>
      <form role="search" className="merchant-line flex-wrap" onSubmit={event => {
        event.preventDefault();
        applySearch(toLatinDigits(normalizeGeoName(searchTerm)).toLowerCase());
      }}>
        <label className="merchant-search">
          <Search aria-hidden="true" size={20} />
          <input type="search" name="orderSearch" aria-label="جستجوی سفارش‌ها" autoComplete="off"
            enterKeyHint="search" placeholder="شمارهٔ سفارش یا کد رهگیری"
            value={searchTerm} onChange={event => setSearchTerm(event.target.value)} />
        </label>
        <button type="submit" className={secondaryActionClass}>جستجو</button>
        {search && (filteredOrders.length > 0 || loading || error) &&
          <button type="button" className="merchant-link" onClick={clearSearch}>پاک کردن جستجو</button>}
      </form>
      {loading && <PanelLoading label="دریافت سفارش‌های فروشگاه" rows={4} />}
      {error && <PanelIssue retry={retry}>{error}</PanelIssue>}
      {!loading && !error && filteredOrders.length === 0 && (
        search ? <PanelEmpty title="با این جستجو سفارشی پیدا نشد." detail="شمارهٔ سفارش یا کد رهگیری را بررسی کن."
          action={<PanelAction secondary onClick={clearSearch}>پاک کردن جستجو</PanelAction>} />
          : followUpOnly ? <PanelEmpty title="سفارشی در صف پیگیری نیست." detail="وضعیت تحویل بقیهٔ سفارش‌ها را در فهرست کامل ببین."
            action={<PanelAction onClick={() => onFollowUpChange?.(false)}>دیدن همه سفارش‌ها</PanelAction>} />
            : <PanelEmpty title="هنوز سفارشی نداری" icon={<Package size={24} aria-hidden="true" />}
              detail={needsProduct ? 'برای شروع، کالای قابل فروش به ویترینت اضافه کن.' : 'لینک فروشگاهت را با مشتری‌ها به اشتراک بگذار.'}
              action={needsProduct ? <PanelAction arrow onClick={onAddProduct}>افزودن اولین محصول</PanelAction>
                : onNavigateTab ? <PanelAction arrow onClick={() => onNavigateTab('links')}>گرفتن لینک فروشگاه</PanelAction>
                  : storefrontHref ? <a href={storefrontHref} target="_blank" rel="noopener noreferrer" className="merchant-link"
                    aria-label="مشاهدهٔ فروشگاه من در زبانهٔ جدید">مشاهدهٔ فروشگاه من</a>
                    : <PanelAction secondary onClick={retry}>بررسی دوباره</PanelAction>} />
      )}
      {filteredOrders.length > 0 && (
        <div className="merchant-records shop-order-list">
          <div className="shop-columns" aria-hidden="true">
            <span>سفارش و تاریخ</span><span>وضعیت و پرداخت</span><span>مبلغ و سود</span><span>عملیات</span>
          </div>
          {filteredOrders.map((order) => {
            const earnings = sellerOrderEarnings(order);
            const parcelNumber = sellerTrackingCode(order.trackingNumber);
            const trackingCode = sellerTrackingCode(order.trackingCode);
            return (
            <article key={order.id} className="merchant-record"
            >
              <div className="shop-order-heading">
                <div className="min-w-0">
                  <h3><button type="button" className="merchant-link" onClick={() => showDetails(order)}>
                    سفارش <bdi dir="ltr" className="break-all tabular-nums">{order.orderNumber}</bdi>
                  </button></h3>
                  <time dateTime={order.createdAt || undefined} className="mt-1 block text-xs text-slate-600">{formatOrderDate(order.createdAt)}</time>
                </div>
                <div className="flex flex-wrap items-start gap-2">
                  {getStatusBadge(order.status, order.paymentStatus)}
                  <PaymentStatusBadge order={order} />
                </div>
              </div>

              {order.paymentStatus === "paid" && ["delivery_disputed", "delivered_unconfirmed"].includes(order.status) && <p className="rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                {order.status === "delivery_disputed" ? "تحویل مورد اختلاف است. جزئیات را بررسی کن و شماره سفارش را برای پشتیبانی بفرست." : "در انتظار تأیید مشتری است. وضعیت تحویل را از جزئیات سفارش بررسی کن."}
                {order.createdAt && Number.isFinite(Date.parse(order.createdAt)) && <> · {toPersianDigits(Math.max(0, Math.floor((Date.now() - Date.parse(order.createdAt)) / 86400000)))} روز از ثبت سفارش</>}
              </p>}
              <dl className="merchant-strip">
                <div className="min-w-0">
                  <dt className="text-xs text-slate-600">مبلغ سفارش</dt>
                  <dd className="break-words font-bold tabular-nums text-slate-800">{order.payableAmount == null ? 'نامشخص' : formatPrice(order.payableAmount) + ' تومان'}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-slate-600">{earnings.label}</dt>
                  <dd className={'break-words font-bold tabular-nums ' + (earnings.released ? 'text-brand-deep' : 'text-slate-800')}>
                    {earnings.amount == null ? '—' : formatPrice(earnings.amount) + ' تومان'}
                  </dd>
                </div>
              </dl>

              {(parcelNumber || trackingCode) && (
                <dl className="shop-order-route">
                  {parcelNumber && <div className="flex min-w-0 flex-wrap gap-1"><dt>شماره مرسوله</dt><dd><bdi dir="ltr" className="break-all tabular-nums font-bold text-brand-deep">{parcelNumber}</bdi></dd></div>}
                  {trackingCode && trackingCode !== parcelNumber && <div className="flex min-w-0 flex-wrap gap-1"><dt>کد پیگیری سفارش</dt><dd><bdi dir="ltr" className="break-all tabular-nums font-bold text-brand-deep">{trackingCode}</bdi></dd></div>}
                </dl>
              )}

              {order.items.length > 0 && (
                <ul className="divide-y divide-slate-100 text-xs text-slate-600">
                  {order.items.map((item: any, idx: number) => (
                    <li key={idx} className="flex items-start justify-between gap-3 py-2">
                      <span className="min-w-0 break-words">
                        {item.product?.title || 'کالای سفارشی'}
                        {item.variantName ? <span> — {item.variantName}</span> : null}
                      </span>
                      <span className="shrink-0 font-bold">{toPersianDigits(item.quantity)} عدد</span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="shop-order-actions">
                <button type="button" onClick={() => showDetails(order)} className="merchant-link">
                  <Eye aria-hidden="true" className="size-4" strokeWidth={1.5} />
                  دیدن جزئیات
                </button>
                {!isMockMode() && (
                  <details className="min-w-0" open={followUpOnly && order.status === 'delivery_disputed'}>
                    <summary className="min-h-11 cursor-pointer rounded-lg px-2 py-3 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">پشتیبانی</summary>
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

      {loadMore && !error && <PanelAction secondary pending={pending} onClick={loadMore}>بارگذاری سفارش‌های قدیمی‌تر</PanelAction>}

      </div>
      <div className="merchant-stack seller-order-guide">
        <section className="merchant-sheet merchant-stack">
          <h3>{followUpOnly ? 'وضعیت ارسال' : 'پیگیری سفارش‌ها'}</h3>
          <p className="merchant-meta">{followUpOnly ? 'برای سفارش مورد اختلاف، جزئیات سفارش و کد رهگیری را ببین و از بخش پشتیبانی همان سفارش پیام بده.' : 'اگر مشتری تحویل را تأیید نکرده یا اختلافی ثبت کرده، سفارش را در فهرست نیازمند پیگیری می‌بینی.'}</p>
          {!followUpOnly && onFollowUpChange && <PanelAction secondary onClick={() => onFollowUpChange(true)}>دیدن موارد نیازمند پیگیری</PanelAction>}
        </section>
        {onNavigateTab && <section className="merchant-sheet merchant-stack">
          <h3>بخش‌های مرتبط</h3>
          <button type="button" className="merchant-row" onClick={() => onNavigateTab('returns')}>مرجوعی‌ها</button>
          <button type="button" className="merchant-row" onClick={() => onNavigateTab('reviews')}>نظرهای مشتریان</button>
        </section>}
      </div>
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
