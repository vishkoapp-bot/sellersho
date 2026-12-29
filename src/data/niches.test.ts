import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getProductNicheIds } from './niches';

test('unclassified products do not acquire a made-up watch, book or car niche', () => {
  for (const category of ['food-for-cats', 'supermarket', 'travel', 'tools', '', 'constructor']) {
    assert.deepEqual(getProductNicheIds({ category, nicheIds: [] }), []);
  }
});

test('broad categories cannot imply unrelated specialist topics', () => {
  for (const category of ['digital', 'fashion', 'gold-silver']) {
    assert.deepEqual(getProductNicheIds({ category, nicheIds: [] }), []);
    assert.deepEqual(getProductNicheIds({ category }), []);
  }
  assert.deepEqual(getProductNicheIds({ category: 'digital', nicheIds: ['niche-headphone'] }), ['niche-headphone']);
});
