import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FixtureStoreContext } from './storeContext';
import { ToastProvider } from '../../../src/context/ToastContext';
import { SellerAnalyticsTab } from '../../../src/components/seller/SellerAnalyticsTab';
import { SellerOverviewTab } from '../../../src/components/seller/SellerOverviewTab';
import { sellerSectionHref } from '../../../src/components/seller/SellerNavigation';
import { SellerWalletTab } from '../../../src/components/seller/SellerWalletTab';
import { SellerProfileProvider } from '../../../src/context/SellerProfileContext';
import { SellerSubscriptionTab } from '../../../src/components/seller/SellerSubscriptionTab';
import { storeApi } from '../../../src/services/storeApi';
import { isMockMode, tokenStore } from '../../../src/services/apiClient';

const params = new URLSearchParams(window.location.search);
const view = params.get('view');
const analyticsRequests: Array<{ storeId: string | null; signal?: AbortSignal | null; resolve: (response: Response) => void }> = [];
const reportRequests: Array<{ slug: string; signal?: AbortSignal; resolve: (report: { revenue: number; profit: number; orders: number; units: number }) => void }> = [];
const withdrawalRequests: Array<{ amount: number; shaba: string }> = [];
const withdrawalKeys: string[] = [];
const recordedWithdrawals = new Map<string, Record<string, unknown>>();
const earlyReads: Array<{ storeId: string; resolve: (response: Response) => void }> = [];
const serviceRequests: Array<{ storeId: string; service: string; key: string; quote: object; complete: () => void }> = [];
let payoutReads = 0;
let withdrawalReads = 0;
const availableAmount = Number(params.get('balance') ?? 52800);
const floor = params.get('floor');
let releaseBalance: (() => void) | undefined;
let releaseBreakdown: (() => void) | undefined;
let invalidEvents = 0;
document.addEventListener('invalid', () => { invalidEvents += 1; }, true);
storeApi.getSellerReport = (slug, _start, _end, options) => params.has('deferReport')
  ? new Promise(resolve => reportRequests.push({ slug, signal: options?.signal, resolve }))
  : Promise.resolve({ revenue: 1000, profit: 0, orders: 3, units: 4, pendingProfit: 0 });
storeApi.getOwnedBalance = async slug => {
  if (params.has('deferBalance')) {
    await new Promise<void>(resolve => { releaseBalance = resolve; });
  }
  if (params.has('balanceFailure')) throw new Error('Fixture balance failure');
  const pending = params.has('loseWithdrawalResponse')
    ? [...recordedWithdrawals.values()].filter(withdrawal => withdrawal.storeId === slug).reduce((total, withdrawal) => total + Number(withdrawal.grossAmount), 0)
    : 0;
  return { storeId: slug, availableAmount: availableAmount - pending, bonusAvailable: 0, bonusLocked: 0, referralCommissionEarned: 0, unsettledAmount: 0 } as Awaited<ReturnType<typeof storeApi.getOwnedBalance>>;
};
storeApi.getWalletBreakdown = async slug => {
  if (params.has('deferBreakdown')) {
    await new Promise<void>(resolve => {
      releaseBreakdown = () => {
        releaseBreakdown = undefined;
        resolve();
      };
    });
  }
  if (params.has('breakdownFailure')) throw new Error('Fixture breakdown failure');
  return {
    storeId: slug, availableAmount, pendingProfit: 12000, releasedProfit: 63000, pendingEarlyGross: 0,
    settlementSettings: {
      earlyWithdrawalFeePct: 5,
      earlyWithdrawalMinimumToman: floor === null ? 1000000 : Number(floor),
    },
  };
};
storeApi.getOwnedStores = async () => [];
storeApi.getStoreBySlug = async () => undefined;
storeApi.getStoreOrders = async () => [{ storeId: 'a', status: 'processing', paymentStatus: 'paid', dropshipperProfit: 900 }] as Awaited<ReturnType<typeof storeApi.getStoreOrders>>;

import { plans } from '../membership';
let active = params.has('expiredGold') ? plans[3] : plans[0];
let expiresAt: string | null = active === plans[0] ? null : '2025-11-29T12:00:00Z';
let revision = 0;
let trial = false;
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, options) => {
  const url = new URL(String(input), window.location.href);
  if (url.pathname === '/api/v1/subscription-plans') return Promise.resolve(Response.json(plans));
  if (/^\/api\/v1\/seller\/stores\/[^/]+\/setup-signals$/.test(url.pathname)) return Promise.resolve(Response.json({ linkShared: true, hasOrders: true }));
  if (url.pathname === '/api/v1/seller/profile') return Promise.resolve(Response.json({ profile: {
    ...active, planId: active.id, planName: active.name, rank: active.sortOrder, expiresAt, expired: expiresAt !== null && Date.parse(expiresAt) <= Date.now(),
    trialActive: trial, trialUsed: active !== plans[0], revision, legacy: false, productCount: 20, storeCount: 1, domainCount: 0, nicheIds: [],
  } }));
  const financeRoute = /^\/api\/v1\/stores\/([^/]+)\/(payouts|early-withdrawals|services)$/.exec(url.pathname);
  const [, storeId, operation] = financeRoute ?? [];
  if (operation === 'payouts') {
    if (params.has('failPayoutRead') && ++payoutReads === 1) return Promise.resolve(Response.json({}, { status: 500 }));
    if (params.has('transferredEarlyWithdrawal')) return Promise.resolve(Response.json({ payouts: [{
      id: 'linked-payout', storeId, amount: 1234567, status: 'transfer_confirmed', createdAt: '2026-11-29T13:00:00Z',
    }], hasMore: false, limit: 20 }));
    return Promise.resolve(Response.json({ payouts: [], hasMore: false, limit: 20 }));
  }
  if (operation === 'early-withdrawals' && options?.method === 'POST') {
    const request = JSON.parse(String(options.body));
    const key = new Headers(options.headers).get('Idempotency-Key') ?? '';
    withdrawalRequests.push(request);
    withdrawalKeys.push(key);
    const feeAmount = Math.trunc(request.amount * 0.05);
    const recorded = recordedWithdrawals.get(key) ?? {
      id: `withdrawal-${recordedWithdrawals.size + 1}`, storeId, grossAmount: request.amount,
      feePct: 5, shaba: request.shaba, bankName: 'Fixture Bank', createdAt: '2026-11-29T12:00:00Z',
      feeAmount, netAmount: request.amount - feeAmount, status: 'pending',
    };
    recordedWithdrawals.set(key, recorded);
    if (params.has('loseWithdrawalResponse') && withdrawalRequests.length === 1) return Promise.reject(new TypeError('Fixture response lost'));
    return Promise.resolve(Response.json(recorded, { status: 201 }));
  }
  if (operation === 'early-withdrawals') {
    if (params.has('failEarlyRead') && ++withdrawalReads === 1) return Promise.resolve(Response.json({}, { status: 500 }));
    if (params.has('deferEarlyRead')) return new Promise(resolve => earlyReads.push({ storeId, resolve }));
    if (params.has('transferredEarlyWithdrawal')) return Promise.resolve(Response.json([{
      id: 'early-with-linked-payout', storeId, status: 'approved', payoutRequestId: 'linked-payout',
      grossAmount: 1234567, feePct: 0, feeAmount: 0, netAmount: 1234567,
      shaba: 'IR060170000000000000000000', bankName: 'Fixture Bank', createdAt: '2026-11-29T12:00:00Z',
    }]));
    return Promise.resolve(Response.json([...recordedWithdrawals.values()].filter(withdrawal => withdrawal.storeId === storeId)));
  }
  if (operation === 'services' && options?.method === 'POST') {
    const { service, quote } = JSON.parse(String(options.body));
    const key = new Headers(options.headers).get('Idempotency-Key') ?? '';
    const selected = plans.find(plan => plan.id === service)!;
    return new Promise(resolve => serviceRequests.push({
      storeId, service, key, quote, complete: () => {
        if (params.has('staleQuote')) return resolve(Response.json({ error: 'قیمت تغییر کرد' }, {status: 409}));
        if (quote.revision === revision) {
          trial = active === plans[0];
          active = selected;
          revision++;
          expiresAt = new Date(Date.now() + (trial ? 30 : selected.durationDays) * 86400000).toISOString();
        }
        if (params.has('lostAck') && serviceRequests.length === 1) return resolve(Response.json({}));
        resolve(Response.json({
          id: storeId, activePlanId: service, amount: trial ? 0 : selected.price, trial, revision,
          durationDays: trial ? 30 : selected.durationDays, planExpiresAt: expiresAt,
        }));
      },
    }));
  }
  if (url.pathname !== '/api/v1/seller/analytics') return nativeFetch(input, options);
  return new Promise(resolve => analyticsRequests.push({ storeId: url.searchParams.get('storeId'), signal: options?.signal, resolve }));
};
tokenStore.setToken('fixture');

function Fixture() {
  const [currentStore, setStore] = useState({
    id: params.has('noStore') ? undefined : 'a', slug: 'a', name: 'Seller A',
    activeProductIds: ['fixture-product'],
  });
  const [planPatches, setPlanPatches] = useState<Record<string, { activePlanId: string; planExpiresAt: string }>>(() =>
    params.has('expiredGold') ? { a: { activePlanId: 'gold', planExpiresAt: '2025-11-29T12:00:00Z' } } : {});
  const [orders, setOrders] = useState<unknown[]>(() => view === 'wallet' && isMockMode()
    ? [{ storeId: 'a', status: 'delivered', profitReleased: true, dropshipperProfit: availableAmount }]
    : []);
  (window as any).sellerMoney = {
    select: (id: string) => setStore({ id, slug: id, name: 'Seller ' + id, activeProductIds: ['fixture-product'] }),
    refreshOrders: () => setOrders([{}]),
    balancePending: () => releaseBalance !== undefined,
    resolveBalance: () => releaseBalance?.(),
    breakdownPending: () => releaseBreakdown !== undefined,
    resolveBreakdown: () => releaseBreakdown?.(),
    withdrawalRequests: () => withdrawalRequests,
    withdrawalKeys: () => withdrawalKeys,
    recordedWithdrawals: () => recordedWithdrawals.size,
    earlyReads: () => earlyReads.map(read => read.storeId),
    resolveEarlyRead: (index: number, grossAmount: number) => {
      const { storeId, resolve } = earlyReads[index];
      resolve(Response.json([{
        id: `withdrawal-${storeId}`, storeId, grossAmount, feePct: 0, feeAmount: 0, netAmount: grossAmount,
        shaba: 'IR060170000000000000000000', bankName: 'Fixture Bank', status: 'pending', createdAt: '2026-11-29T12:00:00Z',
      }]));
    },
    serviceRequests: () => serviceRequests.map(({ storeId, service, key, quote }) => ({ storeId, service, key, quote })),
    completeService: (index: number) => serviceRequests[index].complete(),
    invalidEvents: () => invalidEvents,
    analytics: () => analyticsRequests.map(request => ({ storeId: request.storeId, aborted: !!request.signal?.aborted })),
    report: () => reportRequests.map(request => ({ slug: request.slug, aborted: !!request.signal?.aborted })),
    resolveReport: (index: number, revenue: number) => reportRequests[index].resolve({ revenue, profit: 0, orders: 3, units: 4 }),
    resolveAnalytics: (index: number, totalRevenue: number) => analyticsRequests[index].resolve(new Response(JSON.stringify({
      totalRevenue, orderCount: 3, avgOrderValue: 0, sellerProfit: 20, views: 10, conversionRate: 0,
      statusBreakdown: [{ status: 'delivered', count: 3 }],
      periodComparison: { current: { revenue: 0, orders: 0, avgOrderValue: 0, profit: 0 }, previous: { revenue: 0, orders: 0, avgOrderValue: 0, profit: 0 } },
    }), { headers: { 'Content-Type': 'application/json' } })),
  };

  return (
    <FixtureStoreContext.Provider value={{
      currentStore: { ...currentStore, ...planPatches[currentStore.id ?? ''] }, orders,
      patchStore: (storeId, patch) => setPlanPatches(previous => ({ ...previous, [storeId]: patch })),
    }}>
      <ToastProvider>
        {view === 'analytics' ? <SellerAnalyticsTab /> : view === 'wallet' ? <SellerWalletTab /> : view === 'subscription' ? <SellerProfileProvider key={currentStore.id}><SellerSubscriptionTab onManageStores={() => {}} /></SellerProfileProvider> : (
          <SellerOverviewTab onNavigateTab={() => {}} sectionHref={(tab, work) => sellerSectionHref(tab, work, currentStore.id)} />
        )}
      </ToastProvider>
    </FixtureStoreContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
