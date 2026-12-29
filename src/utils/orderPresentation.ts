import type { Order } from '../types';

export function customerOrderStage({ status, paymentStatus }: Pick<Order, 'status' | 'paymentStatus'>): Order['status'] | 'payment_failed' {
  if (status !== 'pending' && status !== 'processing') return status;
  if (paymentStatus === 'paid') return 'processing';
  if (paymentStatus === 'failed') return 'payment_failed';
  return paymentStatus === 'pending' ? 'pending' : status;
}

export type CustomerOrderFilter = 'all' | 'pending' | 'payment_failed' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'delivery_disputed';

export const processingOrderStatuses = ['processing', 'picking', 'picked', 'packed'];

export function matchesCustomerOrderFilter(order: Order, filter: CustomerOrderFilter): boolean {
  if (filter === 'all') return true;
  const stage = customerOrderStage(order);
  if (filter === 'processing') return processingOrderStatuses.includes(stage);
  if (filter === 'delivered') return ['delivered', 'delivered_confirmed', 'delivered_unconfirmed'].includes(stage);
  return stage === filter;
}

type SellerOrderPayment = Pick<Order, 'status'> & { paymentStatus?: string | null };

export function sellerOrderPaymentLabel({ status, paymentStatus }: SellerOrderPayment): string | undefined {
  if (!paymentStatus) return;
  if (paymentStatus === 'pending') return status === 'cancelled' ? 'پرداخت تأیید نشده' : 'در انتظار پرداخت';
  const statuses: Record<string, string> = {
    paid: 'پرداخت ثبت شد',
    failed: 'پرداخت ناموفق',
    unpaid: 'پرداخت نشده',
    cancelled: 'پرداخت لغو شد',
    refund_pending: 'در انتظار بازپرداخت',
    refunded: 'بازپرداخت شد',
  };
  return Object.hasOwn(statuses, paymentStatus) ? statuses[paymentStatus] : 'وضعیت پرداخت در دست بررسی';
}

export function sellerTrackingCode(code?: string | null): string {
  return (code ?? '').trim().replace(/^trk-(?=.)/i, '');
}

export function sellerOrderEarnings(
  order: SellerOrderPayment & Pick<Order, 'profitReleased' | 'dropshipperProfit'>,
): { label: string; amount?: number; released?: boolean } {
  if (order.status === 'cancelled' || order.paymentStatus === 'refunded' || order.paymentStatus === 'refund_pending' ||
      order.paymentStatus === 'failed' || order.paymentStatus === 'cancelled') {
    return { label: 'سهم قابل برداشت از این سفارش' };
  }
  if (order.dropshipperProfit == null) return { label: 'سهم فروشنده در دست بررسی' };
  if (order.paymentStatus === 'paid' && order.profitReleased === true) {
    return { label: 'سهم آزادشده در کیف پول', amount: order.dropshipperProfit, released: true };
  }
  return { label: 'سهم برآوردی هنگام سفارش', amount: order.dropshipperProfit };
}
