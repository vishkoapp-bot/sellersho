import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, PackageSearch, Search, Truck, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { followStoreLink } from '../utils/followStoreLink';
import { pathForView } from '../utils/routing';
import { activeStoreSlugOf, useStore } from '../context/StoreContext';
import { useOrders } from '../context/OrderContext';
import type { ViewerRole } from '../utils/privacyMasker';
import { ApiError } from '../services/apiClient';
import { orderApi, type OrderShippingInfo, type PublicOrderStatus } from '../services/orderApi';
import { normalizePersianText } from '../utils/routing';
import { ReturnWindowBadge } from './ReturnWindowBadge';
import { TrackingTimeline } from './TrackingTimeline';
import { customerOrderStage, sellerTrackingCode } from '../utils/orderPresentation';

interface OrderTrackingModalProps {
  viewerRole?: ViewerRole;
  central?: boolean;
}

const parcelStatus: Record<string, string> = {
  pending: 'در انتظار آماده‌سازی', processing: 'در حال آماده‌سازی', ready: 'آمادهٔ ارسال',
  stock_issue: 'در حال بررسی موجودی', shipped: 'ارسال‌شده', in_transit: 'در مسیر',
  delivered: 'تحویل‌شده', delivered_confirmed: 'تحویل تأیید شده', cancelled: 'لغوشده', failed: 'ارسال ناموفق',
};

type ReceiptLookup =
  | { scope: string; kind: 'loading' | 'not-found' | 'error' | 'private' }
  | { scope: string; kind: 'public'; result: PublicOrderStatus };

export const OrderTrackingModal: React.FC<OrderTrackingModalProps> = ({ viewerRole, central = false }) => {
  const {
    isTrackingModalOpen, setIsTrackingModalOpen, orders, trackingOrder, setTrackingOrder,
    confirmOrderDelivery, disputeOrderDelivery, busyOrderId, activeView, currentStore, routeStoreSlug, setActiveView,
    formatPrice, toPersianDigits,
  } = useStore();
  const { fetchMyOrdersPage, trackOrder } = useOrders();
  const { currentUser, isAuthenticated } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const helpId = useId();
  const inputId = useId();
  const [inputCode, setInputCode] = useState('');
  const [ordersState, setOrdersState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [lookup, setLookup] = useState<ReceiptLookup>();
  const lookupRequest = useRef<AbortController | undefined>(undefined);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [shipment, setShipment] = useState<{ orderId: string; info: OrderShippingInfo } | null>(null);
  const [shippingError, setShippingError] = useState(false);
  const [shippingAttempt, setShippingAttempt] = useState(0);
  const effectiveRole = viewerRole ?? (activeView === 'seller_dashboard' ? 'seller' : 'customer');
  const isSeller = effectiveRole === 'seller';
  const canReadOwnOrders = effectiveRole === 'customer' && isAuthenticated;
  const lookupScope = JSON.stringify([currentStore.id, currentUser?.id, effectiveRole, canReadOwnOrders]);
  const activeLookup = lookup?.scope === lookupScope ? lookup : undefined;
  const publicResult = activeLookup?.kind === 'public' ? activeLookup.result : undefined;
  const storeOrders = orders.filter(order => order.storeId === currentStore.id);
  const selectedOrder = trackingOrder?.storeId === currentStore.id ? trackingOrder : null;
  const refreshedOrder = selectedOrder && !isSeller && activeLookup?.kind !== 'private'
    ? storeOrders.find(order => order.id === selectedOrder.id) ?? selectedOrder
    : selectedOrder;
  const current = (isSeller || canReadOwnOrders) && (!activeLookup || activeLookup.kind === 'private')
    ? refreshedOrder ?? (isSeller ? null : storeOrders[0] ?? null)
    : null;
  const currentOrderId = current?.id;
  const shippingInfo = shipment && shipment.orderId === currentOrderId ? shipment.info : null;
  const displayCode = (code?: string | null) => isSeller ? sellerTrackingCode(code) : code;

  useEffect(() => {
    if (!isTrackingModalOpen) return;
    setInputCode('');
    setFeedback(null);
    const panel = dialog.current;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel?.showModal();
    return () => { if (panel?.open) panel.close(); };
  }, [isTrackingModalOpen, currentStore.id]);

  useEffect(() => {
    setLookup(undefined);
    return () => lookupRequest.current?.abort();
  }, [isTrackingModalOpen, lookupScope]);

  useEffect(() => {
    if (!isTrackingModalOpen || !canReadOwnOrders) {
      setOrdersState('idle');
      return;
    }
    const request = new AbortController();
    setOrdersState('loading');
    void fetchMyOrdersPage(currentStore.id, 'all', '', request.signal).then(() => {
      if (!request.signal.aborted) setOrdersState('idle');
    }).catch(() => {
      if (!request.signal.aborted) setOrdersState('error');
    });
    return () => request.abort();
  }, [isTrackingModalOpen, canReadOwnOrders, currentStore.id, fetchMyOrdersPage]);

  useEffect(() => {
    if (!isTrackingModalOpen || !currentOrderId) return;
    let active = true;
    setShipment(null);
    setShippingError(false);
    orderApi.getOrderShipping(currentOrderId).then(info => {
      if (active && info) setShipment({ orderId: currentOrderId, info });
    }).catch(() => { if (active) setShippingError(true); });
    return () => { active = false; };
  }, [isTrackingModalOpen, currentOrderId, shippingAttempt]);

  if (!isTrackingModalOpen) return null;

  const close = () => {
    lookupRequest.current?.abort();
    if (dialog.current?.open) dialog.current.close();
    returnFocus.current?.focus({ preventScroll: true });
    if (isSeller) setTrackingOrder(null);
    setIsTrackingModalOpen(false);
  };
  const search = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizePersianText(inputCode.trim());
    if (!normalized) return;
    lookupRequest.current?.abort();
    const request = new AbortController();
    lookupRequest.current = request;
    setLookup({ scope: lookupScope, kind: 'loading' });
    setFeedback(null);
    try {
      if (canReadOwnOrders) {
        const found = await trackOrder(normalized, currentStore, request.signal);
        if (request.signal.aborted) return;
        if (found) setTrackingOrder(found);
        setLookup({ scope: lookupScope, kind: found ? 'private' : 'not-found' });
      } else {
        const result = await orderApi.getPublicOrderStatus(normalized, currentStore.slug, request.signal);
        if (!request.signal.aborted) setLookup({ scope: lookupScope, kind: 'public', result });
      }
    } catch (error) {
      if (!request.signal.aborted) setLookup({ scope: lookupScope, kind: error instanceof ApiError && error.status === 404 ? 'not-found' : 'error' });
    }
  };
  const recipient = canReadOwnOrders && current
    ? [current.customerInfo.fullName, current.customerInfo.province, current.customerInfo.city].filter(Boolean).join('، ')
    : '';
  const canReportDelivery = effectiveRole === 'customer' && (current?.status === 'shipped' || current?.status === 'delivered_unconfirmed');

  return (
    <dialog
      ref={dialog}
      dir="rtl"
      className={`tracking-dialog ${central ? 'central-portal' : ''}`}
      aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
    >
      <div className="tracking-panel">
        <header className="tracking-header">
          <span className="tracking-icon"><Truck size={23} aria-hidden="true" /></span>
          <div>
            <h2 id={titleId}>پیگیری مرسوله</h2>
            <p>وضعیت ارسال و تحویل سفارش</p>
          </div>
          <button type="button" className="tracking-close" aria-label="بستن پنجرهٔ رهگیری" onClick={close}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>

        <div className="tracking-content">
          {!isSeller && <form className="tracking-search" onSubmit={search}>
            <label htmlFor={inputId}>{canReadOwnOrders ? 'کد رهگیری یا شمارهٔ سفارش' : 'کد رهگیری'}</label>
            <div className="tracking-search-row">
              <input id={inputId} name="tracking-code" type="text" dir="ltr" autoComplete="off" spellCheck={false}
                enterKeyHint="search" placeholder="کد کامل یا کوتاه" value={inputCode} maxLength={50}
                aria-describedby={helpId} aria-invalid={activeLookup?.kind === 'not-found' || undefined}
                onChange={event => { setInputCode(event.target.value); lookupRequest.current?.abort(); setLookup(undefined); }} />
              <button type="submit" className="tracking-submit" disabled={!inputCode.trim() || activeLookup?.kind === 'loading'}>
                <Search size={16} strokeWidth={1.5} aria-hidden="true" /> رهگیری
              </button>
            </div>
            <p id={helpId}>کد روی رسید این فروشگاه را با یا بدون پیشوند <bdi dir="ltr">TRK-</bdi> وارد کنید.</p>
          </form>}

          {activeLookup?.kind === 'not-found' || activeLookup?.kind === 'error' ? (
            <div className="tracking-notice tracking-notice--error" role="alert">
              <AlertCircle size={19} aria-hidden="true" />
              <p>{activeLookup.kind === 'not-found' ? 'سفارشی با این کد در این فروشگاه پیدا نشد. کد روی رسید را بررسی کنید.' : 'دریافت وضعیت سفارش انجام نشد. دوباره رهگیری کنید.'}</p>
            </div>
          ) : activeLookup?.kind === 'loading' ? (
            <p className="tracking-empty" role="status">در حال دریافت وضعیت سفارش…</p>
          ) : publicResult ? (
            <>
              <section className="tracking-card" aria-label="خلاصه رهگیری">
                <dl className="tracking-facts">
                  <Fact label="کد رهگیری"><bdi>{publicResult.trackingCode}</bdi></Fact>
                  <Fact label="فروشگاه">{currentStore.name}</Fact>
                </dl>
              </section>
              <TrackingTimeline status={publicResult.status} />
            </>
          ) : current ? (
            <>
              <section className="tracking-card" aria-label="خلاصه سفارش">
                <dl className="tracking-facts">
                  <Fact label={isSeller ? 'کد پیگیری سفارش' : 'کد رهگیری'}><bdi dir="ltr">{displayCode(current.trackingCode) || 'هنوز صادر نشده'}</bdi></Fact>
                  <Fact label="فروشگاه">{current.storeName}</Fact>
                  {canReadOwnOrders && <Fact label="گیرنده">{recipient}</Fact>}
                  <Fact label="مبلغ سفارش">{formatPrice(current.payableAmount)} تومان</Fact>
                </dl>
              </section>

              <TrackingTimeline status={isSeller ? shippingInfo?.status || current.status : customerOrderStage(current)} />

              {shippingInfo && (
                <>
                  {shippingInfo.shipments?.map((parcel, i) => (
                    <section className="tracking-card" key={i} aria-label={`مرسولهٔ ${toPersianDigits(i + 1)}`}>
                      <h3>مرسولهٔ {toPersianDigits(i + 1)}</h3>
                      <dl className="tracking-facts">
                        <Fact label="وضعیت">{parcelStatus[parcel.status] ?? 'در حال بررسی'}</Fact>
                        {parcel.fare != null && <Fact label="هزینهٔ ارسال">{formatPrice(parcel.fare)} تومان</Fact>}
                        {parcel.carrier && <Fact label="شرکت حمل">{parcel.carrier === 'tapin-post' ? 'پست' : parcel.carrier === 'tapin-tipax' ? 'تیپاکس' : parcel.carrier}</Fact>}
                        {parcel.trackingNumber && <Fact label="کد رهگیری"><bdi dir="ltr">{displayCode(parcel.trackingNumber)}</bdi></Fact>}
                      </dl>
                    </section>
                  ))}
                  <section className="tracking-card" aria-label="مشخصات ارسال">
                    <h3>{shippingInfo.centralFares?.length ? 'ارسال از انبار مرکزی' : 'مشخصات ارسال'}</h3>
                    <dl className="tracking-facts">
                      {shippingInfo.centralFares?.map((fare, index, fees) => (
                        <Fact key={index} label={fees.length === 1 ? 'هزینهٔ ارسال' : `هزینهٔ مرسولهٔ ${toPersianDigits(index + 1)}`}>{formatPrice(fare)} تومان</Fact>
                      ))}
                      {(!shippingInfo.shipments?.length || shippingInfo.fulfillmentMethod === 'mixed') && <>
                        {(shippingInfo.carrier || shippingInfo.shipment?.carrier) && <Fact label="شرکت حمل">{shippingInfo.carrier || shippingInfo.shipment?.carrier}</Fact>}
                        {(shippingInfo.trackingNumber || shippingInfo.shipment?.trackingNumber) && <Fact label="شماره مرسوله"><bdi dir="ltr">{displayCode(shippingInfo.trackingNumber || shippingInfo.shipment?.trackingNumber)}</bdi></Fact>}
                      </>}
                      {shippingInfo.boxSize && <Fact label="اندازه بسته">{shippingInfo.boxSize}</Fact>}
                      {shippingInfo.weightGrams != null && <Fact label="وزن">{toPersianDigits(shippingInfo.weightGrams)} گرم</Fact>}
                      {shippingInfo.packedAt && <Fact label="زمان بسته‌بندی">{shippingInfo.packedAt}</Fact>}
                      {shippingInfo.shippedAt && <Fact label="زمان ارسال">{shippingInfo.shippedAt}</Fact>}
                      <Fact label="مهلت مرجوعی"><ReturnWindowBadge returnWindowEndsAt={shippingInfo.returnWindowEndsAt} /></Fact>
                    </dl>
                  </section>
                </>
              )}
              {isSeller && !shippingInfo && (shippingError ? (
                <div className="tracking-notice tracking-notice--error" role="alert">
                  <span>دریافت اطلاعات مرسوله انجام نشد.</span>
                  <button type="button" className="tracking-secondary" onClick={() => setShippingAttempt(attempt => attempt + 1)}>تلاش دوباره</button>
                </div>
              ) : <p className="tracking-empty" role="status">در حال دریافت اطلاعات مرسوله…</p>)}

              {feedback && <p className={`tracking-notice ${feedback.error ? 'tracking-notice--error' : ''}`}
                role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
              {canReportDelivery && (
                <section className="tracking-card">
                  <h3>آیا بسته را دریافت کرده‌اید؟</h3>
                  <div className="tracking-actions">
                    <button type="button" className="tracking-submit" disabled={busyOrderId === current.id} onClick={async () => {
                      try {
                        await confirmOrderDelivery(current);
                        setFeedback({ error: false, text: 'دریافت مرسوله ثبت شد.' });
                      } catch (error) { setFeedback({ error: true, text: error instanceof Error ? error.message : 'تأیید تحویل انجام نشد.' }); }
                    }}>
                      <CheckCircle2 size={17} aria-hidden="true" /> دریافت کردم
                    </button>
                    <button type="button" className="tracking-secondary" disabled={busyOrderId === current.id} onClick={async () => {
                      try {
                        await disputeOrderDelivery(current, 'خریدار اعلام کرد بسته پستی هنوز به دست ایشان نرسیده است.');
                        setFeedback({ error: false, text: 'گزارش عدم دریافت ثبت شد و در صف پیگیری پشتیبانی قرار گرفت.' });
                      } catch (error) { setFeedback({ error: true, text: error instanceof Error ? error.message : 'ثبت گزارش عدم دریافت انجام نشد.' }); }
                    }}>هنوز دریافت نکرده‌ام</button>
                  </div>
                </section>
              )}
            </>
          ) : isSeller ? (
            <p className="tracking-empty" role="status">سفارشی برای پیگیری در فروشگاه فعال انتخاب نشده است.</p>
          ) : ordersState === 'loading' ? (
            <p className="tracking-empty" role="status">در حال بارگذاری سفارش‌ها…</p>
          ) : ordersState === 'error' ? (
            <p className="tracking-notice tracking-notice--error" role="alert">دریافت سفارش‌ها انجام نشد. می‌توانید با کد رهگیری جست‌وجو کنید.</p>
          ) : (
            <div className="tracking-empty">
              <span className="tracking-icon"><PackageSearch size={23} aria-hidden="true" /></span>
              <strong>سفارشی برای نمایش در دسترس نیست</strong>
              <p>سفارش‌های قبلی را در حساب خریدتان ببینید.</p>
              <a className="tracking-secondary" href={pathForView('customer_orders', { storeSlug: activeStoreSlugOf({ routeStoreSlug, currentStore }) ?? undefined })}
                onClick={event => followStoreLink(event, () => { close(); setActiveView('customer_orders'); })}>سفارش‌های من</a>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
};

function Fact({ label, children }: React.PropsWithChildren<{ label: string }>) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}
