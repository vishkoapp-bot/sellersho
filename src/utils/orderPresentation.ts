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
