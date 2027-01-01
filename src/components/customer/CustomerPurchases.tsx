import React, { useEffect, useState } from 'react';
import { ArrowLeft, Truck } from 'lucide-react';
import { useOrders } from '../../context/OrderContext';
import { useStore } from '../../context/StoreContext';
import { customerOrderStage } from '../../utils/orderPresentation';
import { ItemPreview, OrderProgress } from './OrderSummary';

const labels = {
  pending: 'در انتظار پرداخت', payment_failed: 'پرداخت ناموفق', cancelled: 'لغوشده',
  shipped: 'در مسیر تحویل', delivery_disputed: 'در حال پیگیری', delivered: 'تحویل‌شده',
  delivered_confirmed: 'تحویل تأیید شد', delivered_unconfirmed: 'رسیده به مقصد', processing: 'در حال آماده‌سازی',
};

export function CustomerPurchases({ onOrders }: { onOrders: () => void }) {
  const { currentStore, openCatalogCategory, setTrackingOrder, setIsTrackingModalOpen } = useStore();
  const { orders, fetchMyOrdersPage } = useOrders();
  const storeId = currentStore?.id;
  const [snapshot, setSnapshot] = useState<{ storeId: string; ids?: string[] }>();
  useEffect(() => {
    if (!storeId) return;
    const request = new AbortController();
    fetchMyOrdersPage(storeId, 'all', '', request.signal).then(({ items }) => {
      if (!request.signal.aborted) setSnapshot({ storeId, ids: items.map(item => item.id) });
    }).catch(() => {
      if (!request.signal.aborted) setSnapshot({ storeId });
    });
    return () => request.abort();
  }, [storeId, fetchMyOrdersPage]);

  const ids = snapshot?.storeId === storeId ? snapshot?.ids : undefined;
  const findOrder = (id: string) => orders.find(order => order.storeId === storeId && order.id === id);
  const latest = ids?.length ? findOrder(ids[0]) : undefined;
  const previous = ids?.slice(1).map(findOrder).find(order => order?.status === 'delivered_confirmed' && order.items.length);
  if (!snapshot || snapshot.storeId !== storeId) return <p className="buyer-card buyer-purchases" role="status">در حال دریافت سفارش‌ها…</p>;
  if (!latest) return <section className="buyer-card buyer-purchases buyer-empty">
    <img src="/assets/seller-journey-1712ec44ac5f12cd.webp" alt="" />
    <h3>{ids?.length === 0 ? 'هنوز سفارشی ندارید' : 'آخرین سفارش شما'}</h3>
    {ids?.length === 0 ? <>
      <p>پس از اولین خرید، وضعیت سفارش شما اینجا نمایش داده می‌شود.</p>
      <button className="buyer-action primary" type="button" onClick={() => openCatalogCategory('all')}>مشاهده محصولات <ArrowLeft size={18} /></button>
    </> : <button className="buyer-action" type="button" onClick={onOrders}>مشاهده سفارش‌ها</button>}
  </section>;

  const stage = customerOrderStage(latest);
  const trackable = stage === 'shipped' || stage.startsWith('delivered') || stage === 'delivery_disputed';
  return <div className="buyer-purchases buyer-stack">
    <section className="buyer-card">
      <div className="buyer-line"><h3>آخرین سفارش</h3><strong className="buyer-badge" data-stage={stage}>{labels[stage] ?? 'در حال آماده‌سازی'}</strong></div>
      <div className="buyer-line">
        {latest.items[0] && <ItemPreview item={latest.items[0]} />}<bdi dir="ltr">{latest.orderNumber}</bdi>
      </div>
      <OrderProgress order={latest} />
      <button className="buyer-action primary" type="button" onClick={trackable ? () => {
        setTrackingOrder(latest);
        setIsTrackingModalOpen(true);
      } : onOrders}>{trackable ? <><Truck size={19} /> پیگیری مرسوله</> : 'مشاهده سفارش'}<ArrowLeft size={17} /></button>
    </section>
    {previous && <section className="buyer-card buyer-desktop">
      <h3>خرید قبلی شما</h3>
      <div className="buyer-line"><ItemPreview item={previous.items[0]} />
        <button type="button" onClick={onOrders}>مشاهده خرید <ArrowLeft size={16} /></button>
      </div>
    </section>}
  </div>;
}
