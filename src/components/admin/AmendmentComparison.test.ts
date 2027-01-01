import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amendmentGroups, warehouseDisplay } from './AmendmentComparison';

test('renders only resolved supplier warehouse labels on both sides of a change', () => {
  const item = { warehouseNames: { 'swh-old': 'انبار قم', 'swh-new': 'انبار تهران' } };
  assert.equal(warehouseDisplay(item, 'supplierWarehouseId', 'swh-old'), 'انبار قم');
  assert.equal(warehouseDisplay(item, 'warehouseId', 'swh-new'), 'انبار تهران');
  assert.equal(warehouseDisplay(item, 'supplierWarehouseId', 'swh-missing'), 'انبار در دسترس نیست');
  assert.equal(warehouseDisplay(item, 'title', 'swh-old'), 'swh-old');
});

test('legacy gallery actions show the resulting order, including a new cover or deletion', () => {
  const previous = ['a', 'b', 'c'].map(id => ({ id, imageUrl: '/' + id }));
  const urls = (operation: string, changes = {}) =>
    amendmentGroups({ operation, previous, changes })[0].rows[0].after;
  assert.deepEqual(urls('images/reorder', { orderedIds: ['b', 'c', 'a'] }), ['/b', '/c', '/a']);
  assert.deepEqual(urls('images/b/cover'), ['/b', '/a', '/c']);
  assert.deepEqual(urls('variants/v1/images/a'), ['/b', '/c']);
  assert.deepEqual(urls('images', { imageUrls: ['/d'] }), ['/a', '/b', '/c', '/d']);
});

test('revision pairs field aliases, preserves zero and false, and hides unchanged fields', () => {
  const edits = [
    { operation: 'stock', changes: { new_stock: 0, expectedStock: 2, reason: 'شمارش', variantId: 'v1' } },
    { operation: 'variants/v1/pricing', changes: { clear: true } },
    { operation: 'details', changes: { isOriginal: false, title: 'کالا', specs: { جنس: 'نخ' } } },
  ];
  const previous = { edits: [
    { changes: { stock: 2, name: 'مدل' } }, { changes: { price: 150 } },
    { changes: { isOriginal: true, title: 'کالا', specs: { جنس: 'نخ', رنگ: 'سبز' } } },
  ] };
  const groups = amendmentGroups({ operation: 'revision', previous, changes: { edits } });
  assert.deepEqual(groups.flatMap(group => group.rows.map(r => [r.field, r.before, r.after])), [
    ['stock', 2, 0], ['supplierBaseCost', 150, null], ['isOriginal', true, false], ['specs', 'سبز', undefined],
  ]);
  assert.equal(groups[0].reason, 'شمارش');
  assert.equal(groups[0].variant, 'v1');
  assert.equal(groups[2].rows[1].caption, 'ویژگی · رنگ');
});

test('unchanged photo order and audit notes do not create extra highlights', () => {
  assert.deepEqual(amendmentGroups({ operation: 'images/reorder', previous: [{ id: 'a', imageUrl: '/a' }], changes: { orderedIds: ['a'] } }), []);
  assert.deepEqual(amendmentGroups({ operation: 'stock', previous: { stock: 5 }, changes: { new_stock: 5, reason: 'شمارش' } }), []);
});
