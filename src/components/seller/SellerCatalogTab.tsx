import { markedUpPrice } from '../../utils/money';
import { showPaidSellerPlans } from '../../utils/sellerPlanVisibility';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Product } from '../../types';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { SellerProductPricingModal } from './SellerProductPricingModal';
import { SellerVariantWorkspace } from './SellerVariantWorkspace';
import { SellerCatalogStatus, SellerStoreShare, useSellerCatalogStatus } from './SellerCatalogStatus';
import { SellerTopicPicker } from './SellerTopicPicker';
import { useSellerTopics } from './useSellerTopics';
export { normalizeSelectedNicheIds } from '../../data/sellerTopics';
import { resolvePricing, resolvePlatformPct } from '../../utils/pricingEngine';
import { chosenProduct, chosenProductHint, forgetProduct } from '../../services/partnerProductChoice';
import { storeApi, type SellerProductCandidate, type SellerVariantEffectiveMargin } from '../../services/storeApi';
import { useSellerProfile } from '../../context/SellerProfileContext';
import { ApiError, isMockMode } from '../../services/apiClient';
import { catalogApi, type ProductDto } from '../../services/catalogApi';
import { mapBackendProduct, useProducts } from '../../context/ProductContext';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import { SupplierEmptyState } from '../supplier/SupplierResourceState';
import { Search, SlidersHorizontal, Layers, ChevronDown, Package, X } from 'lucide-react';

const searchBox = 'flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 focus-within:border-brand focus-within:ring-1 focus-within:ring-brand';
const searchInput = 'min-h-11 min-w-0 flex-1 bg-transparent text-base text-slate-800 placeholder:text-slate-500 focus:outline-hidden';
const secondaryAction = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-brand-bg focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60';
const inactiveBadge = 'غیرفعال — تا فعال نشود در فروشگاه نمایش داده نمی‌شود';
const candidateValidationBatchSize = 50;

// C5 (Batch 4b): cost-presence helpers. mapBackendProduct zeroes a
// missing baseCostB (ProductContext: supplierBaseCost is 0 when
// baseCostB is null), so post-mapping a missing cost is indistinguishable
// from a genuine 0. Presence is therefore captured from the raw scoped
// DTOs BEFORE mapping: the cost is missing iff for EVERY variant
// v.supplierBaseCost == null AND the product baseCostB == null
// (null/undefined only — NOT !cost, so a genuine 0 is a number and
// still renders computed 0/0/0).
export interface CatalogCostPresence {
  product: boolean;
  hasVariants?: true;
  variants: Record<string, boolean>;
}

export function buildCatalogCostPresence(items: ProductDto[]): Record<string, CatalogCostPresence> {
  const out: Record<string, CatalogCostPresence> = {};
  for (const d of items || []) {
    const variants: Record<string, boolean> = {};
    for (const v of d.variants || []) variants[v.id] = v.supplierBaseCost != null;
    out[d.id] = { product: d.baseCostB != null, variants };
    if (d.hasVariants) out[d.id].hasVariants = true;
  }
  return out;
}

// Effective cost of one variant row: the variant's own cost when the
// scoped DTO carried it, else the product's cost when the DTO carried
// that, else null (missing). No trailing `?? 0`: a missing cost must
// surface as «قیمت پایه در دسترس نیست», never as 0.
export function catalogVariantCost(
  variant: { supplierBaseCost?: number | null },
  productCost: number | null,
  variantKnown: boolean,
): number | null {
  if (variantKnown && variant.supplierBaseCost != null) return variant.supplierBaseCost;
  return productCost;
}

// Missing-only predicate for a row: the cost is missing iff NO cost is
// known for it — neither the product's nor any variant's. A missing
// presence entry (e.g. a row from the central fallback list, which by
// design carries no baseCostB) counts as missing, never as 0.
export function catalogRowCostMissing(
  product: { variants?: Array<{ id: string; supplierBaseCost?: number | null }> },
  presence?: CatalogCostPresence,
): boolean {
  if (!presence) return true;
  if (presence.product) return false;
  const variants = product.variants || [];
  return !variants.some((v) => presence.variants[v.id]);
}

export function shouldRefetchCatalogAfterConfirm(
  productDiffCount: number,
  putResult: { ok: boolean } | null,
): boolean {
  return productDiffCount > 0 && putResult !== null && putResult.ok === true;
}

// Scoped-fetch outcome -> the tab-level error state. A rejected walk,
// an incomplete walk, and a non-array resolve are all the same visible
// failure state ('walk'); a walk the server answered without the
// inactive carve-out is the re-login state ('inactive'). A COMPLETE
// walk is a success even when the assortment is genuinely empty —
// an empty + complete walk proceeds to setScopedProducts([]) and the
// empty state (pre-Batch 4 behavior), never the retry error card.
export function resolveScopedCatalogOutcome(
  result: { items?: unknown; complete?: boolean; includeInactiveApplied?: boolean } | null | undefined,
): 'ok' | 'walk' | 'inactive' {
  if (!result || !Array.isArray(result.items)) return 'walk';
  if (!result.complete) return 'walk';
  if (result.includeInactiveApplied !== true) return 'inactive';
  return 'ok';
}

export function addedProductIds(pending: string[], saved: string[]): string[] {
  const savedIds = new Set(saved);
  return pending.filter((id) => !savedIds.has(id));
}

export function removedProductIds(saved: string[], pending: string[]): string[] {
  return addedProductIds(saved, pending);
}

export function unionUndoProductIds(freshIds: string[], removedIds: string[]): string[] {
  return [...new Set([...freshIds, ...removedIds])];
}

export function staleAddedIds(addedIds: string[], eligibleIds: string[]): string[] {
  return addedProductIds(addedIds, eligibleIds);
}

// One real variant row for the card triple: base / sale / profit / pct
// all come from the SAME variant — the cheapest purchasable one (else
// the cheapest overall, e.g. everything out of stock) — never the
// per-field minima of different variants stitched into a combination
// that does not exist.
export interface CatalogVariantPriceRow {
  baseV: number;
  finV: number;
  profitV: number;
  pct: number;
  purchasable: boolean;
  unverified: boolean;
}

export function pickCatalogVariantRow<T extends CatalogVariantPriceRow>(rows: T[]): T | undefined {
  const purchasable = rows.filter((row) => row.purchasable);
  const pool = purchasable.length > 0 ? purchasable : rows;
  return pool.reduce<T | undefined>(
    (best, row) => (best === undefined || row.finV < best.finV ? row : best), undefined);
}

// Removing a product wipes its per-store variant visibility and store
// default on the backend (variant margins survive). Snapshot both
// BEFORE the removal PUT so undo can put them back. The scoped list
// omits hidden variants and the central list carries all of them, so
// hidden = central minus scoped (the same reading renderRow uses).
// Returns null when the snapshot cannot be taken reliably — undo then
// restores the product only and must say so, never claim full success.
export interface UndoVariantSettings {
  hiddenVariantIds: string[];
  defaultVariantId: string | null;
}

type SnapshotProduct = {
  id: string;
  productType?: string;
  variants?: Array<{ id: string }>;
  storeDefaultVariantId?: string | null;
};

export function buildUndoVariantSnapshot(
  removedIds: string[],
  scopedProducts: SnapshotProduct[] | null,
  centralProducts: SnapshotProduct[],
): Record<string, UndoVariantSettings> | null {
  if (!scopedProducts) return null;
  const snapshot: Record<string, UndoVariantSettings> = {};
  for (const id of removedIds) {
    const scoped = scopedProducts.find((product) => product.id === id);
    if (!scoped) return null;
    const scopedVariantIds = new Set((scoped.variants ?? []).map((variant) => variant.id));
    const central = centralProducts.find((product) => product.id === id);
    if (!central) {
      // No central row to diff against: only a plainly simple product
      // (no variants anywhere, not variable) has provably nothing to lose.
      if (scopedVariantIds.size > 0 || scoped.productType === 'variable') return null;
      snapshot[id] = { hiddenVariantIds: [], defaultVariantId: scoped.storeDefaultVariantId ?? null };
      continue;
    }
    const centralVariants = central.variants ?? [];
    // Scoped shows variants the central list does not know: the diff
    // would under-report hidden variants, so the snapshot is unreliable.
    if (scopedVariantIds.size > 0 && centralVariants.length === 0) return null;
    snapshot[id] = {
      hiddenVariantIds: centralVariants.map((variant) => variant.id)
        .filter((variantId) => !scopedVariantIds.has(variantId)),
      defaultVariantId: scoped.storeDefaultVariantId ?? null,
    };
  }
  return snapshot;
}

type ShowcaseDraft = { add: string[]; remove: string[]; requireAvailable?: string[] };
const emptyShowcaseDraft: ShowcaseDraft = { add: [], remove: [] };

function readShowcaseDraft(key?: string): ShowcaseDraft {
  if (key) try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (Array.isArray(draft?.add) && Array.isArray(draft?.remove) &&
        [...draft.add, ...draft.remove].every(id => typeof id === 'string')) return {
      add: draft.add, remove: draft.remove,
      requireAvailable: Array.isArray(draft.requireAvailable)
        ? draft.requireAvailable.filter((id: unknown) => typeof id === 'string' && draft.add.includes(id)) : [],
    };
  } catch { /* unavailable or invalid local draft */ }
  return emptyShowcaseDraft;
}

function applyShowcaseDraft(saved: string[], draft: ShowcaseDraft): string[] {
  const removed = new Set(draft.remove);
  return [...new Set([...saved.filter(id => !removed.has(id)), ...draft.add])];
}

function readCatalogBrowsing(key: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Record<string, unknown> | null;
    return {
      topicQuery: typeof saved?.topicQuery === 'string' ? saved.topicQuery : '',
      category: typeof saved?.category === 'string' ? saved.category : undefined,
    };
  } catch {
    return undefined;
  }
}

// Product changes stay in the draft until the seller confirms or cancels.
export const SellerCatalogTab: React.FC<{
  attentionOnly?: boolean;
  onExitAttention?: () => void;
  onShowAttention?: () => void;
  onSubscription?: () => void;
  onOpenPricing?: () => void;
  onAddFlow?: () => void;
  storefrontHref?: string;
}> = ({ attentionOnly, onExitAttention, onShowAttention, onOpenPricing, onAddFlow, storefrontHref, onSubscription }) => {
  const account = useSellerProfile();
  const profile = account.profile;
  const {
    products,
    niches,
    currentStore,
    stores,
    sellerSession,
    patchStore,
    updateStoreActiveProducts,
    updateStoreSelectedNiches,
    platformSettings,
    formatPrice,
    toPersianDigits,
  } = useStore();
  const { success, error, warning } = useToast();
  const { fetchNiches, nichesStatus } = useProducts();
  const directory = useSellerTopics(niches, !attentionOnly);
  const { topics } = directory;
  const topicError = nichesStatus === 'error' || directory.failed;
  const topicLoading = nichesStatus === 'loading' || directory.loading;
  const retryTopics = () => {
    if (nichesStatus === 'error') void fetchNiches();
    if (directory.failed) directory.retry();
  };

  const browsingKey = `sellersho:catalog-browsing:${JSON.stringify([sellerSession?.storeId, currentStore.id])}`;
  const [previousBrowsing] = useState(() => readCatalogBrowsing(browsingKey));
  const [nicheSearch, setNicheSearch] = useState(previousBrowsing?.topicQuery ?? '');
  const [categoryFilterId, setCategoryFilterId] = useState(previousBrowsing?.category);
  const nicheProductsHeading = useRef<HTMLHeadingElement>(null);
  const [quickFind, setQuickFind] = useState('');
  const [extraSearch, setExtraSearch] = useState('');
  const [extraShown, setExtraShown] = useState(10);
  const [showExtraSection, setShowExtraSection] = useState(false);
  const [pricingProduct, setPricingProduct] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [nicheSaving, setNicheSaving] = useState(false);
  const [undoableRemoval, setUndoableRemoval] = useState<{ ids: string[]; variantSettings: Record<string, UndoVariantSettings> | null } | null>(null);
  const [undoSaving, setUndoSaving] = useState(false);
  const [campaignHint] = useState(chosenProductHint);
  const campaignChoice = campaignHint?.id;
  const [choiceCheck, setChoiceCheck] = useState<{ slug: string; product?: SellerProductCandidate; failed?: boolean }>();
  const [choiceAttempt, setChoiceAttempt] = useState(0);
  const [firstSave, setFirstSave] = useState(false);
  const firstSaveNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!firstSave || !firstSaveNotice.current) return;
    firstSaveNotice.current.focus({ preventScroll: true });
    firstSaveNotice.current.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [firstSave]);
  useEffect(() => {
    if (attentionOnly) return;
    try {
      sessionStorage.setItem(browsingKey, JSON.stringify({
        topicQuery: nicheSearch, category: categoryFilterId,
      }));
    } catch { /* Catalogue browsing also works with storage disabled. */ }
  }, [attentionOnly, browsingKey, categoryFilterId, nicheSearch]);
  const nicheSavingRef = useRef(false);
  const productsBusy = saving || undoSaving;

  // Fix80: the context catalogue is the UNSCOPED central list, which by
  // design carries no baseCostB (live parity) — resolvePricing on it
  // yields 0/0/0. The seller's own store view (?storeSlug=) DOES carry
  // baseCostB (= C); fetch it for this tab's rows, falling back to the
  // context list while it loads or on failure.
  const [scopedProducts, setScopedProducts] = useState<Product[] | null>(null);
  // C5: cost presence captured from the raw scoped DTOs before mapping
  // (see buildCatalogCostPresence) — keyed by product id, so a missing
  // cost renders «قیمت پایه در دسترس نیست» instead of 0/0/0.
  const [costPresence, setCostPresence] = useState<Record<string, CatalogCostPresence>>({});
  // M-1/M-2: the scoped walk can fail mid-way, or answer without the
  // inactive carve-out applied. scopedError records which: 'walk'
  // (incomplete walk) or 'inactive' (asked for inactive, server did
  // not apply it — expired token / lost ownership). While it is set
  // the tab keeps the PREVIOUS scoped list (or an empty error state
  // when there is none) and never falls back to the central list.
  const [scopedError, setScopedError] = useState<'walk' | 'inactive' | null>(null);
  const [walkRetry, setWalkRetry] = useState(0);
  const storeSlug = currentStore?.ownerType === 'dropshipper' ? currentStore?.slug : undefined;
  const counts = useSellerCatalogStatus(currentStore.id, storeSlug, walkRetry);
  // Refetch when the pricing modal closes too: visibility/default changes
  // saved there must show in the list immediately (same staleness trap
  // as the variant percents below). The list is only blanked when the
  // store itself changes, never on a plain refetch.
  const prevSlugRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!storeSlug || attentionOnly) return;
    if (pricingProduct) return;
    const slugChanged = prevSlugRef.current !== storeSlug;
    prevSlugRef.current = storeSlug;
    if (slugChanged) { setScopedProducts(null); setScopedError(null); setCostPresence({}); }
    let cancelled = false;
    // PERF-01: the seller manages the WHOLE assortment here, so this
    // admin surface walks all pages (bounded requests, cursor-driven)
    // instead of one unbounded fetch. Public surfaces never do this.
    catalogApi.fetchAllProductPages({ storeSlug, includeInactive: true })
      .then(({ items, complete, includeInactiveApplied }) => {
        if (cancelled) return;
        // C5: a non-array resolve is the same failure state as a
        // rejected or incomplete walk (resolveScopedCatalogOutcome).
        // An empty + complete walk is NOT an error — it is a genuinely
        // empty assortment and proceeds to setScopedProducts([]).
        // M-1/M-2: a failed walk leaves the previous scoped list in
        // place (or the error state below when there is none) — the
        // central catalogue is never shown as the store's assortment.
        const outcome = resolveScopedCatalogOutcome({ items, complete, includeInactiveApplied });
        if (outcome !== 'ok') { setScopedError(outcome); return; }
        setScopedError(null);
        setCostPresence(buildCatalogCostPresence(items));
        setScopedProducts(items.map(mapBackendProduct));
      })
      .catch(() => { if (!cancelled) setScopedError('walk'); });
    return () => { cancelled = true; };
  }, [storeSlug, pricingProduct, walkRetry, attentionOnly]);
  // M-1: while the walk has errored and no scoped list was ever
  // loaded, show an empty error state — never the central list.
  const displayProducts = scopedProducts ?? (scopedError ? [] : products);
  // C5: while the scoped fetch is still pending, the tab is loading —
  // the central list (which carries no baseCostB by design) must not
  // flash as rows of 0/0/0. A previous scoped list stays visible on
  // refetch; only the first load, with nothing yet, shows loading.
  const scopedLoading = !!storeSlug && scopedProducts === null && !scopedError;

  const savedProductIds = currentStore.activeProductIds ?? [];
  const query = quickFind.trim().toLocaleLowerCase();
  const quickMatches = useMemo(() => {
    if (!query) return [];
    const saved = new Set(savedProductIds);
    return displayProducts.filter(item => saved.has(item.id) && item.title.toLocaleLowerCase().includes(query));
  }, [displayProducts, query, savedProductIds]);
  const rawSavedNicheIds = profile?.nicheIds ?? currentStore.selectedNicheIds ?? [];
  // Never discard a persisted choice while one source is unavailable.
  const savedNicheIds = topicLoading || topicError ? rawSavedNicheIds : topics.resolve(rawSavedNicheIds);
  const draftKey = sellerSession?.storeId && currentStore.id ? `sellersho:showcase-draft:${JSON.stringify([sellerSession.storeId, currentStore.id])}` : undefined;
  const [showcaseDraft, setShowcaseDraft] = useState(() => readShowcaseDraft(draftKey));
  const pendingProductIds = applyShowcaseDraft(savedProductIds, showcaseDraft);
  const [pendingNicheIds, setPendingNicheIds] = useState<string[]>(savedNicheIds);
  const usedProducts = profile ? Math.max(0, profile.productCount - savedProductIds.length) + pendingProductIds.length : 0;
  const productsAtLimit = !!profile?.productLimit && usedProducts >= profile.productLimit;
  const nichesAtLimit = !!profile?.nicheLimit && pendingNicheIds.length >= profile.nicheLimit;
  const editProducts = (update: (ids: string[]) => string[], requireAvailableId?: string) => setShowcaseDraft(previous => {
    const next = update(applyShowcaseDraft(savedProductIds, previous));
    const add = addedProductIds(next, savedProductIds);
    const requireAvailable = [...(previous.requireAvailable ?? [])].filter(id => add.includes(id));
    if (requireAvailableId && add.includes(requireAvailableId) && !requireAvailable.includes(requireAvailableId)) {
      requireAvailable.push(requireAvailableId);
    }
    return { add, remove: removedProductIds(savedProductIds, next), requireAvailable };
  });
  const savedNichesKey = JSON.stringify([currentStore.id, savedNicheIds]);
  useEffect(() => {
    setPendingNicheIds(savedNicheIds);
    setCategoryFilterId(undefined);
  }, [savedNichesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const productDiffCount =
    addedProductIds(pendingProductIds, savedProductIds).length +
    removedProductIds(savedProductIds, pendingProductIds).length;
  const hasChanges = productDiffCount > 0;

  useEffect(() => {
    if (!draftKey) return;
    try {
      if (hasChanges) sessionStorage.setItem(draftKey, JSON.stringify(showcaseDraft));
      else sessionStorage.removeItem(draftKey);
    } catch { /* the in-memory draft still works */ }
  }, [draftKey, hasChanges, showcaseDraft]);

  const toggleNiche = async (nicheId: string) => {
    if (nicheSavingRef.current || productsBusy || topicLoading || topicError || !topics.byId.has(nicheId)) return;
    // Effects synchronise the displayed chips after a taxonomy response,
    // but normalise again at the mutation boundary so a fast tap can never
    // submit a stale saved ID.
    const currentSelection = topics.resolve(pendingNicheIds);
    let next: string[];
    if (currentSelection.includes(nicheId)) {
      if (currentSelection.length === 1) return error('برای تغییر آخرین موضوع، اول موضوع جدید را انتخاب کن.');
      next = currentSelection.filter((id) => id !== nicheId);
    } else {
      next = topics.resolve([...currentSelection, nicheId]);
      if (!next.includes(nicheId)) return;
      if (profile?.expired) return error(showPaidSellerPlans ? 'برای انتخاب موضوع جدید، اشتراک را تمدید کن.' : 'اعتبار دسترسی حساب تمام شده است. وضعیت را در بخش ظرفیت حساب ببین.');
      if (profile?.nicheLimit && next.length > profile.nicheLimit) return error(showPaidSellerPlans ? 'ظرفیت موضوع‌های حسابت تکمیل شده. انتخاب قبلی را بردار یا اشتراک را ارتقا بده.' : 'ظرفیت موضوع‌های حسابت تکمیل شده. برای افزودن موضوع جدید، یکی از انتخاب‌های قبلی را بردار.');
    }
    if (!currentStore) return;
    const serverAcked = savedNicheIds;
    setPendingNicheIds(next);
    if (!currentStore.slug || isMockMode()) {
      updateStoreSelectedNiches(next);
      return;
    }
    nicheSavingRef.current = true;
    setNicheSaving(true);
    try {
      const returned = await storeApi.saveStoreSettings(currentStore.slug, { selectedNicheIds: next });
      const selected = returned.selectedNicheIds ?? next;
      setPendingNicheIds(selected);
      const affected = new Set([currentStore.id, ...stores.filter(store => store.ownerType === 'dropshipper').map(store => store.id)]);
      for (const id of affected) patchStore(id, { selectedNicheIds: selected });
      account.refresh();
    } catch (cause) {
      setPendingNicheIds(serverAcked);
      if (cause instanceof ApiError && cause.status === 409) {
        account.refresh();
        error(cause.message);
        return;
      }
      error('ذخیره موضوع انجام نشد؛ دوباره تلاش کن');
    } finally {
      nicheSavingRef.current = false;
      setNicheSaving(false);
    }
  };

  const toggleProductSelect = (id: string, selected = !pendingProductIds.includes(id), requireAvailableId?: string) => {
    if (productsBusy || savingRef.current) return;
    if (!pendingProductIds.includes(id) && !savedProductIds.includes(id)) {
      if (profile?.expired) return error(showPaidSellerPlans ? 'برای افزودن کالا، اشتراک را تمدید کن.' : 'اعتبار دسترسی حساب تمام شده است. وضعیت را در بخش ظرفیت حساب ببین.');
      if (productsAtLimit) return error(showPaidSellerPlans ? 'ظرفیت کالاهای حسابت تکمیل شده. یک کالا را بردار یا اشتراک را ارتقا بده.' : 'ظرفیت کالاهای حسابت تکمیل شده. برای افزودن کالای جدید، یکی از کالاهای فروشگاه را بردار.');
    }
    editProducts(prev => selected ? [...new Set([...prev, id])] : prev.filter(x => x !== id), requireAvailableId);
  };

  // The public catalogue never authorises a store change. Recheck this one
  // product in the seller's own catalogue even when it is beyond page one.
  const alreadyListed = !!campaignChoice && savedProductIds.includes(campaignChoice);
  useEffect(() => {
    if (!campaignChoice || !storeSlug) return;
    const consume = () => {
      if (chosenProduct() === campaignChoice) forgetProduct();
    };
    if (alreadyListed) { consume(); return; }
    let cancelled = false;
    setChoiceCheck(undefined);
    void storeApi.getSellerProductCandidates({ storeSlug, ids: [campaignChoice], inStockOnly: true, includePricing: true })
      .then(({ products }) => {
        if (cancelled) return;
        const product = products.find(p => p.id === campaignChoice && p.isActive && p.inStock === true);
        setChoiceCheck({ slug: storeSlug, product });
        consume();
      }).catch(() => {
        if (!cancelled) setChoiceCheck({ slug: storeSlug, failed: true });
      });
    return () => { cancelled = true; };
  }, [campaignChoice, alreadyListed, storeSlug, choiceAttempt]);

  const checkingChoice = !!campaignChoice && !alreadyListed;
  const checkedChoice = checkingChoice && choiceCheck?.slug === storeSlug ? choiceCheck : undefined;
  const highlighted = checkedChoice?.product;

  const findOwnedStore = async () => {
    const owned = await storeApi.getOwnedStores();
    return owned.find((store) => store.id === currentStore.id);
  };

  const restoreProducts = async () => {
    try {
      const freshStore = await findOwnedStore();
      if (!freshStore) return false;
      patchStore(currentStore.id, { activeProductIds: freshStore.activeProductIds });
      return freshStore.activeProductIds ?? [];
    } catch {
      return false;
    }
  };

  const revalidateAddedProducts = async (ids: string[], requireAvailable: string[]) => {
    if (!ids.length || !storeSlug || isMockMode()) return [];
    try {
      // The eligibility endpoint pages its results even with explicit IDs.
      // Keep every batch within a single page so an omitted ID is truly stale.
      const requests = [];
      for (let offset = 0; offset < ids.length; offset += candidateValidationBatchSize) {
        requests.push(storeApi.getSellerProductCandidates({ storeSlug, ids: ids.slice(offset, offset + candidateValidationBatchSize),
          ...(requireAvailable.length ? { inStockOnly: false } : {}) }));
      }
      const eligible = (await Promise.all(requests)).flatMap(response => response.products);
      return staleAddedIds(ids, eligible.filter(product => !requireAvailable.includes(product.id) || product.inStock === true)
        .map(product => product.id));
    } catch (err) {
      console.warn('Failed to re-validate seller product candidates:', err);
      return null;
    }
  };

  const dropStaleProducts = (stale: string[]) => {
    if (!stale.length) return;
    const staleIds = new Set(stale);
    setShowcaseDraft(draft => ({ ...draft, add: draft.add.filter(id => !staleIds.has(id)),
      requireAvailable: draft.requireAvailable?.filter(id => !staleIds.has(id)) }));
    for (const id of staleIds) {
      const title = displayProducts.find((product) => product.id === id)?.title ?? id;
      error(`«${title}» دیگر قابل افزودن نیست و از تغییرات حذف شد`);
    }
  };

  const handleConfirm = async () => {
    if (productsBusy || savingRef.current || nicheSavingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const savedBefore = [...savedProductIds];
    const pendingBefore = [...pendingProductIds];
    try {
      const added = addedProductIds(pendingBefore, savedBefore);
      const requireAvailable = (showcaseDraft.requireAvailable ?? []).filter(id => added.includes(id));
      const stale = await revalidateAddedProducts(added, requireAvailable);
      if (!stale) {
        error('بررسی دوبارهٔ کالاها انجام نشد. انتخاب‌ها در پیش‌نویس مانده‌اند؛ دوباره تلاش کن.');
        return;
      }
      dropStaleProducts(stale);
      const remaining = pendingBefore.filter((id) => !stale.includes(id));
      const removed = removedProductIds(savedBefore, remaining);
      const additionCount = added.length - stale.length;
      const remainingDiff = additionCount + removed.length;
      if (remainingDiff === 0) return;

      const stocked = requireAvailable.filter(id => remaining.includes(id));
      // Snapshot variant visibility/default BEFORE the PUT wipes them
      // on the backend, so undo can restore them too. Mock mode never
      // wipes anything (local apply only), so its snapshot is known-empty.
      const undoVariantSettings = removed.length === 0 ? null
        : isMockMode() ? {}
        : buildUndoVariantSnapshot(removed, scopedProducts, products);
      const finish = () => {
        account.refresh();
        setShowcaseDraft(emptyShowcaseDraft);
        const firstSelection = stocked.length > 0 && (savedBefore.length === 0 || counts?.published === 0);
        setFirstSave(firstSelection);
        setUndoableRemoval(removed.length > 0 ? { ids: removed, variantSettings: undoVariantSettings } : null);
        setWalkRetry(value => value + 1);
        if (additionCount > 0 && !firstSelection) success('کالاها در فهرست فروشگاه ذخیره شدند.');
      };
      const result = await updateStoreActiveProducts(remaining, stocked.length ? stocked : undefined);
      if (!result.ok && result.status === 409) {
        account.refresh();
        error('ظرفیت کالا یا اعتبار اشتراک تغییر کرده. اشتراک حساب را بررسی کن.');
        return;
      }
      if (shouldRefetchCatalogAfterConfirm(remainingDiff, result)) {
        finish();
      } else {
        const stored = await restoreProducts();
        if (stored && stored.length === remaining.length && remaining.every(id => stored.includes(id))) {
          finish();
          return;
        }
        const newlyStale = (await revalidateAddedProducts(added, requireAvailable) ?? []).filter((id) => remaining.includes(id));
        dropStaleProducts(newlyStale);
        if (!newlyStale.length) error('ذخیره کالاها انجام نشد؛ دوباره تلاش کن');
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleUndo = async () => {
    if (!currentStore || !undoableRemoval || productsBusy || nicheSavingRef.current) return;
    setUndoSaving(true);
    try {
      const freshStore = await findOwnedStore();
      if (!freshStore) throw new Error('Owned store missing');
      const union = unionUndoProductIds(freshStore.activeProductIds || [], undoableRemoval.ids);
      const result = await updateStoreActiveProducts(union);
      account.refresh();
      if (!result.ok) {
        await restoreProducts();
        error('بازگردانی انجام نشد؛ دوباره تلاش کن');
        return;
      }
      // The product is back; now put back the variant visibility and
      // store default the removal wiped (margins were never wiped).
      // Any gap here is reported as a partial restore, not full success.
      const settings = undoableRemoval.variantSettings;
      let settingsRestored = settings !== null;
      if (settings && storeSlug && !isMockMode()) {
        for (const [productId, setting] of Object.entries(settings)) {
          try {
            for (const variantId of setting.hiddenVariantIds) {
              await storeApi.setSellerVariantVisibility(storeSlug, productId, variantId, false);
            }
            if (setting.defaultVariantId) {
              await storeApi.setSellerStoreDefaultVariant(storeSlug, productId, setting.defaultVariantId);
            }
          } catch {
            settingsRestored = false;
          }
        }
      } else if (settings && Object.keys(settings).length > 0 && !isMockMode()) {
        settingsRestored = false;
      }
      setWalkRetry((n) => n + 1);
      setUndoableRemoval(null);
      if (settingsRestored) success('کالاهای حذف‌شده بازگردانده شدند');
      else if (settings === null) warning('کالا برگشت؛ نمایش مدل‌ها و مدل پیش‌فرض برنگشته است. در «تنظیم سود» کالا دوباره بررسیشان کن.');
      else warning('کالا برگشت، اما نمایش مدل‌ها یا مدل پیش‌فرض کامل برنگشت. در «تنظیم سود» کالا بررسیشان کن.');
    } catch {
      error('بازگردانی انجام نشد؛ دوباره تلاش کن');
    } finally {
      setUndoSaving(false);
    }
  };

  const handleCancel = () => {
    setShowcaseDraft(emptyShowcaseDraft);
    setPendingNicheIds(savedNicheIds);
    setSaving(false);
  };

  // Partition once, before applying either search. A product can have an
  // explicit curated niche and also belong to a chosen category subtree.
  const [matched, other] = useMemo(() => {
    const active = new Set(pendingNicheIds);
    const inside: Product[] = [];
    const outside: Product[] = [];
    for (const product of displayProducts) {
      const match = topics.productIds(product).some(id => active.has(id));
      (match ? inside : outside).push(product);
    }
    return [inside, outside];
  }, [displayProducts, pendingNicheIds, topics]);
  const categoryFilter = categoryFilterId && topics.coveringTopic(categoryFilterId, new Set(pendingNicheIds))
    ? topics.byId.get(categoryFilterId) : undefined;
  const nicheProducts = matched.filter(product =>
    (!categoryFilter || topics.productIds(product).includes(categoryFilter.id)) &&
    (!nicheSearch || product.title.includes(nicheSearch)));
  const outsideNicheProducts = other.filter(product => !extraSearch || product.title.includes(extraSearch));
  const browseCoveredTopic = (id: string) => {
    setCategoryFilterId(id);
    setNicheSearch('');
    const heading = nicheProductsHeading.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  };

  const [variantMargins, setVariantMargins] = useState<{
    storeId: string;
    byProduct: Map<string, Map<string, SellerVariantEffectiveMargin>>;
  }>();
  const [marginRefresh, setMarginRefresh] = useState(0);
  const storeId = currentStore.id;
  const effectiveByProduct = variantMargins?.storeId === storeId ? variantMargins.byProduct : undefined;
  useEffect(() => {
    // Re-read both sources when the modal closes, including after clearing a margin.
    if (!storeId || isMockMode()) return;
    const controller = new AbortController();
    const effective = storeApi.getSellerVariantEffectiveMargins(storeId, controller.signal);
    const overrides = storeApi.getSellerVariantOverrides(storeId);
    void effective.catch(() => []).then((rows) => {
      if (controller.signal.aborted) return;
      const byProduct = new Map<string, Map<string, SellerVariantEffectiveMargin>>();
      for (const row of rows) {
        const variants = byProduct.get(row.productId) ?? new Map<string, SellerVariantEffectiveMargin>();
        variants.set(row.variantId, row);
        byProduct.set(row.productId, variants);
      }
      setVariantMargins({ storeId, byProduct });
    });
    void Promise.all([effective, overrides]).then(([rows, saved]) => {
      if (controller.signal.aborted) return;
      const ovMap = new Map(saved.filter(row => row.mode === 'percent').map(row => [row.variantId, row.value] as const));
      for (const row of rows) {
        if (row.tier !== 'variant' || row.locked || ovMap.get(row.variantId) === row.marginPct) continue;
        console.warn('Seller variant effective margin differs from saved override', {
          storeId, productId: row.productId, variantId: row.variantId,
          effective: row.marginPct, saved: ovMap.get(row.variantId),
        });
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [storeId, marginRefresh, walkRetry]);

  const renderRow = (product: Product) => {
    const isPending = pendingProductIds.includes(product.id);
    const isSaved = savedProductIds.includes(product.id);
    const isNew = isPending && !isSaved;
    const isRemoved = !isPending && isSaved;
    const rowVariants: NonNullable<Product['variants']> = product.variants ?? [];
    const effective = effectiveByProduct?.get(product.id);
    const presence = costPresence[product.id];
    const isVariantProduct = product.productType === 'variable' || rowVariants.length > 0 || presence?.hasVariants
      || !!effective?.size || !!products.find((p) => p.id === product.id)?.variants?.length;
    const pricing = isVariantProduct ? undefined : resolvePricing(product, currentStore, platformSettings);
    let baseCostR = pricing?.baseCost ?? 0;
    let displayFinal = pricing?.finalPrice ?? 0;
    let displayProfit = pricing?.sellerMargin ?? 0;
    const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });
    let displayPctText = pricing ? `${fa(pricing.marginPercent)}٪` : '';
    let fromPrefix = '';
    let unverified = false;
    let costMissing = catalogRowCostMissing(product, presence);

    // Variants never inherit a product override. An unset variant uses the
    // max allowed margin, with the per-product ceiling binding when set.
    if (isVariantProduct) {
      const effProductCost = presence?.product ? product.supplierBaseCost : null;
      const pctR = resolvePlatformPct(product, platformSettings);
      const rowsV = rowVariants.flatMap((v) => {
        const resolved = effective?.get(v.id);
        const costV = catalogVariantCost(v, effProductCost, presence?.variants[v.id] ?? false);
        const baseV = resolved?.referenceCost ?? (costV == null ? null : markedUpPrice(costV, pctR));
        if (baseV == null) return [];
        const pct = resolved?.marginPct ?? platformSettings.maxProfitMargin ?? 35;
        const finV = resolved?.finalPrice ?? markedUpPrice(baseV, pct);
        return [{
          pct, finV, profitV: finV - baseV, baseV,
          purchasable: product.isActive !== false && v.isActive !== false && (v.stock ?? 0) > 0,
          unverified: !resolved,
        }];
      });
      costMissing = rowsV.length === 0;
      const chosenRow = pickCatalogVariantRow(rowsV);
      if (chosenRow) {
        // Base, sale, profit and pct are this one variant's own numbers;
        // «از» only marks that other variants sell for more.
        baseCostR = chosenRow.baseV;
        displayFinal = chosenRow.finV;
        displayProfit = chosenRow.profitV;
        unverified = chosenRow.unverified;
        if (rowsV.some((r) => r.finV > displayFinal)) fromPrefix = 'از ';
        displayPctText = `${fa(chosenRow.pct)}٪`;
      }
    }

    return (
      <div
        key={product.id}
        onClick={() => toggleProductSelect(product.id)}
        className={`flex cursor-pointer flex-wrap items-center gap-3 rounded-2xl border p-3 transition-colors sm:p-4 ${isPending ? 'border-brand-border' : 'border-slate-200'} ${isRemoved ? 'bg-amber-50/50' : 'bg-white hover:border-brand-border'}`}
      >
        <div className="flex min-w-0 grow basis-full items-start gap-3 sm:basis-64">
          <img
            src={product.image}
            alt=""
            loading="lazy"
            className="product-media-surface size-12 shrink-0 rounded-xl border border-slate-100 object-contain p-1 sm:size-14"
          />
          <div className="min-w-0">
            <h4 className="mb-1 break-words text-sm font-extrabold leading-6 text-slate-900">
              {product.title}
            </h4>
            {product.isActive === false && (
              <p className="mb-1 text-xs leading-5 text-amber-800">{inactiveBadge}</p>
            )}
            {costMissing ? (
              <div className="text-xs leading-5 text-slate-600">
                <span>قیمت پایه در دسترس نیست</span>
              </div>
            ) : (
              <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs leading-5 text-slate-600">
                <div className="flex gap-1"><dt>خرید</dt><dd className="font-bold text-slate-800">{formatPrice(baseCostR)} تومان</dd></div>
                <div className="flex gap-1"><dt>فروش</dt><dd className="font-bold text-slate-800">{fromPrefix}{formatPrice(displayFinal)} تومان</dd></div>
                <div className="flex gap-1 text-emerald-800"><dt>سود تو</dt><dd className="font-bold">{formatPrice(displayProfit)} تومان ({displayPctText})</dd></div>
              </dl>
            )}
            {!costMissing && isVariantProduct && <p className="mt-0.5 text-xs leading-5 text-slate-600">پیش از تخفیف{unverified ? ' · تأیید نشده' : ''}</p>}
            {(() => {
              // P2(a)/P2(c) summary only (no controls here): the scoped
              // list omits hidden variants, the central list carries all
              // of them, so the difference IS the hidden count.
              if (isMockMode() || !scopedProducts) return null;
              const central = products.find((p) => p.id === product.id);
              const centralVariants: any[] = (central as any)?.variants ?? [];
              if (centralVariants.length === 0) return null;
              const scopedVariants: any[] = (product as any).variants ?? [];
              const hiddenCount = Math.max(0, centralVariants.length - scopedVariants.length);
              const defaultVariant = centralVariants.find((v) => v.isDefault);
              const storeDefaultId = (product as any).storeDefaultVariantId ?? null;
              const storeDefault = storeDefaultId ? centralVariants.find((v) => v.id === storeDefaultId) : null;
              const defaultDiffers = !!storeDefault && !!defaultVariant && storeDefaultId !== defaultVariant.id;
              if (hiddenCount <= 0 && !defaultDiffers) return null;
              return (
                <p className="pt-1 text-xs leading-5 text-slate-600">
                  {hiddenCount > 0 ? `${toPersianDigits(hiddenCount)} مدل از ${toPersianDigits(centralVariants.length)} مدل در فروشگاهت خاموش است` : ''}
                  {hiddenCount > 0 && defaultDiffers ? ' · ' : ''}
                  {defaultDiffers ? `پیش‌فرض فروشگاه: ${storeDefault.variantName || storeDefault.name}` : ''}
                </p>
              );
            })()}
            {(isNew || isRemoved) && (
              <span className="mt-1 inline-block rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800">
                {isNew ? 'در انتظار افزودن' : 'در انتظار حذف'}
              </span>
            )}
          </div>
        </div>

        <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 sm:w-auto sm:justify-start sm:border-0 sm:pt-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPricingProduct(product);
            }}
            className={secondaryAction}
            title="تنظیم سود این کالا"
            aria-label={`تنظیم سود ${product.title}`}
            aria-haspopup="dialog"
          >
            <SlidersHorizontal className="size-4" strokeWidth={1.5} aria-hidden="true" />
            <span>تنظیم سود</span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={isPending}
            aria-label={`انتخاب ${product.title} برای فروشگاه`}
            onClick={(e) => {
              // Without stopPropagation the click bubbles to the row's own
              // onClick and toggles twice — the switch looked dead.
              e.stopPropagation();
              toggleProductSelect(product.id);
            }}
            className="flex min-h-11 items-center gap-2 rounded-xl px-2 text-xs font-bold transition-colors hover:bg-brand-bg focus-visible:ring-2 focus-visible:ring-brand"
          >
            <span className={isPending ? 'text-brand-deep' : 'text-slate-600'}>
              {isPending ? 'در فهرست' : 'خارج از فهرست'}
            </span>
            <span
              dir="ltr"
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition-colors ${
                isPending ? 'bg-brand-deep' : 'bg-slate-400'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow motion-safe:transition-transform ${
                  isPending ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </span>
          </button>
        </div>
      </div>
    );
  };

  const refreshVariantRows = () => setWalkRetry(value => value + 1);
  const storeForWork = storeSlug ? { id: storeId, slug: storeSlug, name: currentStore.name } : undefined;
  if (storeForWork && attentionOnly) {
    return <div className="space-y-4">
      <SupplierSectionHeading title="مدل‌های نیازمند رسیدگی" description="وضعیت فروش و نمایش هر مدل را بررسی کن." icon={<Layers />} help="این مدل‌ها مشکل قیمت، موجودی یا نمایش دارند و ممکن است فروخته نشوند. هر مدل سود خودش را دارد؛ سود نامشخص یعنی حداکثر مجاز." />
      <SellerVariantWorkspace key={storeId + '-attention'} store={storeForWork} attentionOnly
        onBack={onExitAttention} onChanged={refreshVariantRows} />
    </div>;
  }

  // The campaign choice (picked on the partner page) used to be
  // highlighted inside the old browse picker. With the three-step flow
  // as the only add path, its status lives on the flow card instead:
  // the seller is told exactly which product to search for there.
  const campaignNotice = campaignChoice ? (
    <div role="status" data-campaign-choice={highlighted?.id}
      className="rounded-xl border border-brand-border bg-brand-bg p-3 text-sm leading-6 text-slate-700">
      {alreadyListed ? 'کالایی که در صفحهٔ همکاری دیدی، در فروشگاهت هست.'
        : !checkedChoice ? 'در حال بررسی کالای انتخابی…'
        : checkedChoice.failed ? <>بررسی کالای انتخابی انجام نشد. <button type="button" className="min-h-11 underline" onClick={() => setChoiceAttempt(n => n + 1)}>تلاش دوباره</button></>
        : highlighted ? <>
            <p className="font-bold text-slate-900">انتخابت در صفحهٔ همکاری: {highlighted.title}</p>
            {campaignHint?.samplePercent !== undefined && (
              <p>درصد نمونهٔ ماشین‌حساب {new Intl.NumberFormat('fa-IR').format(campaignHint.samplePercent)}٪ بود. سود واقعی این فروشگاه را روی کارت همین کالا در قدم انتخاب کالا بررسی کن.</p>
            )}
            <p>با «افزودن محصول» وارد شو و همین کالا را جست‌وجو و روشن کن.</p>
          </>
        : 'کالایی که انتخاب کرده بودی فعلاً برای این فروشگاه قابل عرضه نیست. می‌تونی کالای دیگری انتخاب کنی.'}
    </div>
  ) : null;

  return (
    <div className={`space-y-4 ${hasChanges ? 'pb-44 [&_button]:scroll-mb-56 [&_input]:scroll-mb-56 lg:pb-36 lg:[&_button]:scroll-mb-36 lg:[&_input]:scroll-mb-36' : 'pb-6'}`}>
      <SupplierSectionHeading title="انتخاب کالا برای فروشگاهت" description={savedProductIds.length
        ? 'کالاهای فروشگاه، سود و نحوه نمایش مدل‌ها را مدیریت کن.'
        : 'با «افزودن محصول» اولین کالا را در سه قدم به فروشگاهت اضافه کن.'} icon={<Package />} help="کالاهای آمادهٔ سلرشو را انتخاب می‌کنی؛ خرید و انبار با ماست. افزودن کالای جدید فقط از دکمهٔ «افزودن محصول» است تا موضوع، کالا و سود را در سه قدم تنظیم کنی. تغییرهای مدیریت کالاهای فعلی در این صفحه پیش‌نویس‌اند و با «تأیید و ذخیره» اعمال می‌شوند."
        action={storeSlug && !isMockMode() ? undefined : <span className="rounded-full border border-brand-border bg-brand-soft px-3 py-1 text-xs font-bold text-brand-deep">
          {toPersianDigits(savedProductIds.length)} کالا در فهرست فروشگاه
        </span>} />
      {storeSlug && onAddFlow && (
        <section aria-labelledby="seller-add-flow" className="panel-surface space-y-3 p-3 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 id="seller-add-flow" className="text-sm font-extrabold text-slate-900">افزودن کالای جدید</h3>
              <p className="mt-1 text-sm leading-6 text-slate-600">موضوع، کالا و سودت را در سه قدم تنظیم کن؛ سود روی کارت هر کالا دیده می‌شود.</p>
            </div>
            <button type="button" onClick={onAddFlow}
              className="inline-flex min-h-11 items-center rounded-xl bg-brand px-4 text-sm font-extrabold text-white hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-brand">
              افزودن محصول
            </button>
          </div>
          {!!savedProductIds.length && !scopedError && !scopedLoading && <div>
            <input type="search" aria-label="جست‌وجوی سریع در کالاهای فروشگاه" placeholder="جست‌وجوی کالا برای تنظیم سود"
              className="w-full rounded-xl border border-brand-border px-3 text-base"
              value={quickFind} onChange={event => setQuickFind(event.target.value)} />
            {query && <div className="mt-1 max-h-64 overflow-y-auto text-sm">
              <p role="status">{toPersianDigits(quickMatches.length)} کالا در فهرست ذخیره‌شده</p>
              {quickMatches.map(item => <button key={item.id} type="button" aria-haspopup="dialog"
                className="flex min-h-11 w-full items-center justify-between gap-2 border-b border-brand-border text-start hover:bg-brand-soft"
                onClick={() => setPricingProduct(item)}>
                <span className="break-words">{item.title}</span><span className="shrink-0 font-bold text-brand-deep">تنظیم سود</span>
              </button>)}
            </div>}
          </div>}
          {campaignNotice}
        </section>
      )}
      {storeSlug && !isMockMode() && <SellerCatalogStatus selected={savedProductIds.length} counts={counts}
        onAttention={onShowAttention} onRetry={() => setWalkRetry(value => value + 1)} />}
      {profile && <div className="flex flex-wrap items-center justify-between gap-2 text-sm leading-6 text-slate-700">
        <span>مجموع کالاهای حساب با این انتخاب‌ها‌ <strong>{toPersianDigits(usedProducts)} از {profile.productLimit ? toPersianDigits(profile.productLimit) : 'نامحدود'}</strong></span>
        {(productsAtLimit || nichesAtLimit || profile.expired) && onSubscription &&
          <button type="button" className={secondaryAction} onClick={onSubscription}>{showPaidSellerPlans ? 'بررسی ظرفیت اشتراک' : 'بررسی ظرفیت حساب'}</button>}
      </div>}
      {firstSave && !hasChanges && savedProductIds.length > 0 && <div ref={firstSaveNotice} role="status" tabIndex={-1} className="flex flex-wrap items-center gap-2 rounded-xl border border-brand-border bg-brand-soft p-3 text-sm text-brand-deep">
        <p className="min-w-0 grow font-bold leading-7">کالای موجود ذخیره شد. قیمت و نمایش آن را در فروشگاه بررسی کن.</p>
        <button type="button" className={secondaryAction} onClick={onOpenPricing}>تنظیم سود</button>
        {storefrontHref && (counts?.published ?? 0) > 0 ? <SellerStoreShare href={storefrontHref} />
          : storefrontHref && <a className={secondaryAction} href={storefrontHref} target="_blank" rel="noopener noreferrer"
            aria-label="دیدن فروشگاه در زبانهٔ جدید">دیدن فروشگاه</a>}
      </div>}
      {storeSlug && !onAddFlow && campaignNotice}
      {storeForWork && <SellerVariantWorkspace key={storeId} store={storeForWork} onChanged={refreshVariantRows} />}

      {scopedError && (
        <div role="alert" className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
          <p className="font-extrabold">{scopedError === 'inactive' ? 'فهرست کالاهای فروشگاه کامل بارگذاری نشد.' : 'دریافت قیمت‌های پایه ناموفق بود'}</p>
          <p>{scopedError === 'inactive'
            ? 'دسترسی به کالاهای غیرفعال برقرار نشد. اگر نشستت منقضی شده است، دوباره وارد شو.'
            : scopedProducts
              ? 'فهرست قبلی نمایش داده شده است؛ ممکن است تازه‌ترین تغییرات در آن نباشد.'
              : 'کالاها نمایش داده نمی‌شوند تا فهرست فروشگاه دوباره خوانده شود.'}</p>
          <button type="button" onClick={() => { setScopedError(null); setWalkRetry((n) => n + 1); }} className={secondaryAction}>تلاش مجدد</button>
        </div>
      )}

      {undoableRemoval && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-brand-border bg-brand-bg p-3 text-sm text-brand-deep">
          <span role="status" className="grow">{toPersianDigits(undoableRemoval.ids.length)} کالا از فروشگاه حذف شد</span>
          <button type="button" onClick={handleUndo} disabled={productsBusy || nicheSaving} className={secondaryAction}>
            بازگردانی
          </button>
          <button type="button" aria-label="بستن پیام حذف کالا" onClick={() => setUndoableRemoval(null)} className="grid size-11 place-items-center rounded-xl hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">
            <X aria-hidden="true" size={18} />
          </button>
        </div>
      )}

      <SellerTopicPicker topics={topics} selected={pendingNicheIds} limit={profile?.nicheLimit}
        disabled={nicheSaving || productsBusy} saving={nicheSaving}
        loading={topicLoading} failed={topicError} retry={retryTopics} onToggle={toggleNiche} onBrowseCovered={browseCoveredTopic} />

      {scopedLoading ? (
        <p role="status" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">در حال دریافت قیمت‌های پایه…</p>
      ) : (
        <>
      <section aria-labelledby="seller-niche-products" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2 px-0.5">
          <div>
            <h3 ref={nicheProductsHeading} id="seller-niche-products" tabIndex={-1} className="scroll-mt-24 text-base font-extrabold text-slate-900">کالاهای موضوع‌های تو</h3>
            <p className="mt-1 text-sm leading-6 text-slate-600">بعد از تغییر وضعیت کالاها، «تأیید و ذخیره» را بزن تا تغییر در فروشگاه اعمال شود.</p>
          </div>
          <span className="text-sm font-bold text-slate-600">{toPersianDigits(nicheProducts.length)} کالا</span>
        </div>
        {categoryFilter && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-0.5 text-sm">
          <span role="status">دستهٔ {categoryFilter.title}</span>
          <button type="button" className={secondaryAction} onClick={() => setCategoryFilterId(undefined)}>نمایش همهٔ کالاهای موضوع‌ها</button>
        </div>}
        <label className={searchBox}>
          <Search aria-hidden="true" className="size-4 shrink-0 text-slate-600" strokeWidth={1.75} />
          <input type="search" aria-label="جست‌وجوی کالاهای موضوع‌های انتخاب‌شده" placeholder="جستجوی کالا در موضوع‌هایی که انتخاب کردی…"
            value={nicheSearch} onChange={event => setNicheSearch(event.target.value)} className={searchInput} />
        </label>

        {nicheProducts.length === 0 ? (
          <SupplierEmptyState icon={<Package />} title="کالایی پیدا نشد"
            description={nicheSearch ? 'عبارت دیگری جست‌وجو کن.' : categoryFilter ? 'هنوز کالایی از این دسته در فروشگاه تو قرار ندارد.' : 'موضوع دیگری را انتخاب کن یا با «افزودن محصول» کالای جدید اضافه کن.'}
            action={nicheSearch && <button type="button" onClick={() => setNicheSearch('')} className={secondaryAction}>پاک کردن جستجو</button>} />
        ) : (
          nicheProducts.map(renderRow)
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <button
          type="button"
          onClick={() => setShowExtraSection(value => !value)}
          aria-expanded={showExtraSection}
          aria-controls="seller-extra-catalog"
          className="flex w-full items-center justify-between gap-3 rounded-2xl p-4 text-start transition-colors hover:bg-brand-bg focus-visible:ring-2 focus-visible:ring-brand sm:p-5"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep"><Package aria-hidden="true" size={18} strokeWidth={1.75} /></span>
            <span className="min-w-0">
              <span className="block text-sm font-extrabold leading-6 text-slate-900">
                بقیه کالاها (خارج از موضوع‌های تو)
              </span>
            </span>
          </span>
          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-slate-600 motion-safe:transition-transform ${showExtraSection ? 'rotate-180' : ''}`} strokeWidth={1.75} />
        </button>

        {showExtraSection && (
          <div id="seller-extra-catalog" className="space-y-5 border-t border-slate-100 p-4 sm:p-5">
            <section aria-label="کالاهای خارج از موضوع‌های انتخاب‌شده" className="space-y-3">
              <label className={searchBox}>
                <Search aria-hidden="true" className="size-4 shrink-0 text-slate-600" strokeWidth={1.75} />
                <input type="search" aria-label="جست‌وجوی کالاهای خارج از موضوع‌های انتخاب‌شده" placeholder="جستجو در بقیه کالاها…"
                  value={extraSearch} onChange={event => { setExtraSearch(event.target.value); setExtraShown(10); }} className={searchInput} />
              </label>
              {outsideNicheProducts.length === 0 ? (
                <p role="status" className="rounded-xl bg-slate-50 px-3 py-4 text-center text-sm text-slate-600">کالایی پیدا نشد</p>
              ) : (
                outsideNicheProducts.slice(0, extraShown).map(renderRow)
              )}
              {extraShown < outsideNicheProducts.length && (
                <button type="button" className={secondaryAction} aria-label="نمایش کالاهای بیشتر" onClick={() => setExtraShown(n => n + 10)}>
                  نمایش کالاهای بیشتر ({toPersianDigits(outsideNicheProducts.length - extraShown)} کالای دیگر)
                </button>
              )}
            </section>
          </div>
        )}
      </section>
        </>
      )}

      {/* Fixed confirm bar, only while the draft differs. On mobile it
          sits above the bottom navigation (3rem + its safe-area padding,
          matching SellerMobileNav) instead of underneath it (z-40). */}
      {hasChanges && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(3rem+max(0.25rem,env(safe-area-inset-bottom)))] z-30 px-3 pb-3 lg:bottom-0 lg:pb-[max(.75rem,env(safe-area-inset-bottom))]">
          <div className="pointer-events-auto mx-auto max-w-[504px] space-y-2 rounded-2xl border border-amber-200 bg-white p-3 shadow-lg">
            <div role="status" className="flex flex-wrap items-center gap-x-1.5 text-amber-900">
              <span className="text-sm font-extrabold">
                {productDiffCount > 0 ? `${toPersianDigits(productDiffCount)} تغییر در انتظار ذخیره` : 'تغییر در انتظار ذخیره'}
              </span>
            </div>
            {draftKey && <p className="text-xs leading-5 text-slate-600">پیش‌نویس این فروشگاه در همین برگه می‌ماند.</p>}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirm}
                disabled={productsBusy || nicheSaving}
                className="flex min-h-12 flex-1 items-center justify-center rounded-xl bg-brand px-3 text-sm font-extrabold text-white transition-colors hover:bg-brand-deep focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60"
              >
                {saving ? 'در حال ذخیره…' : 'تأیید و ذخیره'}
              </button>
              <button
                type="button"
                onClick={handleCancel}
                disabled={productsBusy}
                className={secondaryAction + ' min-h-12'}
              >
                انصراف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Section 3: Pricing Modal with B-only and Percent/Amount Switch */}
      <SellerProductPricingModal
        isOpen={!!pricingProduct}
        product={pricingProduct}
        assortment={displayProducts}
        effectiveMargins={pricingProduct ? effectiveByProduct?.get(pricingProduct.id) : undefined}
        hasVariants={!!(pricingProduct && costPresence[pricingProduct.id]?.hasVariants)}
        onClose={() => {
          setPricingProduct(null);
          setMarginRefresh((n) => n + 1);
        }}
      />
    </div>
  );
};
