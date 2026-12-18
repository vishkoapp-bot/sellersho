import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSellerTopics, searchTopics } from './sellerTopics';
import { getCentralDeals } from '../utils/centralDeals';
import type { Product, Store } from '../types';

const official = [
  { id: 'niche-gold18', title: 'طلا و زیورآلات ۱۸ عیار استاندارد', slug: 'gold-jewelry', categorySlug: 'gold' },
  { id: 'audio', title: 'پخش‌کنندهٔ موسیقی', slug: 'audio-speaker', categorySlug: 'digital' },
];
const categories = [
  { id: 'bowl', title: 'ظرف آب', slug: 'water-bowl', parentId: 'cats' },
  { id: 'cats', title: 'لوازم گربه', slug: 'cat', parentId: 'pet' },
  { id: 'sport', title: 'ورزشی', slug: 'sport' },
  { id: 'bottle', title: 'ظرف آب', slug: 'sports-bottle', parentId: 'sport' },
  { id: 'pet', title: 'حیوانات خانگی', slug: 'pet' },
];
const topics = buildSellerTopics(official, categories);

test('lookup keeps IDs stable across a category rename, resolves niche aliases and skips retired IDs', () => {
  assert.deepEqual(topics.resolve(['category:cats', 'niche-gold', 'category:missing', 'niche-gold18']), ['category:cats', 'niche-gold18']);
  assert.deepEqual(topics.productIds({ category: 'water-bowl', nicheIds: ['audio'] }),
    ['audio', 'category:bowl', 'category:cats', 'category:pet']);
  assert.deepEqual(topics.productIds({ category: 'gold-silver' }), ['niche-gold18']);
  assert.deepEqual(topics.productIds({ category: 'missing' }), []);
});

test('topic search normalizes localized letters and digits, disambiguates paths and accepts out-of-order data', () => {
  assert.deepEqual(searchTopics(topics.all, 'حيوانات  ظرف آب').map(row => row.id), ['category:bowl']);
  assert.deepEqual(searchTopics(topics.all, 'عيار 18').map(row => row.id), ['niche-gold18']);
  assert.deepEqual(searchTopics(topics.all, 'پخش كننده').map(row => row.id), ['audio']);
  assert.equal(searchTopics(topics.all, 'ظرف آب').length, 2);
});

test('my-topic deals include a selected subtree without importing other stores or changing manual selections', () => {
  const product = (id: string, category: string) => ({ id, category, stock: 5, discountPercent: 15 } as Product);
  const items = [product('mine', 'water-bowl'), product('not-mine', 'water-bowl'), product('other', 'sports-bottle')];
  const store = { ownerType: 'dropshipper', activeProductIds: ['mine', 'other'], selectedNicheIds: ['category:pet'], centralDealsFilter: 'my_niches' } as Store;
  assert.deepEqual(getCentralDeals(items, store, topics).map(p => p.id), ['mine']);
  assert.deepEqual(getCentralDeals(items, { ...store, centralDealsFilter: 'manual', centralDealsProductIds: ['other'] }, topics).map(p => p.id), ['other']);
});
