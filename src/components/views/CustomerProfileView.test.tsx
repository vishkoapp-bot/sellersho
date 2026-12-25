import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { CustomerReturnsMenuRow } from './CustomerProfileView';
import { orderApi } from '../../services/orderApi';

const stubFetch = (payload: unknown) => {
  const calls: Array<{ url: string; init: any }> = [];
  const prev = globalThis.fetch;
  (globalThis as any).fetch = async (url: string, init: any) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => payload,
    };
  };
  return { calls, restore: () => { (globalThis as any).fetch = prev; } };
};

const renderRow = (returnsCount: number | null) =>
  renderToStaticMarkup(
    <CustomerReturnsMenuRow returnsCount={returnsCount} onOpen={() => {}} />,
  );

it('returns row shows the store return count with the return-window note', () => {
  const html = renderRow(2);
  assert.match(html, /مرجوعی‌های من/);
  assert.match(html, /۲ مرجوعی ثبت شده/);
  assert.match(html, /مهلت مرجوعی را در جزئیات سفارش ببینید/);
});

it('returns row shows the honest empty state when there are no returns, and a loading state while fetching', () => {
  assert.match(renderRow(0), /هنوز مرجوعی‌ای ثبت نکرده‌اید/);
  assert.match(renderRow(0), /مهلت مرجوعی را در جزئیات سفارش ببینید/);
  assert.match(renderRow(null), /در حال دریافت…/);
  assert.doesNotMatch(renderRow(null), /مرجوعی ثبت شده/);
});

it('return pages request the store and preserve the cursor from the response', async () => {
  const { calls, restore } = stubFetch({ returns: [{ id: 'r1' }, { id: 'r2' }], nextCursor: 'second' });
  try {
    const page = await orderApi.getMyReturnsPage('store-one', 'first');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/v1/returns?storeId=store-one&cursor=first');
    assert.equal(calls[0].init.method ?? 'GET', 'GET');
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0].id, 'r1');
    assert.equal(page.nextCursor, 'second');
  } finally {
    restore();
  }
});

it('the profile requests the total for the current store independently of its returns pages', async () => {
  const { calls, restore } = stubFetch({ total: 72 });
  try {
    assert.equal(await orderApi.getMyReturnCount('store-two'), 72);
    assert.equal(calls[0].url, '/api/v1/returns?storeId=store-two&summary=1');
  } finally {
    restore();
  }
});
