import { CartItem } from '../types';

// A catalogue item with no supplier is owned and fulfilled by the platform.
// It must never fall into the "unknown supplier" bucket: that label leaks an
// implementation detail into checkout and can split central items into a
// misleading shipment group.
export const CENTRAL_STORE_GROUP_ID = 'central-store';
export const CENTRAL_STORE_GROUP_NAME = 'فروشگاه مرکزی سلرشو';

export interface CartSupplierGroup {
  key: string;
  supplierId: string;
  supplierName: string;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  originalSubtotal: number;
  discount: number;
}

export const getCartSupplierGroups = (cart: CartItem[]): CartSupplierGroup[] => {
  const groups = new Map<string, CartSupplierGroup>();

  cart.forEach((item) => {
    const rawSupplierID = item.product.supplierId?.trim();
    const rawSupplierName = item.product.supplierName?.trim();
    const isCentralCatalogueItem = !rawSupplierID && !rawSupplierName;
    const supplierId = isCentralCatalogueItem
      ? CENTRAL_STORE_GROUP_ID
      : rawSupplierID || rawSupplierName || 'unknown-supplier';
    const supplierName = isCentralCatalogueItem
      ? CENTRAL_STORE_GROUP_NAME
      : rawSupplierName || 'تأمین‌کننده نامشخص';
    const existing = groups.get(supplierId);
    const itemSubtotal = item.product.price * item.quantity;
    const itemOriginalSubtotal = (item.product.originalPrice || item.product.price) * item.quantity;

    if (existing) {
      existing.items.push(item);
      existing.itemCount += item.quantity;
      existing.subtotal += itemSubtotal;
      existing.originalSubtotal += itemOriginalSubtotal;
      existing.discount += itemOriginalSubtotal - itemSubtotal;
      return;
    }

    groups.set(supplierId, {
      key: supplierId,
      supplierId,
      supplierName,
      items: [item],
      itemCount: item.quantity,
      subtotal: itemSubtotal,
      originalSubtotal: itemOriginalSubtotal,
      discount: itemOriginalSubtotal - itemSubtotal,
    });
  });

  return Array.from(groups.values());
};
