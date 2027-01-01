import React from 'react';
import { Check, Package, PackageCheck, Truck } from 'lucide-react';
import type { Order, CartItem } from '../../types';
import { computeOrderBreakdown } from '../../utils/cartPricing';
import { customerOrderStage, processingOrderStatuses } from '../../utils/orderPresentation';
import { toPersianDigits } from '../../utils/formatters';
import { useStore } from '../../context/StoreContext';

export function ItemPreview({ item }: { item: CartItem }) {
  const { products, currentStore } = useStore();
  const image = item.product.image || (currentStore?.ownerType === 'central' &&
    products?.find(product => product.id === item.product.id)?.image);
  return <div className="buyer-item">
    {image ? <img alt="" src={image} loading="lazy" /> : <span className="buyer-icon"><Package size={24} /></span>}
    <div><b>{item.product.title}</b>
      <small>{item.selectedColor && item.selectedColor + ' · '}{toPersianDigits(item.quantity)} عدد</small>
    </div>
  </div>;
}

const progress = [
  ['ثبت سفارش', Check], ['آماده‌سازی', Package], ['ارسال', Truck], ['تحویل', PackageCheck],
] as const;

export function OrderProgress({ order }: { order: Order }) {
  const stage = customerOrderStage(order);
  if (stage === 'cancelled' || stage === 'payment_failed' || stage === 'pending' || stage === 'delivery_disputed') return null;
  const step = processingOrderStatuses.includes(stage) ? 1 : stage === 'shipped' ? 2 : 3;
  const received = stage === 'delivered_confirmed';
  return <ol className="buyer-progress" aria-label="مراحل سفارش">
    {progress.map(([label, Icon], index) => {
      const done = received || index < step;
      return <li key={label} data-done={done} aria-current={step === index ? 'step' : undefined}>
        <span>{done ? <Check size={17} /> : <Icon size={17} />}</span>{label}
      </li>;
    })}
  </ol>;
}

export function OrderFacts({ order }: { order: Order }) {
  const { formatPrice } = useStore();
  const recipient = order.customerInfo;
  const amounts = computeOrderBreakdown(order);
  return <div className="buyer-facts">
    <section className="buyer-card">
      <h3>خلاصه فاکتور</h3>
      {order.storeName && <p>فروشگاه<b>{order.storeName}</b></p>}
      {amounts && <>
        <p>مبلغ کالاها<b>{formatPrice(amounts.merchandiseOriginal)} تومان</b></p>
        {amounts.merchandiseDiscount > 0 && <p>تخفیف<b>−{formatPrice(amounts.merchandiseDiscount)} تومان</b></p>}
        {amounts.addonsTotal > 0 && <p>خدمات جانبی<b>{formatPrice(amounts.addonsTotal)} تومان</b></p>}
      </>}
      {order.shippingCost != null && <p>هزینه ارسال<b>{formatPrice(order.shippingCost)} تومان</b></p>}
      <p>مبلغ نهایی<b>{formatPrice(order.payableAmount)} تومان</b></p>
    </section>
    {recipient && Object.values(recipient).some(Boolean) && <section className="buyer-card">
      <h3>گیرنده</h3>
      <p>{recipient.fullName}<bdi dir="ltr">{toPersianDigits(recipient.phone || '')}</bdi></p>
      <p>{[recipient.province, recipient.city, recipient.address].filter(Boolean).join('، ')}</p>
      {recipient.postalCode && <p>کد پستی<bdi>{toPersianDigits(recipient.postalCode)}</bdi></p>}
    </section>}
  </div>;
}
