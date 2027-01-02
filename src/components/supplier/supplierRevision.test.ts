import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProductMatrix, serializeProductDraft } from '../../services/productModel';
import { priceStockDraft, priceStockIssue, revisionLines, type PublishedProduct } from './supplierRevision';

function fixture(costs: (number | null)[]) {
  const product: PublishedProduct['proposed'] = {
    id: 'item', title: 'کیف', slug: 'bag', categorySlug: 'bags', supplierId: 'supplier',
    schemaVersion: 2, productType: costs.length === 1 ? 'simple' : 'variable', supplierBaseCost: 10000,
    originalPrice: 0, stock: 5 * costs.length, platformMargin: 0, isOriginal: true, imageUrl: '', description: '',
    warehouseName: '', preparationDays: 1, supplierWarranty: '', supplyOption: '1day',
  };
  const models: PublishedProduct['models'] = costs.map((cost, i) => ({
    id: 'm' + i, spnc: 'SKU' + i, variant_name: 'Model ' + i, supplier_base_cost: cost, stock: 5, inventory_mode: 'tracked',
  }));
  const details: PublishedProduct['details'] = {
    title: product.title, brand: '', barcode: '', description: '', warranty: '', isOriginal: true,
    categorySlug: 'bags', nicheIds: [], fulfillmentMethod: 'warehouse', specs: {}, preparationDays: 1,
    weightGrams: 500, heightMm: 100, lengthMm: 100, widthMm: 100,
    packagingLengthMm: 0, packagingWidthMm: 0, packagingHeightMm: 0,
  };
  const source: PublishedProduct = {
    target: { product, canManageStock: true }, proposed: product, models, proposedModels: models,
    current: details, details, originalImages: [], removed: new Set<string>(), added: [], reason: '',
    draft: {
      title: product.title, brand: '', noBrand: true, warranty: '', category: null, selectedNicheIds: [],
      description: '', prepDays: '1', fulfillment: 'warehouse', warehouseId: '', isOriginal: true,
      weightGrams: '500', lengthCm: '10', widthCm: '10', heightCm: '10',
      packLengthCm: '', packWidthCm: '', packHeightCm: '', images: [],
    },
  };
  const prices = priceStockDraft(source);
  return { prices, source, edits: () => revisionLines(source, source.current, prices, '', '', []) };
}

test('a stock-only edit keeps a different model cost and product base intact', () => {
  const { prices, edits } = fixture([15000]);
  assert.equal(prices.models[0].price, '15000');
  assert.deepEqual(edits(), []);
  prices.models[0].stock = '0';
  assert.deepEqual(edits().map(e => e.operation), ['stock']);
  assert.equal(edits()[0].changes.variantId, 'm0');
});

test('a cheaper model does not silently reprice an untouched model that inherited the base', () => {
  const { prices, source, edits } = fixture([null, 15000]);
  assert.deepEqual(edits(), []);
  prices.models[1].price = '8000';
  assert.deepEqual(edits(), [
    { operation: 'pricing', changes: { new_supplier_base_cost: 8000 } },
    { operation: 'variants/m0/pricing', changes: { supplierBaseCost: 10000 } },
    { operation: 'variants/m1/pricing', changes: { supplierBaseCost: 8000 } },
  ]);
  prices.models[1].price = '';
  assert.match(priceStockIssue(source, prices) || '', /قیمت/);
});

test('a sale must have a valid amount and only affects the selected model', () => {
  const { prices, source, edits } = fixture([10000, 12000]);
  const sale = prices.models[1].options;
  sale.saleEnabled = true;
  assert.match(priceStockIssue(source, prices) || '', /تخفیف/);
  sale.salePrice = '13301';
  assert.match(priceStockIssue(source, prices) || '', /مضرب/);
  sale.salePrice = '13300';
  assert.equal(priceStockIssue(source, prices), undefined);
  assert.deepEqual(edits(), [{ operation: 'variants/m1/sale', changes: { salePrice: 13300, saleFrom: null, saleTo: null } }]);
});

test('simple drafts require a price when sale is checked and never send dates without a sale', () => {
  const product = { version: 2 as const, type: 'simple' as const, attributes: [] };
  const [row] = buildProductMatrix(product, [], () => 'main');
  Object.assign(row, { cost: '10000', stock: '3', saleEnabled: true });
  assert.throws(() => serializeProductDraft(product, [row]), /حراج/);
  row.saleEnabled = false;
  row.saleFrom = '2030-01-01T10:00';
  const [variant] = serializeProductDraft(product, [row]).variants;
  assert.equal(variant.sale_from, null);
  assert.equal(variant.sale_price, null);
});
