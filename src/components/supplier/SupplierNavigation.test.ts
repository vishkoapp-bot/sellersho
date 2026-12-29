import assert from 'node:assert/strict';
import test from 'node:test';
import { getSupplierNavigation, supplierMobileGroups, supplierRelatedSections } from './SupplierNavigation';

test('each supplier section belongs to one family on both desktop and mobile', () => {
  const roles = ['products.manage', 'inventory.manage', 'orders.manage', 'finance.manage', 'marketing.manage', 'supplier.manage'];
  for (let mask = 1; mask < 2 ** roles.length; mask++) {
    const permissions = roles.filter((_, i) => mask & (1 << i));
    const groups = getSupplierNavigation(permissions);
    const mobile = supplierMobileGroups(groups);
    const ids = groups.flatMap(group => group.items.map(i => i.id));
    assert.ok(groups.length <= 7 && mobile.length <= 5);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(mobile.flatMap(group => group.items.map(i => i.id)).sort(), ids.sort());
    assert.equal(ids.includes('products'), permissions.some(p => ['products.manage', 'supplier.manage'].includes(p)));
    assert.equal(ids.includes('inbound'), permissions.some(p => ['inventory.manage', 'supplier.manage'].includes(p)));
    assert.deepEqual(supplierRelatedSections(groups, 'products'), []);
    const shipping = permissions.some(p => ['orders.manage', 'supplier.manage'].includes(p));
    for (const menu of [groups, mobile]) {
      const entry = menu.find(group => group.items.some(item => item.id === 'shipping-methods'));
      assert.equal(entry?.items.length, shipping ? 1 : undefined);
    }
    assert.deepEqual(supplierRelatedSections(groups, 'shipping-methods'), []);
    if (ids.includes('inventory')) {
      assert.deepEqual(supplierRelatedSections(groups, 'inventory').map(([id]) => id),
        ['inventory', 'inbound', 'my-warehouses', 'discrepancies']);
    }
  }
});
