import { HelpExplainer } from '../common/HelpExplainer';
import React, { useCallback, useState, useEffect, useRef } from 'react';
import { useOrders } from '../../context/OrderContext';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { Order } from '../../types';
import { orderApi, CustomerReturnDto, ReturnDestinationInfo } from '../../services/orderApi';
import { Package, Truck, CheckCircle2, Clock, Copy, Printer, AlertCircle, RotateCcw } from 'lucide-react';
import { ItemPreview, OrderFacts, OrderProgress } from '../customer/OrderSummary';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { useCursorList } from '../common/useCursorList';
import { BuyerOrderReview, canReviewOrder, useBuyerReviews } from '../reviews/BuyerOrderReview';
import { toPersianDigits as formatPersianDigits } from '../../utils/formatters';
import { customerOrderStage, matchesCustomerOrderFilter, processingOrderStatuses, type CustomerOrderFilter } from '../../utils/orderPresentation';
import { BalePayButton, useBaleAvailability } from '../BalePayButton';

const orderFilters = [
  { id: 'all', label: 'همه' },
  { id: 'pending', label: 'در انتظار پرداخت' },
  { id: 'payment_failed', label: 'پرداخت ناموفق' },
  { id: 'processing', label: 'در حال آماده‌سازی' },
  { id: 'shipped', label: 'ارسال‌شده' },
  { id: 'delivered', label: 'تحویل‌شده' },
  { id: 'cancelled', label: 'لغوشده' },
  { id: 'delivery_disputed', label: 'در حال پیگیری' },
] as const;
const returnStatuses: Record<string, string> = {
  requested: 'در انتظار بررسی', pending: 'در انتظار بررسی', awaiting_return_test: 'در انتظار بررسی', approved: 'تأیید شده',
  rejected: 'رد شده', packed: 'بسته‌بندی شده', pickup_pending: 'آمادهٔ تحویل', postal_pending: 'آمادهٔ ارسال',
  in_transit: 'در مسیر', received: 'دریافت شده', received_pending_qc: 'در حال بررسی کالا',
  shipped: 'ارسال شده', refunded: 'بازپرداخت شده', completed: 'تکمیل شده', qc_failed: 'در بررسی کالا رد شد', cancelled: 'لغو شده',
};

const accountDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString('fa-IR', { day: 'numeric', month: 'long', year: 'numeric' });
};

function ReturnShippingAddress({ record }: { record: CustomerReturnDto }) {
  if (!record.destinationAddress) {
    return <p className="rounded-lg bg-amber-50 p-2 text-xs leading-6 text-amber-900">نشانی دقیق ثبت نشده است. پیش از ارسال بسته، نشانی مقصد را از پشتیبانی بگیرید.</p>;
  }
  return <div className="space-y-0.5 rounded-lg bg-[var(--account-soft)] p-2.5 text-xs leading-6">
    <p className="break-words"><strong>نشانی ارسال مرجوعی</strong> {record.destinationAddress}</p>
    {record.destinationPostalCode && <p>کد پستی <bdi className="select-text font-semibold">{formatPersianDigits(record.destinationPostalCode)}</bdi></p>}
  </div>;
}

export const CustomerOrdersView: React.FC<{
  onBack: () => void;
  accountSection?: 'orders' | 'returns';
  onAccountSectionChange?: (section: 'orders' | 'returns') => void;
}> = ({ onBack, accountSection, onAccountSectionChange }) => {
  const { currentStore, openCatalogCategory, setTrackingOrder, setIsTrackingModalOpen, formatPrice, toPersianDigits, confirmOrderDelivery, disputeOrderDelivery, busyOrderId } = useStore();
  const { success, error: toastError } = useToast();
  const { orders, fetchMyOrdersPage, cancelCustomerOrder, checkCustomerOrder } = useOrders();
  const [details, setDetails] = useState<string | null>(null);
  const [standaloneReturns, setShowReturns] = useState(() => typeof window !== 'undefined' && window.location.hash === '#returns');
  const showReturns = accountSection ? accountSection === 'returns' : standaloneReturns;
  const storeId = currentStore?.id;
  const [filter, setFilter] = useState<CustomerOrderFilter>('all');
  const fetchOrdersPage = useCallback((cursor: string, signal: AbortSignal) =>
    storeId ? fetchMyOrdersPage(storeId, filter, cursor, signal) : Promise.resolve({ items: [], nextCursor: '' }),
    [storeId, filter, fetchMyOrdersPage]);
  const { items: loadedOrders, loading: ordersLoading, pending: ordersPending, error: ordersError,
    loadMore: loadMoreOrders, retry: retryOrders } = useCursorList(fetchOrdersPage, 'دریافت سفارش‌ها انجام نشد.');
  const knownOrders = new Map(orders.map(order => [order.id, order]));
  const storeOrders = loadedOrders.map(order => knownOrders.get(order.id) ?? order);
  const baleAvailable = useBaleAvailability(!showReturns && storeOrders.some(order => customerOrderStage(order) === 'pending'));
  const confirmedOrders = showReturns ? '' : storeOrders.filter(order => canReviewOrder(order, storeId)).map(order => order.id).join(',');
  const buyerReviews = useBuyerReviews(storeId, confirmedOrders);
  const fetchReturnsPage = useCallback((cursor: string, signal: AbortSignal) =>
    storeId ? orderApi.getMyReturnsPage(storeId, cursor, signal) : Promise.resolve({ items: [], nextCursor: '' }),
    [storeId]);
  const { items: storeReturns, error: returnsError, loading: returnsLoading, pending: returnsPending,
    loadMore: loadMoreReturns, refresh: refreshReturns, retry: retryReturns,
    updateItems: updateReturnItems } = useCursorList(fetchReturnsPage, 'دریافت مرجوعی‌ها انجام نشد.');
  const returnModalRef = useRef<HTMLDialogElement>(null);
  const showSection = (returns: boolean) => {
    setDetails(null);
    if (onAccountSectionChange) {
      onAccountSectionChange(returns ? 'returns' : 'orders');
      return;
    }
    setShowReturns(returns);
    const url = new URL(window.location.href);
    url.hash = returns ? 'returns' : '';
    window.history.replaceState(window.history.state, '', url);
  };
  const [returnModalOrder, setReturnModalOrder] = useState<Order | null>(null);
  const [returnSelected, setReturnSelected] = useState<Record<string, boolean>>({});
  const [returnQty, setReturnQty] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState('');
  const [returnPrepaid, setReturnPrepaid] = useState(false);
  const [returnDestination, setReturnDestination] = useState<ReturnDestinationInfo | null>(null);
  const returnQuoteSeq = useRef(0);
  const [returnShippingCost, setReturnShippingCost] = useState<number | null>(null);
  const [returnBusy, setReturnBusy] = useState(false);
  const returnInFlight = useRef(false);
  const [quoteState, setQuoteState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [quoteRetry, setQuoteRetry] = useState(0);
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);
  const [returnAction, setReturnAction] = useState<{ record: CustomerReturnDto; action: 'ship' | 'cancel' }>();
  const [returnTracking, setReturnTracking] = useState('');
  const [returnPostagePaid, setReturnPostagePaid] = useState(false);
  const [returnActionError, setReturnActionError] = useState('');
  const [returnActionBusy, setReturnActionBusy] = useState(false);
  const returnActionInFlight = useRef(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const cancelInFlight = useRef(false);
  const [cancelReview, setCancelReview] = useState<Order>();
  useEffect(() => {
    const syncSection = () => setShowReturns(window.location.hash === '#returns');
    window.addEventListener('popstate', syncSection);
    window.addEventListener('hashchange', syncSection);
    return () => {
      ++returnQuoteSeq.current;
      window.removeEventListener('popstate', syncSection);
      window.removeEventListener('hashchange', syncSection);
    };
  }, []);

  // FIX 5 (Team 03 G4): cancel is offered for the backend's
  // cancellable statuses; return is offered for delivered_confirmed
  // orders inside their return window (the backend enforces the
  // window too, so an unknown window still shows the button).
  const cancellableStatuses = ['pending', 'payment_failed', ...processingOrderStatuses];
  const canCancel = (o: Order) => cancellableStatuses.includes(o.status);
  const returnDaysLeft = (o: Order): number | null => {
    if (!o.returnWindowEndsAt) return null;
    const remaining = Date.parse(o.returnWindowEndsAt) - Date.now();
    if (!Number.isFinite(remaining)) return null;
    return remaining <= 0 ? -1 : Math.ceil(remaining / 86400000);
  };
  const canReturn = (o: Order) => {
    if (o.status !== 'delivered_confirmed') return false;
    const left = returnDaysLeft(o);
    if (left !== null && left < 0) return false;
    return o.items.some((it) => !!it.orderItemId);
  };

  const doCancel = async (ord: Order, checkOnly = false) => {
    if (cancelInFlight.current) return;
    cancelInFlight.current = true;
    setCancelBusy(true);
    try {
      const result = checkOnly ? await checkCustomerOrder(ord) : await cancelCustomerOrder(ord);
      if (result === undefined) return;
      if (result?.status === 'cancelled') {
        setConfirmingCancelId(null);
        if (result.refund) {
          setCancelReview(previous => previous?.id === ord.id ? undefined : previous);
          success(result.refund.status === 'none' ? `سفارش ${ord.orderNumber} لغو شد.` : `سفارش ${ord.orderNumber} لغو شد. وضعیت بازپرداخت را در جزئیات سفارش ببینید.`);
          return;
        }
      } else if (checkOnly && result) {
        setCancelReview(previous => previous?.id === ord.id ? undefined : previous);
        toastError('سفارش هنوز لغو نشده است. وضعیت فعلی سفارش را بررسی کنید.');
        return;
      }
      setCancelReview(result ?? ord);
    } catch (error: unknown) {
      toastError(error instanceof Error ? error.message : 'لغو سفارش انجام نشد.');
    } finally {
      cancelInFlight.current = false;
      setCancelBusy(false);
    }
  };

  const openReturnModal = (ord: Order) => {
    const sel: Record<string, boolean> = {};
    const qty: Record<string, number> = {};
    ord.items.forEach((it) => {
      if (it.orderItemId) { sel[it.orderItemId] = false; qty[it.orderItemId] = 1; }
    });
    setReturnModalOrder(ord);
    setReturnSelected(sel);
    setReturnQty(qty);
    setReturnReason('');
    setReturnPrepaid(false);
    setReturnDestination(null);
    setReturnShippingCost(null);
  };

  useEffect(() => {
    if (returnModalOrder && returnModalRef.current && !returnModalRef.current.open) returnModalRef.current.showModal();
  }, [returnModalOrder]);

  // Only a quote for the selected lines may display a destination or fare.
  useEffect(() => {
    if (!returnModalOrder) return;
    const seq = ++returnQuoteSeq.current;
    const items = Object.entries(returnSelected)
      .filter(([, selected]) => selected)
      .map(([id]) => ({ order_item_id: id, qty: returnQty[id] || 1 }));
    setReturnDestination(null);
    setReturnShippingCost(null);
    setQuoteState(items.length > 0 ? 'loading' : 'idle');
    if (items.length > 0) {
      orderApi.requestReturnQuote(returnModalOrder.id, items).then((quote) => {
        if (returnQuoteSeq.current !== seq) return;
        setReturnDestination(quote.destination ?? null);
        if (quote.shippingQuoteUnavailable) {
          setQuoteState('error');
        } else {
          setReturnShippingCost(quote.totalFareToman);
          setQuoteState('ready');
        }
      }).catch(() => {
        if (returnQuoteSeq.current === seq) setQuoteState('error');
      });
    }
    return () => { ++returnQuoteSeq.current; };
  }, [returnSelected, returnQty, returnModalOrder, quoteRetry]);

  const submitReturn = async () => {
    if (!returnModalOrder || returnInFlight.current || (returnPrepaid && quoteState !== 'ready')) return;
    const items = Object.entries(returnSelected)
      .filter(([, v]) => v)
      .map(([id]) => ({ order_item_id: id, qty: Math.max(1, returnQty[id] || 1) }));
    if (items.length === 0) {
      toastError('لطفاً دست‌کم یک قلم را برای مرجوعی انتخاب کنید.');
      return;
    }
    if (!returnReason.trim()) {
      toastError('لطفاً دلیل مرجوعی را بنویسید.');
      return;
    }
    const body = { items, reason: returnReason.trim(), prepaid: returnPrepaid };
    returnInFlight.current = true;
    setReturnBusy(true);
    try {
      const created = await orderApi.requestReturn(returnModalOrder.id, body);
      const destLabel = created.destinationType
        ? ` مقصد مرجوعی: ${created.destinationType === 'supplier' ? 'انبار تأمین‌کننده' : 'انبار مرکزی'}${created.destinationName ? ` — ${created.destinationName}` : ''}${created.destinationCity ? ` (${created.destinationCity})` : ''}`
        : '';
      success(`درخواست مرجوعی با موفقیت ثبت شد.${destLabel}`);
      setReturnModalOrder(null);
      refreshReturns();
      showSection(true);
    } catch (e: any) {
      toastError(e?.message || 'ثبت مرجوعی انجام نشد.');
    } finally {
      returnInFlight.current = false;
      setReturnBusy(false);
    }
  };

  const openReturnAction = (record: CustomerReturnDto, action: 'ship' | 'cancel') => {
    setReturnAction({ record, action });
    setReturnTracking('');
    setReturnPostagePaid(false);
    setReturnActionError('');
  };

  const submitReturnAction = async () => {
    if (!returnAction || returnActionInFlight.current || (returnAction.action === 'ship' && !returnPostagePaid)) return;
    returnActionInFlight.current = true;
    setReturnActionBusy(true);
    setReturnActionError('');
    const { record, action } = returnAction;
    try {
      const updated = await orderApi.updateReturn(record.id, action === 'ship'
        ? { action, trackingNumber: returnTracking.trim(), prepaid: true }
        : { action });
      updateReturnItems(rows => rows.map(row => row.id === updated.id ? { ...row, ...updated } : row));
      setReturnAction(undefined);
      success(action === 'ship' ? 'ارسال مرجوعی ثبت شد.' : 'درخواست مرجوعی لغو شد.');
    } catch (error) {
      setReturnActionError(error instanceof Error ? error.message : 'ثبت تغییر انجام نشد.');
      refreshReturns();
    } finally {
      returnActionInFlight.current = false;
      setReturnActionBusy(false);
    }
  };

  const filtered = storeOrders.filter(order => matchesCustomerOrderFilter(order, filter));
  const orderForReview = cancelReview?.storeId === storeId ? cancelReview : undefined;
  const cancellationStatus = orderForReview && (
    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
      <p role="status" className="text-sm font-bold">
        {orderForReview.status === 'cancelled'
          ? 'سفارش لغو شده است. وضعیت بازپرداخت هنوز دریافت نشده است.'
          : 'نتیجهٔ لغو سفارش هنوز مشخص نیست.'}
      </p>
      <button type="button" disabled={cancelBusy} onClick={() => void doCancel(orderForReview, true)}
        className="min-h-11 rounded-lg border border-amber-200 bg-white px-3 text-xs font-bold disabled:opacity-50">
        {cancelBusy ? 'در حال بررسی…' : 'بررسی وضعیت سفارش'}
      </button>
    </div>
  );
  const ordersLoadError = ordersError && (
    <div className="my-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--account-radius)] border border-[var(--account-line)] bg-white px-4 py-3">
      <p role="alert" className="text-sm font-bold text-rose-800">دریافت سفارش‌ها انجام نشد.</p>
      <button type="button" onClick={retryOrders} className="min-h-11 rounded-lg border border-[var(--account-line)] px-3 text-sm font-bold text-[var(--account-accent)] hover:bg-[var(--account-soft)]">
        تلاش دوباره
      </button>
    </div>
  );
  const printOrder = (event: React.MouseEvent<HTMLButtonElement>) => {
    const article = event.currentTarget.closest('article');
    if (!article) return;
    article.setAttribute('data-customer-order-print', '');
    const reset = () => article.removeAttribute('data-customer-order-print');
    window.addEventListener('afterprint', reset, { once: true });
    try { window.print(); } catch {
      window.removeEventListener('afterprint', reset);
      reset();
      toastError('پنجرهٔ چاپ باز نشد.');
    }
  };

  const copyTracking = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      success('کد رهگیری کپی شد.');
    } catch {
      toastError('کپی خودکار در دسترس نیست. می‌توانید کد را دستی کپی کنید.');
    }
  };

  const getBadge = (status: ReturnType<typeof customerOrderStage>) => {
    if (status === 'payment_failed') {
      return <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800">پرداخت ناموفق</span>;
    }
    if (status === 'pending' || status === 'cancelled' || status === 'delivery_disputed') {
      return <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-800">
        {status === 'pending' ? 'در انتظار پرداخت' : status === 'cancelled' ? 'لغوشده' : 'در حال پیگیری تحویل'}
      </span>;
    }
    if (status === 'delivered' || status === 'delivered_confirmed') {
      return <span className="bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-200"><CheckCircle2 className="w-3 h-3 text-emerald-600"  strokeWidth={1.5}/>تحویل قطعی شد</span>;
    }
    if (status === 'delivered_unconfirmed') {
      return <span className="inline-flex items-center gap-1 rounded-full border border-[var(--account-line)] bg-[var(--account-soft)] px-2 py-1 text-xs font-bold text-[var(--account-accent)]"><CheckCircle2 className="size-3" strokeWidth={1.5} aria-hidden="true" />رسیده به مقصد</span>;
    }
    if (status === 'shipped') {
      return <span className="bg-blue-50 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 border border-blue-200"><Truck className="w-3 h-3"  strokeWidth={1.5}/>ارسال پستی</span>;
    }
    return <span className="bg-amber-50 text-amber-700 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 border border-amber-200"><Clock className="w-3 h-3"  strokeWidth={1.5}/>پردازش انبار</span>;
  };

  return (
    <div className="buyer-orders">
      {!accountSection && <button type="button" onClick={onBack}>بازگشت به منوی حساب</button>}
      <style>{`@media print {
        body:has([data-customer-order-print]) *:not(:has([data-customer-order-print])):not([data-customer-order-print], [data-customer-order-print] *) { display: none !important; }
        body:has([data-customer-order-print]), body *:has([data-customer-order-print]) { display: block !important; min-height: 0 !important; }
        [data-customer-order-print] { border: 0 !important; box-shadow: none !important; }
      }`}</style>
      <nav aria-label="سفارش و مرجوعی" className="buyer-tabs">
        {[{ returns: false, label: 'سفارش‌ها', icon: Package }, { returns: true, label: 'مرجوعی‌های من', icon: RotateCcw }].map(({ returns, label, icon: Icon }) => (
          <button key={label} type="button" aria-pressed={returns === showReturns} onClick={() => showSection(returns)}
            className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-3 text-sm font-bold sm:flex-none sm:px-5 ${returns === showReturns ? 'bg-white text-[var(--account-accent)] shadow-xs' : 'text-slate-700 hover:bg-white/70'}`}>
            <Icon className="size-4 shrink-0" aria-hidden="true" /> {label}
          </button>
        ))}
      </nav>

      {showReturns ? (
      <>
      <section id="returns" aria-labelledby="customer-returns-heading" className="buyer-stack">
        <h2 id="customer-returns-heading" className="sr-only">مرجوعی‌های من</h2>
          {returnsError && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              دریافت وضعیت مرجوعی انجام نشد.
              <button type="button" className="min-h-11 font-bold underline" onClick={retryReturns}>تلاش دوباره</button>
            </div>
          )}
          {storeReturns.length === 0 && !returnsLoading && !returnsError && (
          <div className="buyer-card buyer-empty">
            <img src="/assets/seller-journey-d30140e887fc11c5.webp" alt="" />
              <p className="font-bold">درخواستی برای مرجوعی ثبت نکرده‌اید.</p>
              <p className="mt-1 text-sm leading-7 text-slate-600">برای کالای قابل مرجوعی، سفارش تحویل‌شده را باز کنید.</p>
              <button type="button" onClick={() => { setFilter('delivered'); showSection(false); }} className="buyer-action primary">مشاهدهٔ سفارش‌های تحویل‌شده</button>
            </div>
          )}
        {storeReturns.length > 0 && <ul className="buyer-stack">
            {storeReturns.map((record) => (
            <li key={record.id} className="buyer-card buyer-return space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-bold">{record.reason || 'درخواست مرجوعی'}</p>
                    <p className="mt-1 text-xs text-slate-600">سفارش <bdi className="font-semibold">{record.orderNumber || record.orderId}</bdi>{record.createdAt && <> · {accountDate(record.createdAt)}</>}</p>
                  </div>
                  <span className="rounded-full bg-[var(--account-soft)] px-3 py-1 text-xs font-bold text-[var(--account-accent)]">{returnStatuses[record.status] ?? 'در حال پیگیری'}</span>
                </div>
              {record.items?.map(line => {
                const item = knownOrders.get(record.orderId)?.items.find(item => item.orderItemId === line.orderItemId);
                return item && knownOrders.get(record.orderId)?.storeId === storeId
                  ? <ItemPreview key={line.id} item={{ ...item, quantity: line.qty }} /> : null;
              })}
                {record.destinationName && <p className="text-xs leading-6 text-slate-600">مقصد مرجوعی {record.destinationName}{record.destinationCity && <>، {record.destinationCity}</>}</p>}
                {record.status === 'approved' && <ReturnShippingAddress record={record} />}
                {record.trackingNumber && <p className="text-xs leading-6 text-slate-600">کد رهگیری <bdi className="break-all font-semibold">{record.trackingNumber}</bdi></p>}
                {(record.status === 'approved' || record.status === 'requested') && <div className="buyer-stack">
                  {record.status === 'approved' && <button type="button" onClick={() => openReturnAction(record, 'ship')}
                    className="min-h-11 rounded-lg bg-[var(--account-accent)] px-3 text-xs font-bold text-white">ثبت ارسال مرجوعی</button>}
                  <button type="button" onClick={() => openReturnAction(record, 'cancel')}
                    className="min-h-11 rounded-lg border border-[var(--account-line)] px-3 text-xs font-bold text-rose-800">لغو درخواست</button>
                </div>}
              </li>
            ))}
          </ul>}
          {loadMoreReturns && <button type="button" onClick={loadMoreReturns} disabled={returnsPending}
            className="min-h-11 rounded-lg border border-[var(--account-line)] px-4 text-sm font-bold text-[var(--account-accent)] disabled:opacity-50">
            {returnsPending ? 'در حال دریافت…' : 'نمایش مرجوعی‌های بیشتر'}
          </button>}
          {returnAction && <SupplierDialog titleId="customer-return-action-title"
            onDismiss={() => { if (!returnActionBusy) setReturnAction(undefined); }}>
            <SupplierDialogHeading id="customer-return-action-title" busy={returnActionBusy}
              title={returnAction.action === 'ship' ? 'ثبت ارسال مرجوعی' : 'لغو درخواست مرجوعی'}
              onClose={() => setReturnAction(undefined)} />
            <form className="space-y-3" onSubmit={event => { event.preventDefault(); void submitReturnAction(); }}>
              <p className="buyer-notice">سفارش <bdi>{returnAction.record.orderNumber || returnAction.record.orderId}</bdi> · {returnAction.record.reason}</p>
              {returnAction.action === 'ship' ? <>
                <p className="text-sm leading-6 text-slate-700">پس از تحویل بسته به متصدی ارسال، این مرحله را ثبت کنید. انبار مرسولهٔ پس‌کرایه را نمی‌پذیرد.</p>
                <ReturnShippingAddress record={returnAction.record} />
                <label className="block text-sm font-bold">کد رهگیری پستی (اختیاری)
                  <input dir="ltr" maxLength={100} value={returnTracking} disabled={returnActionBusy}
                    onChange={event => setReturnTracking(event.target.value)}
                    className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3" />
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={returnPostagePaid} disabled={returnActionBusy}
                    onChange={event => setReturnPostagePaid(event.target.checked)} className="size-5" />
                  کرایهٔ ارسال مرجوعی را پرداخت کرده‌ام
                </label>
              </> : <p className="text-sm leading-6 text-slate-700">با تأیید شما، رسیدگی به این درخواست متوقف می‌شود.</p>}
              {returnActionError && <p role="alert" className="text-sm font-bold text-rose-800">{returnActionError}</p>}
              <button type="submit" disabled={returnActionBusy || (returnAction.action === 'ship' && !returnPostagePaid)}
                className={`buyer-action ${returnAction.action === 'ship' ? 'primary' : 'destructive'}`}>
                {returnActionBusy ? 'در حال ثبت…' : returnAction.action === 'ship' ? 'تأیید ارسال' : 'تأیید لغو درخواست'}
              </button>
            </form>
          </SupplierDialog>}
          {returnsLoading && !returnsError && <p role="status" className="text-sm text-slate-600">در حال دریافت مرجوعی‌ها…</p>}
      </section>
      <aside className="buyer-card buyer-guide">
        <h3>راهنمای مرجوعی</h3>
        <p>مهلت مرجوعی را در جزئیات سفارش ببینید. قبل از فرستادن بسته منتظر تأیید درخواست بمانید.</p>
        <button className="buyer-action" type="button" onClick={() => { setFilter('delivered'); showSection(false); }}>سفارش‌های تحویل‌شده</button>
      </aside>
      </>
      ) : (
      <>
        {orderForReview && !filtered.some(order => order.id === orderForReview.id) && <div className="mb-4">{cancellationStatus}</div>}
        {!storeOrders.length && ordersLoadError}
        {buyerReviews.error && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 text-xs text-amber-900" role="alert">
            <span>دریافت وضعیت نظرهای شما انجام نشد.</span>
            <button type="button" className="min-h-11 font-bold underline" onClick={buyerReviews.reload}>تلاش مجدد</button>
          </div>
        )}
        {(storeOrders.length > 0 || filter !== 'all') && (
          <div aria-label="فیلتر وضعیت سفارش" className="buyer-card buyer-filter">
            {currentStore?.ownerType === 'central' && <button type="button" className="central-track-mobile" onClick={() => setIsTrackingModalOpen(true)}>
              <Truck size={18} aria-hidden /> پیگیری سفارش
            </button>}
            <h3>وضعیت سفارش</h3>
            <select aria-label="وضعیت سفارش" value={filter} onChange={event => setFilter(event.target.value as CustomerOrderFilter)}>
              {orderFilters.map(entry => <option key={entry.id} value={entry.id}>{entry.id === 'all' ? 'همه وضعیت‌ها' : entry.label}</option>)}
            </select>
            {orderFilters.map((entry) => (
              <button key={entry.id} type="button" aria-pressed={filter === entry.id} onClick={() => setFilter(entry.id)}
                className="buyer-filter-row">
                {entry.label}
              </button>
            ))}
          </div>
        )}
        <div className="buyer-stack buyer-results">
        {ordersLoading ? (
          <p role="status" className="col-span-full rounded-[var(--account-radius)] border border-[var(--account-line)] bg-white p-5 text-sm text-slate-700">در حال دریافت سفارش‌ها…</p>
        ) : ordersError && filtered.length === 0 ? null : filtered.length === 0 ? (
            <div className="buyer-card buyer-empty">
              <img src="/assets/seller-journey-1712ec44ac5f12cd.webp" alt="" />
            <h2 className="font-extrabold">{filter === 'all' ? 'هنوز سفارشی در این فروشگاه ندارید' : 'سفارشی در این وضعیت یافت نشد'}</h2>
            {filter === 'all' && openCatalogCategory ? (
              <button type="button" onClick={() => openCatalogCategory('all')} className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-[var(--account-accent)] px-4 text-sm font-bold text-white">مشاهده محصولات</button>
            ) : filter !== 'all' && (
              <button type="button" onClick={() => setFilter('all')} className="mt-2 min-h-11 text-sm font-bold text-[var(--account-accent)] hover:underline">دیدن همه سفارش‌ها</button>
            )}
          </div>
        ) : (
          filtered.map((ord) => (
            <article key={ord.id} data-expanded={details === ord.id} className="buyer-card buyer-order space-y-3" data-stage={customerOrderStage(ord)}>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--account-line)] pb-3">
                <div>
                  <h2 className="font-extrabold text-slate-900">سفارش <bdi className="select-text">{ord.orderNumber}</bdi></h2>
                  <time className="mt-1 block text-xs text-[var(--account-muted)]" dateTime={ord.createdAt}>{accountDate(ord.createdAt)}</time>
                </div>
                {getBadge(customerOrderStage(ord))}
                {details === ord.id && <button type="button" className="buyer-dismiss" onClick={() => setDetails(null)}>بازگشت به فهرست</button>}
              </div>

              <div className="buyer-lines">
                {ord.items.map((item, idx) => (
                  <div key={item.orderItemId ?? idx} className="min-w-0">
                    <ItemPreview item={item} />
                    {canReviewOrder(ord, storeId) && !buyerReviews.loading && (buyerReviews.canSubmit(item) || buyerReviews.reviews.has(item.product.id)) && (
                      <BuyerOrderReview order={ord} item={item} review={buyerReviews.reviews.get(item.product.id)}
                        onRefresh={buyerReviews.reload} onSubmitted={review => {
                          buyerReviews.add(review);
                          success('نظر شما ثبت شد و در انتظار بررسی فروشگاه است.');
                        }} />
                    )}
                  </div>
                ))}
              </div>

              <div className="buyer-detail">
                <OrderProgress order={ord} />
                <OrderFacts order={ord} />
              </div>
              {customerOrderStage(ord) === 'payment_failed' && <p className="buyer-notice">پرداخت این سفارش ناموفق بوده است. پیش از اقدام دوباره، وضعیت سفارش را بررسی کنید.</p>}
              {ord.status === 'delivered_confirmed' && returnDaysLeft(ord) !== null && (returnDaysLeft(ord) as number) >= 0 && (
                <p className="text-[10px] text-slate-500">مهلت تست: {toPersianDigits(returnDaysLeft(ord) as number)} روز باقی مانده است؛ تا پایان آن امکان درخواست مرجوعی فعال است.</p>
              )}

              <div className="buyer-total flex flex-wrap items-center justify-between gap-2 pt-1 text-sm tabular-nums">
                <div>
                  <span className="block text-xs text-[var(--account-muted)]">مبلغ فاکتور:</span>
                  <strong className="text-base font-extrabold text-[var(--account-ink)]">{formatPrice(ord.payableAmount)} تومان</strong>
                </div>
                {ord.trackingCode && (
                  <div className="flex items-center gap-1 text-[var(--account-accent)]">
                    <bdi className="max-w-full break-all select-text font-bold">{ord.trackingCode}</bdi>
                    <button type="button" aria-label="کپی کد رهگیری" onClick={() => void copyTracking(ord.trackingCode)}
                      className="grid size-11 place-items-center rounded-lg hover:bg-[var(--account-soft)]">
                      <Copy className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              {baleAvailable && customerOrderStage(ord) === 'pending' && <BalePayButton orderId={ord.id}
                className="min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-70" />}
              {/* Requirement 4: Delivery Confirmation & Dispute Triggers */}
              {(ord.status === 'shipped' || ord.status === 'delivered_unconfirmed' || ord.status === 'delivered') && (
                <div className="buyer-confirm space-y-2">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-bold text-slate-800">آیا این بسته به دست شما رسیده است؟</span>
                    <span className="text-slate-400 font-mono">کد: {ord.trackingCode}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={busyOrderId === ord.id}
                      onClick={async () => {
                        try {
                          await confirmOrderDelivery(ord);
                          success('تحویل مرسوله تأیید شد. مهلت مرجوعی را در جزئیات سفارش ببینید.');
                        } catch (e: any) { toastError(e?.message || 'تأیید تحویل انجام نشد.'); }
                      }}
                      className="min-h-11 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] rounded-lg transition-colors flex items-center justify-center gap-1 shadow-2xs disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5"  strokeWidth={1.5}/>
                      <span>کالا را دریافت کردم</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyOrderId === ord.id}
                      onClick={async () => {
                        try {
                          const res = await disputeOrderDelivery(ord, 'خریدار اعلام کرد بسته پستی هنوز به دست ایشان نرسیده است.');
                          success(res?.id ? `گزارش عدم دریافت کالا ثبت شد (شماره پیگیری: ${res.id}). سفارش تا بررسی پشتیبانی، تأیید خودکار نمی‌شود.` : 'گزارش عدم دریافت کالا ثبت شد و سفارش در صف پیگیری قرار گرفت.');
                        } catch (e: any) { toastError(e?.message || 'ثبت گزارش عدم دریافت انجام نشد.'); }
                      }}
                      className="min-h-11 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[11px] rounded-lg border border-rose-200 transition-colors flex items-center justify-center gap-1 disabled:opacity-50"
                    >
                      <AlertCircle className="w-3.5 h-3.5"  strokeWidth={1.5}/>
                      <span>هنوز دریافت نکرده‌ام</span>
                    </button>
                  </div>
                </div>
              )}

              {ord.refund && ord.refund.status !== 'none' && (
                <div role="status" data-refund-status={ord.refund.status} className="p-2 border border-amber-200 bg-amber-50 rounded-xl text-[11px] space-y-1">
                  <div className="flex items-center gap-1">
                  <strong>{({pending:'بازپرداخت در انتظار انجام',succeeded:'بازپرداخت انجام شد',failed:'بازپرداخت ناموفق؛ نیازمند پیگیری',unknown:'بازپرداخت نیازمند بررسی'} as const)[ord.refund.status]}</strong>
                    {ord.refund.status !== 'succeeded' && <HelpExplainer text="بازگشت وجه هنوز تأیید نشده است؛ وضعیت نهایی پس از بررسی یا تأیید پرداخت نمایش داده می‌شود." />}
                  </div>
                  <p>مبلغ ثبت‌شده: {formatPrice(ord.refund.amountToman)} تومان؛ مقصد: {({original_payment:'روش پرداخت اولیه',wallet:'کیف پول',review:'نیازمند بررسی',mixed:'چند روش پرداخت',none:'در دست بررسی'} as const)[ord.refund.destination]}</p>
                  {ord.refund.succeededToman > 0 && <p>مبلغ انجام‌شده: {formatPrice(ord.refund.succeededToman)} تومان</p>}
                </div>
              )}

              {ord.status === 'delivery_disputed' && (
                <div className="p-2 bg-amber-50 border border-amber-200/80 rounded-xl text-[10px] text-amber-900 flex items-center justify-between">
                  <div className="flex items-center gap-1 font-bold">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600"  strokeWidth={1.5}/>
                    <span>گزارش عدم دریافت ثبت شد (در حال پیگیری تیم پشتیبانی)</span>
                  </div>
                </div>
              )}

              {ord.status === 'delivered_confirmed' && (
                <div className="p-2 bg-emerald-50 border border-emerald-200/80 rounded-xl text-[10px] text-emerald-800 flex items-center justify-between">
                  <div className="flex items-center gap-1 font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600"  strokeWidth={1.5}/>
                    <span>دریافت کالا را تأیید کردید.</span>
                  </div>
                  {ord.confirmedAt && (
                    <span className="text-[9px] text-slate-400 font-mono">{ord.confirmedAt}</span>
                  )}
                </div>
              )}

              <div className="buyer-actions">
                <button
                  onClick={() => { setTrackingOrder(ord); setIsTrackingModalOpen(true); }}
                  className="min-h-11 px-3 bg-[var(--account-soft)] hover:brightness-95 text-[var(--account-accent)] font-bold text-[11px] rounded-xl flex items-center justify-center gap-1"
                >
                  <Truck className="w-3.5 h-3.5"  strokeWidth={1.5}/><span>رهگیری</span>
                </button>
                <button type="button" aria-expanded={details === ord.id} className="buyer-action"
                  onClick={event => {
                    const article = event.currentTarget.closest('article');
                    setDetails(previous => previous === ord.id ? null : ord.id);
                    requestAnimationFrame(() => article?.scrollIntoView({ block: 'start' }));
                  }}>
                  {details === ord.id ? 'بستن جزئیات' : 'جزئیات سفارش'}
                </button>
                <button
                  type="button"
                  onClick={printOrder}
                  className="min-h-11 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5"  strokeWidth={1.5}/><span>چاپ فاکتور</span>
                </button>
                {canCancel(ord) && orderForReview?.id !== ord.id && (
                  <button
                    type="button"
                    aria-expanded={confirmingCancelId === ord.id}
                    onClick={() => setConfirmingCancelId(ord.id)}
                    disabled={cancelBusy}
                    className="min-h-11 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 border border-rose-200 disabled:opacity-50"
                  >
                    <span>لغو سفارش</span>
                  </button>
                )}
                {canReturn(ord) && (
                  <button
                    onClick={() => openReturnModal(ord)}
                    className="min-h-11 px-3 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1 border border-amber-200"
                  >
                    <span>ثبت مرجوعی</span>
                  </button>
                )}
              </div>
              {orderForReview?.id === ord.id && cancellationStatus}
              {confirmingCancelId === ord.id && canCancel(ord) && orderForReview?.id !== ord.id && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-900" role="group" aria-label="تأیید لغو سفارش">
                  <p className="text-sm font-semibold">سفارش لغو شود؟ این تغییر قابل بازگشت نیست.</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" disabled={cancelBusy} onClick={() => void doCancel(ord)}
                      className="min-h-11 rounded-lg bg-rose-800 px-3 text-xs font-bold text-white disabled:opacity-50">
                      {cancelBusy ? 'در حال لغو…' : 'تأیید لغو سفارش'}
                    </button>
                    <button type="button" disabled={cancelBusy} onClick={() => setConfirmingCancelId(null)}
                      className="min-h-11 rounded-lg border border-rose-200 bg-white px-3 text-xs font-bold">انصراف</button>
                  </div>
                </div>
              )}
            </article>
          ))
        )}
      </div>
      {storeOrders.length > 0 && ordersLoadError}
      {loadMoreOrders && !ordersError && !filtered.some(order => order.id === details) && (
        <button type="button" onClick={loadMoreOrders} disabled={ordersPending}
          className="mt-4 min-h-11 rounded-lg border border-[var(--account-line)] bg-white px-4 text-sm font-bold text-[var(--account-accent)] hover:bg-[var(--account-soft)] disabled:opacity-50">
          {ordersPending ? 'در حال دریافت سفارش‌های قدیمی‌تر…' : 'نمایش سفارش‌های قدیمی‌تر'}
        </button>
      )}
      {!storeOrders.length && filter === 'all' && !ordersLoading && !ordersError && (
        <aside className="buyer-card buyer-guide">
          <h3>پیگیری مرسوله</h3>
          <p>اگر کد رهگیری یا شماره سفارش دارید، وضعیت آن را بررسی کنید.</p>
          <button type="button" className="buyer-action" onClick={() => { setTrackingOrder(null); setIsTrackingModalOpen(true); }}>پیگیری سفارش</button>
        </aside>
      )}
      </>
      )}

      {returnModalOrder && (
        <dialog ref={returnModalRef} aria-labelledby="customer-return-title" onCancel={(event) => { event.preventDefault(); if (!returnBusy) setReturnModalOrder(null); }}
          className="fixed inset-0 m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto rounded-[var(--account-radius)] border border-[var(--account-line)] bg-white p-4 text-sm shadow-2xl backdrop:bg-slate-950/60 sm:p-6">
          <div className="space-y-4">
            <h3 id="customer-return-title" className="font-extrabold text-slate-900">ثبت مرجوعی برای سفارش <bdi>{returnModalOrder.orderNumber}</bdi></h3>
            <p className="text-slate-600">کالاهای مرجوعی و تعداد هر کدام را انتخاب کنید.</p>
            <div className="buyer-return-layout">
              <div className="buyer-card buyer-stack">
                <div className="space-y-2">
                  {returnModalOrder.items.filter((it) => it.orderItemId).map((it) => {
                    const id = it.orderItemId as string;
                    return (
                      <div key={id} className="buyer-return-line flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-2">
                        <input
                          type="checkbox"
                          id={`return-line-${id}`}
                          checked={!!returnSelected[id]}
                          className="size-5 accent-[var(--account-accent)]"
                          disabled={returnBusy}
                          onChange={(e) => setReturnSelected((prev) => ({ ...prev, [id]: e.target.checked }))}
                        />
                        <label htmlFor={`return-line-${id}`} className="flex min-h-11 min-w-32 flex-1 cursor-pointer items-center text-slate-700">{it.product.title}</label>
                        <input
                          type="number"
                          min={1}
                          max={it.quantity}
                          value={returnQty[id] || 1}
                          onChange={(e) => setReturnQty((prev) => ({ ...prev, [id]: Math.min(it.quantity, Math.max(1, parseInt(e.target.value, 10) || 1)) }))}
                          aria-label={`تعداد ${it.product.title}`}
                          disabled={returnBusy || !returnSelected[id]}
                          className="min-h-11 w-16 rounded-lg border border-slate-300 p-1 text-center disabled:opacity-50"
                        />
                        <span className="text-slate-400">از {toPersianDigits(it.quantity)} عدد</span>
                      </div>
                    );
                  })}
                </div>
                <label className="block font-bold" htmlFor="customer-return-reason">دلیل مرجوعی</label>
                <textarea id="customer-return-reason" rows={3} disabled={returnBusy}
                  className="w-full rounded-xl border border-slate-300 p-3 text-base"
                  placeholder="در چند جمله دلیل مرجوعی را توضیح دهید"
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                />
              </div>
              <div className="buyer-card buyer-stack">
                <h3>مقصد و هزینه مرجوعی</h3>
                {returnDestination && (
                  <div className="bg-slate-50 rounded-xl p-2 space-y-0.5">
                    <p className="text-slate-700 font-bold">
                      مقصد مرجوعی: {returnDestination.type === 'supplier' ? 'انبار تأمین‌کننده' : 'انبار مرکزی'}
                      {returnDestination.name ? ` — ${returnDestination.name}` : ''}
                      {returnDestination.city ? ` (${returnDestination.city})` : ''}
                    </p>
                    {returnDestination.address && (
                      <p className="text-[11px] text-slate-500">{returnDestination.address}</p>
                    )}
                  </div>
                )}
                <label className="flex min-h-11 items-center gap-2 text-slate-700">
                  <input type="checkbox" className="size-5 accent-[var(--account-accent)]" disabled={returnBusy} checked={returnPrepaid} onChange={(e) => setReturnPrepaid(e.target.checked)} />
                  <span>هزینه ارسال مرجوعی را پیش‌پرداخت می‌کنم</span>
                </label>
                <div aria-live="polite" className="text-xs text-slate-700">
                  {quoteState === 'loading' && <p>در حال محاسبهٔ هزینهٔ ارسال مرجوعی…</p>}
                  {quoteState === 'error' && (
                    <div className="flex flex-wrap items-center gap-x-3 text-amber-900">
                      <p>برآورد هزینهٔ ارسال دریافت نشد.</p>
                      <button type="button" disabled={returnBusy} onClick={() => setQuoteRetry(value => value + 1)} className="min-h-11 font-bold underline">تلاش دوباره</button>
                    </div>
                  )}
                  {quoteState === 'ready' && returnShippingCost !== null && <p>برآورد هزینهٔ ارسال مرجوعی {formatPrice(returnShippingCost)} تومان</p>}
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => void submitReturn()}
                disabled={returnBusy || (returnPrepaid && quoteState !== 'ready')}
                className="min-h-11 flex-1 rounded-xl bg-[var(--account-accent)] px-4 font-bold text-white disabled:opacity-50"
              >
                {returnBusy ? 'در حال ثبت…' : 'ثبت درخواست مرجوعی'}
              </button>
              <button
                onClick={() => setReturnModalOrder(null)}
                disabled={returnBusy}
                className="min-h-11 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
              >
                انصراف
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
};
