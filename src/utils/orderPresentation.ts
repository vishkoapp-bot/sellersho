import type { Order } from '../types';

export function customerOrderStage({ status, paymentStatus }: Pick<Order, 'status' | 'paymentStatus'>): Order['status'] | 'payment_failed' {
  if (status !== 'pending' && status !== 'processing') return status;
  if (paymentStatus === 'paid') return 'processing';
  if (paymentStatus === 'failed') return 'payment_failed';
  return paymentStatus === 'pending' ? 'pending' : status;
}
