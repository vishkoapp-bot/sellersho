import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Store } from '../../types';
import { invitationPath } from './AdminReferralNetworkTab';

test('invitation paths use existing links, stop on cycles and identify partial data', () => {
  const parent = { id: 'store-1' } as Store;
  const child = { id: 'store-2' } as Store;
  const directory = new Map([[parent.id, parent], [child.id, child]]);
  assert.deepEqual(invitationPath(child, directory).chain, []);
  child.referrerSellerId = parent.id;
  assert.deepEqual(invitationPath(child, directory), { chain: [parent], status: '' });
  parent.referrerSellerId = child.id;
  assert.deepEqual(invitationPath(child, directory), { chain: [parent], status: 'حلقه در دعوت‌ها' });
  assert.equal(invitationPath(child, new Map()).status, 'معرف در فهرست نیست');
});
