import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sellerOrderEarnings, sellerOrderPaymentLabel, sellerTrackingCode } from './orderPresentation';

test('seller tracking removes only a leading platform prefix and keeps the complete remaining identifier', () => {
  assert.equal(sellerTrackingCode('TRK-00AF1234-005'), '00AF1234-005');
  assert.equal(sellerTrackingCode('  trk-0004  '), '0004');
  assert.equal(sellerTrackingCode('IR-TRK-090'), 'IR-TRK-090');
  assert.equal(sellerTrackingCode('001123456789'), '001123456789');
  assert.equal(sellerTrackingCode(null), '');
});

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
