import { useEffect, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { isMockMode } from '../../services/apiClient';
import { getSellerWorkCounts } from '../../services/panelWorkApi';
import { storeApi, type SellerReportResponse } from '../../services/storeApi';
import { isUsableContract } from '../../services/contractApi';
import { getStoreSetupSignals, type StoreSetupSignals } from '../../services/storeLinkShare';
import { useSellerCatalogStatus } from './SellerCatalogStatus';
import { sellerRoadmap, type SellerGoalSignals } from './sellerGoalRoadmap';

type Read<T> = { slug: string; value?: T | null };

function readValue<T>(reading: Read<T> | undefined, slug: string | undefined) {
  return reading && slug && reading.slug === slug ? reading.value : undefined;
}

/**
 * Real signals for the goal-based home and goals view. Every read is keyed
 * by the current store slug, so switching stores invalidates the previous
 * store's numbers instead of showing them under the new store. A failed
 * read stays `undefined`/`null` (unknown), never zero.
 */
export function useSellerGoalSignals(onWork?: (work?: { slug: string; count: number }) => void) {
  const { currentStore, platformSettings } = useStore();
  const slug = currentStore?.slug;
  const storeId = currentStore?.id;
  const mockMode = isMockMode();
  const [attempt, setAttempt] = useState(0);
  const counts = useSellerCatalogStatus(storeId, slug, attempt);
  const [work, setWork] = useState<{ store: string; orders?: number; failed?: boolean }>();
  const [report, setReport] = useState<Read<SellerReportResponse>>();
  const [balance, setBalance] = useState<Read<{ available: number; balance: number | null }>>();
  const [pending, setPending] = useState<Read<number>>();
  const [setup, setSetup] = useState<Read<StoreSetupSignals>>();
  // In-session share tick, keyed by store slug: sharing store A must
  // never tick store B's roadmap.
  const [sharedNowSlug, setSharedNowSlug] = useState<string>();

  useEffect(() => {
    if (mockMode || !slug || !storeId) return;
    const controller = new AbortController();
    setWork(undefined);
    onWork?.(undefined);
    void getSellerWorkCounts(slug, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (!Number.isSafeInteger(result.orderFollowUp) || result.orderFollowUp < 0) throw new Error("Invalid order count");
      setWork({ store: storeId, orders: result.orderFollowUp });
      onWork?.({ slug, count: result.orderFollowUp });
    }).catch(() => {
      if (!controller.signal.aborted) setWork({ store: storeId, failed: true });
    });
    return () => controller.abort();
  }, [slug, storeId, mockMode, attempt, onWork]);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    const { signal } = controller;
    const read = <T,>(request: Promise<T>, publish: (reading: Read<T>) => void) => {
      publish({ slug });
      request.then(
        value => { if (!signal.aborted) publish({ slug, value }); },
        () => { if (!signal.aborted) publish({ slug, value: null }); },
      );
    };
    // Same 30-day window the analytics section reports, labelled as such.
    const end = new Date(); const start = new Date(end); start.setUTCDate(start.getUTCDate() - 29);
    const day = (d: Date) => d.toISOString().slice(0, 10);
    read(storeApi.getSellerReport(slug, day(start), day(end), { signal }), setReport);
    if (!mockMode) read(getStoreSetupSignals(slug, signal), setSetup);
    read(storeApi.getOwnedBalance(slug, { signal }).then(result => {
      if (result?.storeId !== storeId || !Number.isSafeInteger(result.availableAmount)) throw new Error("Invalid store amount");
      return { available: result.availableAmount, balance: Number.isSafeInteger(result.balance) ? result.balance : null };
    }), setBalance);
    read(storeApi.getWalletBreakdown(slug, { signal }).then(result => {
      if (result?.storeId !== storeId || !Number.isSafeInteger(result.pendingProfit)) throw new Error("Invalid store amount");
      return result.pendingProfit;
    }), setPending);
    return () => controller.abort();
  }, [slug, storeId, attempt, mockMode]);

  const activeWork = work && storeId && work.store === storeId ? work : undefined;
  const currentReport = readValue(report, slug);
  const wallet = readValue(balance, slug);
  const contract = {
    text: platformSettings?.contracts?.sellerContractText ?? '',
    version: platformSettings?.contracts?.sellerContractVersion ?? 0,
  };
  const signals: SellerGoalSignals = {
    hasStore: Boolean(currentStore?.name && slug),
    selectedCount: currentStore?.activeProductIds?.length ?? 0,
    publishedCount: counts?.published,
    attentionCount: counts?.attention,
    orderFollowUp: activeWork?.orders,
    hasOrders: readValue(setup, slug)?.hasOrders,
    linkShared: (slug !== undefined && sharedNowSlug === slug)
      || readValue(setup, slug)?.linkShared === true,
    contractPending: isUsableContract(contract)
      && (currentStore?.signedContractVersion ?? 0) < contract.version,
  };

  return {
    signals,
    setup: readValue(setup, slug),
    roadmap: sellerRoadmap(signals),
    counts,
    work: activeWork,
    workLoading: Boolean(!mockMode && slug && storeId && !activeWork),
    report: currentReport,
    availableBalance: wallet == null ? wallet : wallet.available,
    accountBalance: wallet == null ? wallet : wallet.balance,
    pendingProfit: readValue(pending, slug),
    retry: () => setAttempt(value => value + 1),
    setupFailed: readValue(setup, slug) === null,
    // Either setup read failing (per-store tick/orders, or catalog
    // counts) means the roadmap is partly unknown: the UI must say so
    // and offer a retry instead of silently showing the setup view.
    signalsFailed: readValue(setup, slug) === null || counts?.failed === true,
    markShared: () => setSharedNowSlug(slug),
  };
}
