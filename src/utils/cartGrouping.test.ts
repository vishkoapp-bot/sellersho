import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CartItem, Product } from '../types';
import { CENTRAL_STORE_GROUP_ID, CENTRAL_STORE_GROUP_NAME, getCartSupplierGroups } from './cartGrouping';

const product = (overrides: Partial<Product>): Product => ({
  id: 'p-1', title: 'کالای آزمون', slug: 'test-product', category: 'test',
  supplierId: '', supplierName: '', originalPrice: 120_000, price: 100_000,
  supplierBaseCost: 80_000, platformMargin: 0, discountPercent: 0,
  cashbackPercent: 0, rating: 0, reviewsCount: 0, salesCount: 0, stock: 0,
  image: '', images: [], specs: {}, description: '', warehouse: 'انبار مرکزی',
  preparationDays: 1, supplierWarranty: '', ...overrides,
});

const line = (value: Product, quantity = 1): CartItem => ({
  product: value, quantity, storeId: 'store-central', storeName: 'فروشگاه مرکزی',
});

test('central catalogue products are grouped under the central store, not an unknown supplier', () => {
  const groups = getCartSupplierGroups([
    line(product({ id: 'central-1' }), 1),
    line(product({ id: 'central-2' }), 2),
  ]);

  assert.equal(groups.length, 1);
  assert.equal(groups[0].supplierId, CENTRAL_STORE_GROUP_ID);
  assert.equal(groups[0].supplierName, CENTRAL_STORE_GROUP_NAME);
  assert.equal(groups[0].itemCount, 3);
  assert.equal(groups[0].subtotal, 300_000);
});

test('supplier-owned products remain separated from the central catalogue group', () => {
  const groups = getCartSupplierGroups([
    line(product({ id: 'central-1' })),
    line(product({ id: 'supplier-1', supplierId: 'sup-1', supplierName: 'تأمین‌کننده آزمون' })),
  ]);

  assert.deepEqual(groups.map(group => group.supplierId), [CENTRAL_STORE_GROUP_ID, 'sup-1']);
});
