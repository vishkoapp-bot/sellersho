import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referralTotals } from './SellerReferralTab';
import type { StoreReferralItem } from '../../services/storeApi';

const row = (overrides: Partial<StoreReferralItem>): StoreReferralItem => ({
  id: 's1', name: 'فروشگاه', slug: 's1', ownerName: 'مدیر', totalSales: 0, isActivated: false,
  ...overrides,
});

test('referralTotals: a ready-but-empty server answer is a real zero, not unknown', () => {
  assert.deepEqual(referralTotals([], true), { locked: 0, released: 0, earned: 0 });
});

test('referralTotals: no server answer (loading/failed/mock) stays unknown', () => {
  assert.deepEqual(referralTotals([], false), { locked: null, released: null, earned: null });
  assert.deepEqual(
    referralTotals([row({ bonusStatus: 'released', bonusAmount: 100000, earnedCommission: 5000 })], false),
    { locked: null, released: null, earned: null });
});

test('referralTotals: buckets sum only their own rows; a missing amount keeps that bucket unknown', () => {
  const rows = [
    row({ id: 'a', bonusStatus: 'released', bonusAmount: 100000, earnedCommission: 5000 }),
    row({ id: 'b', bonusStatus: 'locked', bonusAmount: 100000, earnedCommission: 0 }),
    row({ id: 'c', bonusStatus: 'none' }),
  ];
  assert.deepEqual(referralTotals(rows, true), { locked: 100000, released: 100000, earned: 5000 });
  const missingAmount = [row({ bonusStatus: 'locked', earnedCommission: 0 })];
  assert.deepEqual(referralTotals(missingAmount, true), { locked: null, released: 0, earned: 0 });
});
