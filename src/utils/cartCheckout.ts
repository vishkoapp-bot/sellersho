import type { CartItem } from '../types';
import { newUuid } from '../services/uuid';
import { cartItemKey } from './cartKey';

export interface CheckoutCartSelection {
  storeId: string;
  lines: Array<{ key: string; batchIds: string[] }>;
}

const batchesOf = (item: CartItem) => item.quantityBatches ?? [{ id: 'legacy', quantity: item.quantity }];

export function withCartQuantity(item: CartItem, quantity: number): CartItem {
  if (quantity === item.quantity) return item;
  const batches = item.quantity > 0 ? batchesOf(item) : [];
  if (quantity > item.quantity) {
    return { ...item, quantity, quantityBatches: [...batches, { id: newUuid(), quantity: quantity - item.quantity }] };
  }
  let remaining = quantity;
  const quantityBatches = [];
  for (const batch of batches) {
    if (remaining === 0) break;
    const retained = Math.min(batch.quantity, remaining);
    quantityBatches.push({ ...batch, quantity: retained });
    remaining -= retained;
  }
  return { ...item, quantity, quantityBatches };
}

export function selectCheckoutCart(storeId: string, cart: CartItem[]): CheckoutCartSelection {
  return { storeId, lines: cart.map(item => ({ key: cartItemKey(item), batchIds: batchesOf(item).map(batch => batch.id) })) };
}

export function removePurchasedCartBatches(cart: CartItem[], selection: CheckoutCartSelection): CartItem[] {
  const orderedBatches = new Map<string, Set<string>>();
  for (const { key, batchIds } of selection.lines) {
    const purchased = orderedBatches.get(key) ?? new Set<string>();
    for (const id of batchIds) purchased.add(id);
    orderedBatches.set(key, purchased);
  }
  let changed = false;
  const remaining = cart.flatMap(item => {
    const purchased = orderedBatches.get(cartItemKey(item));
    if (!purchased) return [item];
    const batches = batchesOf(item);
    const quantityBatches = batches.filter(batch => !purchased.has(batch.id));
    if (quantityBatches.length === batches.length) return [item];
    changed = true;
    const quantity = quantityBatches.reduce((total, batch) => total + batch.quantity, 0);
    return quantity > 0 ? [{ ...item, quantity, quantityBatches }] : [];
  });
  return changed ? remaining : cart;
}
