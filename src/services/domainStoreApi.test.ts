import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { resolveDomainStore } from './domainStoreApi';

test('custom-domain lookup retries one transient failure and keeps the resolved slug', async () => {
  let calls = 0;
  const fetch = mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    calls++;
    assert.equal(String(input), '/api/v1/domain-store');
    assert.equal(new Headers(init?.headers).get('Accept'), 'application/json');
    if (calls === 1) throw new TypeError('connection reset');
    return Response.json({ slug: 'vishkostor' });
  });
  try {
    assert.deepEqual(await resolveDomainStore(), { slug: 'vishkostor' });
    assert.equal(calls, 2);
  } finally {
    fetch.mock.restore();
  }
});

test('an unknown custom domain remains an unscoped route without retrying', async () => {
  let calls = 0;
  const fetch = mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response('', { status: 404 });
  });
  try {
    assert.equal(await resolveDomainStore(), null);
    assert.equal(calls, 1);
  } finally {
    fetch.mock.restore();
  }
});

test('a second failed lookup rejects instead of silently choosing a wrong storefront', async () => {
  const fetch = mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  try {
    await assert.rejects(resolveDomainStore());
  } finally {
    fetch.mock.restore();
  }
});
