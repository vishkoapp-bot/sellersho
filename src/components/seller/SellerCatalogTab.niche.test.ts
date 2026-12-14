import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSelectedNicheIds } from './SellerCatalogTab';
import type { Niche } from '../../types';

const taxonomy: Niche[] = [
  { id: 'niche-headphone', title: 'هدفون، هندزفری و اسپیکر بلوتوثی', slug: 'headphone', categorySlug: 'digital' },
  { id: 'niche-auto', title: 'لوازم فنی، نظم‌دهنده و نگهداری خودرو', slug: 'auto-accessories', categorySlug: 'digital' },
  { id: 'niche-smartwatch', title: 'ساعت هوشمند و گجت‌های پوشیدنی', slug: 'smartwatch', categorySlug: 'digital' },
];

test('normalizes legacy niche aliases against live taxonomy before a seller settings write', () => {
  assert.deepEqual(
    normalizeSelectedNicheIds(['niche-audio', 'niche-car', 'niche-smartwatch'], taxonomy),
    ['niche-headphone', 'niche-auto', 'niche-smartwatch'],
  );
});

test('drops only an unresolvable stale niche and keeps valid selected rows', () => {
  assert.deepEqual(
    normalizeSelectedNicheIds(['no-longer-exists', 'niche-smartwatch', 'niche-smartwatch'], taxonomy),
    ['niche-smartwatch'],
  );
});
