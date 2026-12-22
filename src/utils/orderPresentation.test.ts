import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sellerOrderEarnings, sellerOrderPaymentLabel } from './orderPresentation';

test('a cancelled order never presents a legacy pending payment as actionable or its estimate as earnings', () => {
  const order = { status: 'cancelled', paymentStatus: 'pending', dropshipperProfit: 400_000 } as const;
  assert.equal(sellerOrderPaymentLabel(order), 'پرداخت تأیید نشده');
  assert.equal(sellerOrderEarnings(order).amount, undefined);
});

test('refund status remains distinct, and only an explicit wallet release is described as released', () => {
  const paid = { status: 'delivered_confirmed', paymentStatus: 'paid', dropshipperProfit: 400_000 } as const;
  assert.equal(sellerOrderEarnings(paid).released, undefined);
  assert.equal(sellerOrderEarnings({ ...paid, profitReleased: true }).amount, 400_000);
  assert.equal(sellerOrderEarnings({ ...paid, profitReleased: true }).released, true);
  const refunded = { ...paid, status: 'cancelled', paymentStatus: 'refunded', profitReleased: true } as const;
  assert.equal(sellerOrderPaymentLabel(refunded), 'بازپرداخت شد');
  assert.equal(sellerOrderEarnings(refunded).amount, undefined);
});
