import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CartItem } from '../types';
import { removePurchasedCartBatches, selectCheckoutCart, withCartQuantity } from './cartCheckout';

const line = (quantity: number, variant = 'black', addons?: string[]): CartItem => ({
  product: { id: 'shirt' } as CartItem['product'], quantity, selectedVariantId: variant, selectedAddonIds: addons,
});

test('checkout consumes the original units of a legacy line once and keeps later increases', () => {
  const legacy = line(2);
  const selection = selectCheckoutCart('store-one', [legacy]);
  const afterEdit = [withCartQuantity(legacy, 4), line(1, 'white')];
  const afterPurchase = removePurchasedCartBatches(afterEdit, selection);
  assert.deepEqual(afterPurchase.map(item => item.quantity), [2, 1]);
  assert.equal(removePurchasedCartBatches(afterPurchase, selection), afterPurchase);
});

test('removing and re-adding the same SKU or changing its addons creates an independent line', () => {
  const initial = withCartQuantity(line(0, 'black', ['gift']), 1);
  const selection = selectCheckoutCart('store-one', [initial]);
  const replacement = withCartQuantity(line(0, 'black', ['gift']), 1);
  const otherAddonSelection = withCartQuantity(line(0, 'black', ['wrap']), 1);
  const editedCart = [replacement, otherAddonSelection];
  assert.equal(removePurchasedCartBatches(editedCart, selection), editedCart);
});

test('increasing a line after reducing it only removes the purchased units still present', () => {
  const original = withCartQuantity(line(0), 4);
  const selection = selectCheckoutCart('store-one', [original]);
  const reduced = withCartQuantity(original, 1);
  const replenished = withCartQuantity(reduced, 3);
  assert.deepEqual(removePurchasedCartBatches([replenished], selection).map(item => item.quantity), [2]);
});

test('checkout consumes the submitted quantities from duplicate legacy SKU rows', () => {
  const first = withCartQuantity(line(1), 2);
  const second = line(3);
  const selection = selectCheckoutCart('store-one', [first, second]);
  const editedCart = [withCartQuantity(first, 4), second];
  assert.deepEqual(removePurchasedCartBatches(editedCart, selection).map(item => item.quantity), [2]);
});
