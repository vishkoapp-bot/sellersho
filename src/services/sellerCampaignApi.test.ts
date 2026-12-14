import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, tokenStore } from './apiClient';
import { storeApi } from './storeApi';

test('seller campaign creation uses the shared authenticated API client', async () => {
  const getToken = mock.method(tokenStore, 'getToken', () => 'seller-session-token');
  const fetch = mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), '/api/v1/stores/my-store/campaigns');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer seller-session-token');
    assert.deepEqual(JSON.parse(String(init?.body)), {
      name: 'کمپین تازه', type: 'banner', productIds: ['product-1'], status: 'active', configuration: {},
    });
    return Response.json({ id: 'campaign-1', storeId: 'store-1', name: 'کمپین تازه', type: 'banner', status: 'active', productIds: ['product-1'], configuration: {} }, { status: 201 });
  });
  try {
    const campaign = await storeApi.createSellerCampaign('my-store', { name: 'کمپین تازه', type: 'banner', productIds: ['product-1'], status: 'active' });
    assert.equal(campaign.id, 'campaign-1');
  } finally {
    fetch.mock.restore();
    getToken.mock.restore();
  }
});

test('seller campaign creation keeps mapped API errors intact', async () => {
  const fetch = mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Unauthorized' }, { status: 401 }));
  try {
    await assert.rejects(
      storeApi.createSellerCampaign('my-store', { name: 'کمپین', type: 'link', productIds: [], status: 'active' }),
      (cause: unknown) => cause instanceof ApiError && cause.status === 401 && cause.message === 'نشست شما تمام شده؛ دوباره وارد شوید.',
    );
  } finally {
    fetch.mock.restore();
  }
});
