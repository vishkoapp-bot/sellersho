import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldGoBackInHistory } from './notFoundNavigation';

test('only uses browser history when the previous page belongs to the same origin', () => {
  assert.equal(shouldGoBackInHistory({ historyLength: 3, currentOrigin: 'https://seller.sellersho.ir', referrer: 'https://seller.sellersho.ir/products' }), true);
  assert.equal(shouldGoBackInHistory({ historyLength: 3, currentOrigin: 'https://seller.sellersho.ir', referrer: 'https://example.com/account' }), false);
  assert.equal(shouldGoBackInHistory({ historyLength: 1, currentOrigin: 'https://seller.sellersho.ir', referrer: 'https://seller.sellersho.ir/products' }), false);
});

test('treats missing or malformed referrers as a safe fallback', () => {
  assert.equal(shouldGoBackInHistory({ historyLength: 4, currentOrigin: 'https://seller.sellersho.ir', referrer: '' }), false);
  assert.equal(shouldGoBackInHistory({ historyLength: 4, currentOrigin: 'https://seller.sellersho.ir', referrer: 'not a url' }), false);
});
