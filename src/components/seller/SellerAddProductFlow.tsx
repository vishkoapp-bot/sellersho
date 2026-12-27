import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, Package, Search, Share2, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { useSellerProfile } from '../../context/SellerProfileContext';
import { mapBackendProduct, useProducts } from '../../context/ProductContext';
import { isMockMode } from '../../services/apiClient';
import { storeApi, type SellerProductCandidate, type SellerVariantEffectiveMargin } from '../../services/storeApi';
import { shareStoreLink } from '../../services/storeLinkShare';
import { markedUpPrice } from '../../utils/money';
import { catalogApi } from '../../services/catalogApi';
import { automaticSellerMargin, resolvePricing } from '../../utils/pricingEngine';
import { HelpExplainer } from '../common/HelpExplainer';
import { FallbackImage } from '../common/FallbackImage';
import { SellerTopicPicker } from './SellerTopicPicker';
import { SellerProductPricingModal } from './SellerProductPricingModal';
import { SellerStoreShare } from './SellerCatalogStatus';
import { useSellerTopics } from './useSellerTopics';
import type { Product } from '../../types';

/**
 * Three-step add-product flow: store topic -> pick products (margin shown
 * and editable on the card itself) -> done.
 *
 * Toggles and margin edits live in a draft; one final CTA saves everything
 * (margins first, then the product list) because the product-list PUT is a
 * whole-list replace and instant toggle-saving could silently drop items.
 * On error the draft stays intact with a clear message. Removing a product
 * that is already in the store asks for confirmation and can be undone
 * after saving. Variable products keep per-variant margins: the card shows
 * the variant margin range and opens the existing variant pricing editor.
 */
export function SellerAddProductFlow({ onExit, onDone, storefrontHref, onDirtyChange, onCapacity }: {
  onExit: () => void;
  onDone: () => void;
  storefrontHref?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onCapacity?: () => void;
}) {
  const account = useSellerProfile();
  const profile = account.profile;
  const {
    products, niches, currentStore, patchStore, updateStoreActiveProducts,
    updateStoreSelectedNiches, updateStoreProductPriceOverrideWithMode,
    platformSettings, formatPrice, toPersianDigits,
  } = useStore();
  const { success, error } = useToast();
  const { fetchNiches, nichesStatus } = useProducts();
  const directory = useSellerTopics(niches, true);
  const { topics } = directory;
  const topicError = nichesStatus === 'error' || directory.failed;
  const topicLoading = nichesStatus === 'loading' || directory.loading;

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const topicStepDecided = useRef(false);
  const storeSlug = currentStore?.ownerType === 'dropshipper' ? currentStore.slug : undefined;
  const savedIds = useMemo(() => currentStore?.activeProductIds ?? [], [currentStore?.activeProductIds]);
  const [draftIds, setDraftIds] = useState<string[]>(savedIds);
  const [marginDraft, setMarginDraft] = useState<Record<string, number>>({});
  const [editingMargin, setEditingMargin] = useState<string>();
  const [marginText, setMarginText] = useState<string>();
  const [pendingRemoval, setPendingRemoval] = useState<string>();
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [shareMessage, setShareMessage] = useState('');
  const [pricingProduct, setPricingProduct] = useState<Product | null>(null);
  const [pricingHasVariants, setPricingHasVariants] = useState(false);
  const [pricingLoadingId, setPricingLoadingId] = useState<string>();
  const [pricingError, setPricingError] = useState<{ id: string; message: string }>();
  const [undoing, setUndoing] = useState(false);
  const [undoMessage, setUndoMessage] = useState('');
  const [removedSnapshot, setRemovedSnapshot] = useState<{
    variantOverrides: { productId: string; variantId: string; value: number }[];
    productOverrides: Record<string, number>;
    hadVariable: boolean;
    unknown: boolean;
  } | null>(null);

  // --- step 1: topics (account-level, saved on tap like the catalog tab) ---
  const rawSavedNicheIds = profile?.nicheIds ?? currentStore?.selectedNicheIds ?? [];
  const savedNicheIds = topicLoading || topicError ? rawSavedNicheIds : topics.resolve(rawSavedNicheIds);
  const [pendingNicheIds, setPendingNicheIds] = useState<string[]>(savedNicheIds);
  const [nicheSaving, setNicheSaving] = useState(false);
  const nicheSavingRef = useRef(false);
  const savedNichesKey = JSON.stringify([currentStore?.id, savedNicheIds]);
  useEffect(() => {
    setPendingNicheIds(savedNicheIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedNichesKey]);

  useEffect(() => {
    // Topics already chosen on the account: don't make the seller redo
    // step 1 on every visit — land directly on product picking.
    if (topicStepDecided.current || !profile || topicLoading) return;
    topicStepDecided.current = true;
    if (savedNicheIds.length > 0) setStep(2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, topicLoading]);

  const toggleNiche = async (nicheId: string) => {
    if (nicheSavingRef.current || topicLoading || topicError || !topics.byId.has(nicheId) || !storeSlug) return;
    const currentSelection = topics.resolve(pendingNicheIds);
    let next: string[];
    if (currentSelection.includes(nicheId)) {
      next = currentSelection.filter(id => id !== nicheId);
    } else {
      next = topics.resolve([...currentSelection, nicheId]);
      if (!next.includes(nicheId)) return;
      if (profile?.nicheLimit && next.length > profile.nicheLimit) {
        error('ظرفیت موضوع‌های حسابت تکمیل شده. برای افزودن موضوع جدید، یکی از انتخاب‌های قبلی را بردار.');
        return;
      }
    }
    const serverAcked = savedNicheIds;
    setPendingNicheIds(next);
    updateStoreSelectedNiches(next);
    nicheSavingRef.current = true;
    setNicheSaving(true);
    try {
      const returned = await storeApi.saveStoreSettings(storeSlug, { selectedNicheIds: next });
      const selected = returned?.selectedNicheIds;
      if (returned?.id !== currentStore.id || !Array.isArray(selected) || (next.length && !selected.length)) throw new Error('Missing topic confirmation');
      setPendingNicheIds(selected);
      patchStore(currentStore.id, { selectedNicheIds: selected });
      account.refresh();
    } catch {
      setPendingNicheIds(serverAcked);
      updateStoreSelectedNiches(serverAcked);
      error('ذخیرهٔ موضوع انجام نشد؛ دوباره تلاش کن.');
    } finally {
      nicheSavingRef.current = false;
      setNicheSaving(false);
    }
  };

  // --- step 2: candidates + current showcase, one mixed list ---
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<SellerProductCandidate[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const requestRef = useRef(0);

  const loadPage = async (search: string, after?: string) => {
    if (!storeSlug) return;
    const request = ++requestRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const response = await storeApi.getSellerProductCandidates({
        storeSlug, q: search, inStockOnly: true, includePricing: true,
        ...(after ? { cursor: after } : {}),
      });
      if (request !== requestRef.current) return;
      if (!Array.isArray(response.products)) throw new Error('Invalid product candidates response');
      setCandidates(previous => after
        ? [...new Map([...previous, ...response.products].map(product => [product.id, product])).values()]
        : response.products);
      setCursor(response.nextCursor);
      setHasMore(response.hasMore);
    } catch {
      if (request === requestRef.current) setLoadError('دریافت فهرست کالاها ناموفق بود.');
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (step !== 2 || !storeSlug) return;
    setCandidates([]);
    const timer = window.setTimeout(() => { void loadPage(query); }, query ? 300 : 0);
    return () => {
      window.clearTimeout(timer);
      requestRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, storeSlug, query]);

  const [variantMargins, setVariantMargins] = useState<Map<string, SellerVariantEffectiveMargin[]>>();
  const [variantMarginsStatus, setVariantMarginsStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [variantMarginsRetry, setVariantMarginsRetry] = useState(0);
  useEffect(() => {
    if (!currentStore?.id || isMockMode()) { setVariantMarginsStatus('ready'); return; }
    const controller = new AbortController();
    setVariantMarginsStatus('loading');
    storeApi.getSellerVariantEffectiveMargins(currentStore.id, controller.signal)
      .then(rows => {
        if (controller.signal.aborted) return;
        const byProduct = new Map<string, SellerVariantEffectiveMargin[]>();
        for (const row of rows) {
          const list = byProduct.get(row.productId) ?? [];
          list.push(row);
          byProduct.set(row.productId, list);
        }
        setVariantMargins(byProduct);
        setVariantMarginsStatus('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setVariantMarginsStatus('failed'); });
    return () => controller.abort();
  }, [currentStore?.id, pricingProduct, variantMarginsRetry]);

  const minMargin = 0;
  const maxMargin = platformSettings?.maxProfitMargin ?? 35;
  const savedProducts = useMemo(
    () => savedIds.flatMap(id => products.find(product => product.id === id) ?? []),
    [savedIds, products],
  );
  const visibleSaved = savedProducts.filter(product => !query || product.title.includes(query));
  const missingSavedIds = query ? [] : savedIds.filter(id => !products.some(product => product.id === id));
  const addedCount = draftIds.filter(id => !savedIds.includes(id)).length;
  const removedCount = savedIds.filter(id => !draftIds.includes(id)).length;
  // A typed-but-not-blurred margin is part of the draft too: leaving
  // must ask, and saving must include it.
  const outsideRange = marginText !== undefined && marginText.trim() !== "" && (Number(marginText) < minMargin || Number(marginText) > maxMargin);
  const typedMarginValue = marginText !== undefined && marginText.trim() !== ''
    && Number.isFinite(Number(marginText))
    ? Math.min(Math.max(Number(marginText), minMargin), maxMargin) : undefined;
  const typedMarginDirty = editingMargin !== undefined && typedMarginValue !== undefined
    && typedMarginValue !== (marginDraft[editingMargin]
      ?? currentStore?.productPriceOverrides?.[editingMargin]
      ?? candidates.find(candidate => candidate.id === editingMargin)?.pricing?.marginPercentMin
      ?? automaticSellerMargin(maxMargin));
  const marginChangeCount = Object.keys(marginDraft).length + (typedMarginDirty ? 1 : 0);
  const hasChanges = addedCount > 0 || removedCount > 0 || marginChangeCount > 0;
  useEffect(() => {
    onDirtyChange?.(hasChanges && step !== 3);
    return () => onDirtyChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasChanges, step]);
  useEffect(() => {
    if (!hasChanges || step === 3) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasChanges, step]);
  // Account capacity: productLimit 0 means unlimited — but only once
  // the profile has actually loaded. Before that the capacity is
  // unknown, never assumed unlimited.
  const capacityKnown = profile !== undefined;
  const productLimit = profile?.productLimit ?? 0;
  const accountProductCount = (profile?.productCount ?? savedIds.length) - savedIds.length + draftIds.length;
  const overCapacity = productLimit > 0 && accountProductCount > productLimit;

  const toggleDraft = (id: string) => {
    if (!draftIds.includes(id) && productLimit > 0 && accountProductCount >= productLimit) {
      error(`ظرفیت کالای حسابت تکمیل است: ${toPersianDigits(accountProductCount)} از ${toPersianDigits(productLimit)} کالا. برای افزودن کالای بیشتر، یکی را حذف کن یا ظرفیت را بیشتر کن.`);
      return;
    }
    if (draftIds.includes(id)) {
      if (savedIds.includes(id)) {
        setPendingRemoval(id);
        return;
      }
      setDraftIds(draftIds.filter(item => item !== id));
    } else {
      setDraftIds([...draftIds, id]);
    }
  };

  const save = async () => {
    if (outsideRange) { setSaveError("درصد سود را در بازهٔ مجاز وارد کن."); return; }
    if (saving) return;
    setSaving(true);
    setSaveError('');
    setUndoMessage('');
    const savedMarginIds: string[] = [];
    // Include a typed-but-not-blurred margin in this save.
    const effectiveMarginDraft = typedMarginDirty && editingMargin !== undefined && typedMarginValue !== undefined
      ? { ...marginDraft, [editingMargin]: typedMarginValue } : marginDraft;
    if (effectiveMarginDraft !== marginDraft) {
      setMarginDraft(effectiveMarginDraft);
      setMarginText(undefined);
    }
    // Snapshot the margin settings of products leaving the store, so
    // undo can really restore them instead of claiming success while
    // variant margins silently reset to the automatic rate.
    const leavingIds = savedIds.filter(id => !draftIds.includes(id));
    const snapshot: NonNullable<typeof removedSnapshot> = {
      variantOverrides: [],
      productOverrides: Object.fromEntries(leavingIds.flatMap(id => {
        const value = currentStore?.productPriceOverrides?.[id];
        return value !== undefined && value >= 0 ? [[id, value] as const] : [];
      })),
      hadVariable: leavingIds.some(id => {
        const product = products.find(item => item.id === id);
        return product?.productType === 'variable' || (product?.variants?.length ?? 0) > 0
          || (variantMargins?.get(id)?.length ?? 0) > 0;
      }),
      unknown: false,
    };
    if (leavingIds.length > 0 && !isMockMode() && currentStore?.id) {
      try {
        const rows = await storeApi.getSellerVariantOverrides(currentStore.id);
        snapshot.variantOverrides = rows
          .filter(row => leavingIds.includes(row.productId) && row.mode === 'percent')
          .map(row => ({ productId: row.productId, variantId: row.variantId, value: row.value }));
      } catch {
        snapshot.unknown = true;
      }
    }
    try {
      // Margins first: if a margin fails, the product list is untouched.
      // Partial saves are disclosed exactly: what landed, what did not.
      for (const [productId, percent] of Object.entries(effectiveMarginDraft)) {
        const result = await updateStoreProductPriceOverrideWithMode(productId, percent);
        if (!result.ok) {
          setMarginDraft(Object.fromEntries(
            Object.entries(effectiveMarginDraft).filter(([id]) => !savedMarginIds.includes(id))));
          setSaveError(savedMarginIds.length > 0
            ? `سود ${toPersianDigits(savedMarginIds.length)} کالا ذخیره شد، اما سود یکی از کالاها ذخیره نشد و فهرست کالاها هنوز تغییر نکرده است. بقیهٔ تغییرها در پیش‌نویس مانده‌اند؛ دوباره تلاش کن.`
            : 'ذخیرهٔ سود یکی از کالاها انجام نشد و فهرست کالاها تغییر نکرد. انتخاب‌ها و سودها در پیش‌نویس مانده‌اند؛ دوباره تلاش کن.');
          return;
        }
        savedMarginIds.push(productId);
      }
      if (addedCount > 0 || removedCount > 0) {
        const result = await updateStoreActiveProducts(draftIds, addedCount > 0
          ? draftIds.filter(id => !savedIds.includes(id)) : undefined);
        if (!result.ok) {
          setMarginDraft({});
          setSaveError(result.status === 409
            ? capacityKnown && productLimit > 0
              ? `سودها ذخیره شدند، اما فهرست کالاها ذخیره نشد: ظرفیت حساب ${toPersianDigits(accountProductCount)} از ${toPersianDigits(productLimit)} کالاست. انتخاب‌ها در پیش‌نویس مانده‌اند؛ از بخش ظرفیت حساب بررسی کن.`
              : 'سودها ذخیره شدند، اما فهرست کالاها ذخیره نشد: ظرفیت کالای حسابت تکمیل شده است. انتخاب‌ها در پیش‌نویس مانده‌اند؛ از بخش ظرفیت حساب بررسی کن.'
            : 'سودها ذخیره شدند، اما فهرست کالاها ذخیره نشد. انتخاب‌ها در پیش‌نویس مانده‌اند؛ دوباره تلاش کن.');
          return;
        }
      }
      setRemovedIds(leavingIds);
      setRemovedSnapshot(leavingIds.length > 0 ? snapshot : null);
      setMarginDraft({});
      account.refresh();
      success('کالاها و سودشان در فروشگاه ذخیره شدند.');
      setStep(3);
    } finally {
      setSaving(false);
    }
  };

  const undoRemoval = async () => {
    if (undoing) return;
    setUndoing(true);
    try {
      const union = [...new Set([...(currentStore?.activeProductIds ?? []), ...removedIds])];
      const result = await updateStoreActiveProducts(union);
      if (!result.ok) {
        error('بازگردانی انجام نشد؛ دوباره تلاش کن.');
        return;
      }
      // Restore the snapshotted margin settings; a partial restore is
      // reported as partial, never as complete success.
      let restoreFailures = 0;
      if (removedSnapshot && currentStore?.id) {
        for (const row of removedSnapshot.variantOverrides) {
          try {
            await storeApi.setSellerVariantOverride({
              storeId: currentStore.id, productId: row.productId,
              variantId: row.variantId, value: row.value, mode: 'percent',
            });
          } catch { restoreFailures += 1; }
        }
        for (const [productId, value] of Object.entries(removedSnapshot.productOverrides)) {
          const restored = await updateStoreProductPriceOverrideWithMode(productId, value);
          if (!restored.ok) restoreFailures += 1;
        }
      }
      setDraftIds(union);
      setRemovedIds([]);
      setRemovedSnapshot(null);
      account.refresh();
      if (removedSnapshot?.unknown || restoreFailures > 0) {
        const message = 'کالاها بازگردانده شدند، اما بازگردانی تنظیم سود مدل‌هایشان کامل انجام نشد؛ سود مدل‌هایی که برنگشته‌اند اکنون خودکار است. از «تنظیم سود مدل‌ها» دوباره تنظیمشان کن.';
        setUndoMessage(message);
        error(message);
      } else {
        const message = removedSnapshot?.hadVariable
          ? 'کالاهای حذف‌شده و تنظیم سود مدل‌هایشان بازگردانده شدند؛ تنظیم نمایش و مدل پیش‌فرض برنگشته است.'
          : 'کالاهای حذف‌شده و تنظیم سودشان بازگردانده شدند.';
        setUndoMessage(message);
        success(message);
      }
    } finally {
      setUndoing(false);
    }
  };

  const openPricing = async (item: { id: string; title: string }, contextProduct?: Product) => {
    setPricingError(undefined);
    if (contextProduct) {
      setPricingHasVariants(true);
      setPricingProduct(contextProduct);
      return;
    }
    if (isMockMode()) {
      setPricingError({ id: item.id, message: 'اطلاعات مدل‌های این کالا در دسترس نیست؛ تنظیم سود مدل‌ها باز نشد.' });
      return;
    }
    setPricingLoadingId(item.id);
    try {
      const dto = await catalogApi.getProductById(item.id);
      setPricingHasVariants(true);
      setPricingProduct(mapBackendProduct(dto));
    } catch {
      setPricingError({ id: item.id, message: 'دریافت مدل‌های این کالا انجام نشد؛ تنظیم سود مدل‌ها باز نشد.' });
    } finally {
      setPricingLoadingId(undefined);
    }
  };

  const shareStore = async () => {
    if (!storefrontHref) return;
    const url = new URL(storefrontHref, window.location.origin).href;
    const outcome = await shareStoreLink(storeSlug, url);
    setShareMessage(outcome.message);
  };

  const marginOf = (id: string, pricing?: SellerProductCandidate['pricing']) => {
    if (marginDraft[id] !== undefined) return { percent: marginDraft[id], source: 'draft' as const };
    const override = currentStore?.productPriceOverrides?.[id];
    if (override !== undefined && override >= 0) return { percent: override, source: 'saved' as const };
    if (pricing?.marginPercentMin !== undefined) {
      // The API's applied margin percent (unset resolves to the automatic rate
      // and is labelled as such, never a rounded 34.9% without a label).
      return { percent: pricing.marginPercentMin, source: pricing.marginIsAutomatic ? 'automatic' as const : 'effective' as const };
    }
    return { percent: automaticSellerMargin(maxMargin), source: 'automatic' as const };
  };

  const renderCard = (item: {
    id: string; title: string; imageUrl?: string;
    pricing?: SellerProductCandidate['pricing']; saved: boolean; missing?: boolean;
  }) => {
    const selected = draftIds.includes(item.id);
    const contextProduct = products.find(product => product.id === item.id);
    const variantRows = variantMargins?.get(item.id);
    // Authoritative flag from candidate pricing first; a failed
    // variantMargins read must never turn a variable product "simple"
    // and open a product-level margin editor (DRP-33).
    const isVariable = item.pricing?.isVariable === true
      || contextProduct?.productType === 'variable'
      || (contextProduct?.variants?.length ?? 0) > 0 || (variantRows?.length ?? 0) > 1;
    const pricingUnknown = !item.saved && !item.pricing;
    // Current-store simple products: resolve the real applied margin
    // (product/niche/category tier, unset = automatic rate) and base price
    // from the context product, the same engine the catalog tab uses.
    const resolvedSaved = item.saved && !isVariable && contextProduct && currentStore
      && Number.isSafeInteger(contextProduct.supplierBaseCost) && contextProduct.supplierBaseCost >= 0
      ? (() => { try { return resolvePricing(contextProduct, currentStore, platformSettings); } catch { return undefined; } })()
      : undefined;
    const margin = marginDraft[item.id] !== undefined
      ? { percent: marginDraft[item.id], source: 'draft' as const }
      : resolvedSaved
        ? { percent: resolvedSaved.marginPercent, source: resolvedSaved.activeTier === 'default' ? 'automatic' as const : 'saved' as const }
        : marginOf(item.id, item.pricing);
    const editing = editingMargin === item.id;
    const effectivePercent = editing && typedMarginValue !== undefined ? typedMarginValue : margin.percent;
    // Real prices only. A variable card's sale price is the API's
    // suggestedPrice (cheapest buyable variant's real final price) or
    // the cheapest real variant final price — never a price fabricated
    // by mixing one variant's base with another variant's margin.
    let base: number | undefined;
    let finalPrice: number | undefined;
    let profit: number | undefined;
    if (isVariable) {
      finalPrice = item.pricing && item.pricing.suggestedPrice > 0
        ? item.pricing.suggestedPrice
        : variantRows?.length
          ? Math.min(...variantRows.map(row => row.finalPrice).filter(price => price > 0))
          : undefined;
      if (finalPrice !== undefined && !Number.isFinite(finalPrice)) finalPrice = undefined;
    } else if (item.pricing) {
      base = item.pricing.referenceCost > 0 ? item.pricing.referenceCost : undefined;
      finalPrice = margin.source === 'draft' || editing
        ? base !== undefined ? markedUpPrice(base, Math.min(Math.max(effectivePercent, 0), 1000)) : undefined
        : item.pricing.suggestedPrice > 0 ? item.pricing.suggestedPrice
        : base !== undefined ? markedUpPrice(base, Math.min(Math.max(effectivePercent, 0), 1000)) : undefined;
      profit = margin.source === 'draft' || editing
        ? finalPrice !== undefined && base !== undefined ? finalPrice - base : undefined
        : item.pricing.estimatedMargin;
    } else if (resolvedSaved && resolvedSaved.baseCost > 0) {
      base = resolvedSaved.baseCost;
      finalPrice = markedUpPrice(base, Math.min(Math.max(effectivePercent, 0), 1000));
      profit = finalPrice - base;
    } else if (variantRows?.length === 1 && variantRows[0].finalPrice > 0) {
      base = variantRows[0].referenceCost > 0 ? variantRows[0].referenceCost : undefined;
      finalPrice = variantRows[0].finalPrice;
      profit = base !== undefined ? finalPrice - base : undefined;
    }
    const variantProfit = item.pricing?.marginPercentMin !== undefined
      ? {
          pctMin: item.pricing.marginPercentMin,
          pctMax: item.pricing.marginPercentMax ?? item.pricing.marginPercentMin,
          profitMin: item.pricing.profitMin ?? item.pricing.estimatedMargin,
          profitMax: item.pricing.profitMax ?? item.pricing.estimatedMargin,
          automatic: item.pricing.marginIsAutomatic === true,
        }
      : variantRows?.length
        ? {
            pctMin: Math.min(...variantRows.map(row => row.marginPct)),
            pctMax: Math.max(...variantRows.map(row => row.marginPct)),
            profitMin: Math.min(...variantRows.map(row => row.finalPrice - row.referenceCost)),
            profitMax: Math.max(...variantRows.map(row => row.finalPrice - row.referenceCost)),
            automatic: variantRows.every(row => row.tier === 'default'),
          }
        : undefined;
    return (
      <li key={item.id} className="rounded-2xl border border-slate-200 bg-white p-3.5">
        <div className="flex items-start gap-3">
          <FallbackImage srcs={[item.imageUrl]} alt=""
            className="size-14 shrink-0 rounded-xl bg-brand-soft object-cover"
            fallback={<span className="grid size-14 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep"><Package aria-hidden="true" className="size-6" /></span>} />
          <div className="min-w-0 flex-1">
            <p className="text-base font-extrabold leading-7 text-slate-900">{item.title}</p>
            {item.saved && selected && <p className="text-xs font-bold text-brand-deep">الان در فروشگاهت هست</p>}
            {item.saved && !selected && <p className="text-xs font-bold text-amber-800">حذف می‌شود — با دکمهٔ پایین ذخیره می‌شود</p>}
            {!item.saved && selected && <p className="text-xs font-bold text-brand-deep">انتخاب شده — با دکمهٔ پایین ذخیره می‌شود</p>}
            {(base !== undefined || finalPrice !== undefined) && (
              <p className="text-sm leading-6 text-slate-600">
                {base !== undefined && <>قیمت پایه: {formatPrice(base)} تومان</>}
                {base !== undefined && finalPrice !== undefined && ' · '}
                {finalPrice !== undefined && <>قیمت فروش{isVariable ? ' از' : ''}: {formatPrice(finalPrice)} تومان</>}
              </p>
            )}
            {item.missing ? (
              <p className="mt-1 text-sm leading-6 text-slate-600">
                اطلاعات و سود این کالا دریافت نشد؛ فقط می‌توانی آن را در فهرست نگه داری یا حذف کنی.
              </p>
            ) : isVariable ? (
              variantProfit ? (
                <p className="mt-1 text-sm leading-6 text-slate-600">
                  <span className="font-extrabold text-brand-deep">
                    سود مدل‌ها
                    {variantProfit.pctMin === variantProfit.pctMax && variantProfit.profitMin === variantProfit.profitMax
                      ? <>: {toPersianDigits(variantProfit.pctMin)}٪ ({formatPrice(variantProfit.profitMin)} تومان)</>
                      : <>: {toPersianDigits(variantProfit.pctMin)}٪ تا {toPersianDigits(variantProfit.pctMax)}٪
                          {' '}({formatPrice(variantProfit.profitMin)} تا {formatPrice(variantProfit.profitMax)} تومان)</>}
                    {variantProfit.automatic && <span className="font-bold text-slate-600"> (خودکار)</span>}
                  </span>
                </p>
              ) : item.saved && variantMarginsStatus === 'loading' ? (
                <p role="status" className="mt-1 text-sm leading-6 text-slate-600">در حال دریافت سود مدل‌ها…</p>
              ) : item.saved && variantMarginsStatus === 'failed' ? (
                <p className="mt-1 text-sm leading-6 text-slate-600">
                  سود مدل‌ها دریافت نشد.
                  <button type="button" onClick={() => setVariantMarginsRetry(value => value + 1)}
                    className="ms-1 min-h-11 rounded-xl px-2 font-bold text-brand-deep underline focus-visible:outline-2 focus-visible:outline-brand">
                    تلاش دوباره
                  </button>
                </p>
              ) : (
                <p className="mt-1 text-sm leading-6 text-slate-600">
                  قیمت و سود مدل‌ها الان در دسترس نیست؛ سود هر مدل جداگانه از «تنظیم سود مدل‌ها» تنظیم می‌شود.
                </p>
              )
            ) : pricingUnknown ? (
              <p className="mt-1 text-sm leading-6 text-slate-600">
                قیمت و سود این کالا الان دریافت نشد؛ بعد از انتخاب، سودش را از بخش «انتخاب کالا» تنظیم کن.
              </p>
            ) : (
              <button type="button" aria-expanded={editing}
                onClick={() => { setMarginText(undefined); setEditingMargin(editing ? undefined : item.id); }}
                className="mt-1 inline-flex min-h-11 flex-wrap items-center gap-x-2 rounded-xl px-2 text-start focus-visible:outline-2 focus-visible:outline-brand">
                <span className="text-sm font-extrabold text-brand-deep">
                  سود تو {toPersianDigits(effectivePercent)}٪
                  {margin.source === 'automatic' && <span className="font-bold text-slate-600"> (خودکار)</span>}
                </span>
                {profit !== undefined
                  ? <span className="text-sm text-slate-600">{formatPrice(profit)} تومان</span>
                  : <span className="text-sm text-slate-600">مبلغ سود تومان دریافت نشد</span>}
                <span className="text-xs font-bold text-brand-deep underline">تغییر سود</span>
              </button>
            )}
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 border-t border-slate-100 pt-2">
          <span className="text-sm font-bold text-slate-700">{
            item.saved
              ? selected ? 'در فروشگاهت می‌ماند' : 'از فروشگاهت حذف می‌شود'
              : selected ? 'انتخاب شده — هنوز ذخیره نشده' : 'به فروشگاهت اضافه شود؟'
          }</span>
          <button type="button" role="switch" aria-checked={selected}
            aria-label={`انتخاب ${item.title} برای فروشگاه`}
            onClick={() => toggleDraft(item.id)}
            className="flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-2 text-xs font-bold hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand">
            <span className={selected ? 'text-brand-deep' : 'text-slate-600'}>{selected ? 'در فهرست' : 'خارج از فهرست'}</span>
            <span dir="ltr" className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition-colors ${selected ? 'bg-brand-deep' : 'bg-slate-400'}`}>
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow motion-safe:transition-transform ${selected ? 'translate-x-5' : 'translate-x-0'}`} />
            </span>
          </button>
        </div>
        {isVariable && (
          <div className="mt-2">
            <button type="button" disabled={pricingLoadingId === item.id}
              onClick={() => void openPricing(item, contextProduct)}
              className="inline-flex min-h-11 items-center rounded-xl border border-brand-border px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60">
              {pricingLoadingId === item.id ? 'در حال دریافت مدل‌ها…' : 'تنظیم سود مدل‌ها'}
            </button>
            {pricingError?.id === item.id && (
              <p role="alert" className="mt-1 text-xs font-bold leading-5 text-rose-800">
                {pricingError.message} دوباره روی دکمه بزن تا تلاش دوباره شود.
              </p>
            )}
            <p className="mt-1 text-xs leading-5 text-slate-600">سود مدل‌ها داخل آن پنجره همان لحظه ذخیره می‌شود؛ جدا از پیش‌نویس این صفحه است.</p>
          </div>
        )}
        {editing && !isVariable && (
          <div className="mt-3 rounded-xl bg-brand-bg p-3">
            <label className="flex items-center justify-between gap-3 text-sm font-bold text-slate-900">
              سود تو (درصد)
              <span className="inline-flex items-center gap-1">
                <input type="number" inputMode="decimal" min={minMargin} max={maxMargin} step={1}
                  aria-invalid={outsideRange} value={marginText ?? margin.percent} aria-label={`درصد سود ${item.title}`}
                  onChange={event => setMarginText(event.target.value)}
                  onBlur={() => {
                    const value = Number(marginText);
                    if (outsideRange) return;
                    setMarginText(undefined);
                    if (marginText === undefined || marginText.trim() === '' || !Number.isFinite(value)) return;
                    setMarginDraft({ ...marginDraft, [item.id]: Math.min(Math.max(value, minMargin), maxMargin) });
                  }}
                  className="min-h-11 w-20 rounded-xl border border-slate-300 bg-white px-2 text-center text-base tabular-nums focus-visible:outline-2 focus-visible:outline-brand" />
                ٪
              </span>
            </label>
            {outsideRange && <p role="alert" className="text-sm text-rose-800">درصد خارج از بازه است. مقدار را اصلاح کن.</p>}
            <input type="range" min={minMargin} max={maxMargin} step={1} value={effectivePercent}
              aria-label={`تنظیم درصد سود ${item.title}`}
              onChange={event => { setMarginText(undefined); setMarginDraft({ ...marginDraft, [item.id]: Number(event.target.value) }); }}
              className="mt-2 w-full accent-brand-deep" />
            <p className="mt-1 text-xs leading-6 text-slate-600">
              بین {toPersianDigits(minMargin)}٪ تا {toPersianDigits(maxMargin)}٪.
              {finalPrice !== undefined && profit !== undefined
                && <> با این سود، قیمت فروش {formatPrice(finalPrice)} تومان و سود تو {formatPrice(profit)} تومان می‌شود.</>}
              {' '}تغییر با دکمهٔ پایین صفحه ذخیره می‌شود؛ ذخیرهٔ جداگانه لازم نیست.
              {!selected && ' این کالا هنوز انتخاب نشده؛ تغییر سود به‌تنهایی آن را به فروشگاهت اضافه نمی‌کند.'}
            </p>
          </div>
        )}
        {pendingRemoval === item.id && (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            <p className="min-w-0 flex-1 font-bold leading-7">«{item.title}» از فروشگاهت حذف شود؟ تنظیم سود مدل‌هایش هم حذف می‌شود.</p>
            <button type="button" className="min-h-11 rounded-xl border border-amber-200 bg-white px-3 font-bold focus-visible:outline-2 focus-visible:outline-brand"
              onClick={() => { setDraftIds(draftIds.filter(id => id !== item.id)); setPendingRemoval(undefined); }}>
              بله، حذف شود
            </button>
            <button type="button" className="min-h-11 rounded-xl px-3 font-bold focus-visible:outline-2 focus-visible:outline-brand"
              onClick={() => setPendingRemoval(undefined)}>
              انصراف
            </button>
          </div>
        )}
      </li>
    );
  };

  const stepLabels = ['موضوع فروشگاه', 'انتخاب کالا', 'تمام'] as const;

  return (
    <div className={`mx-auto w-full max-w-3xl space-y-4 ${step === 2 ? 'pb-32 lg:pb-24' : ''}`}>
      <section aria-labelledby="seller-add-flow-title">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="seller-add-flow-title" className="flex items-center gap-1 text-xl font-black leading-9 text-slate-900">
              افزودن محصول
              <HelpExplainer title="افزودن محصول" text="سه قدم دارد: موضوع فروشگاه، انتخاب کالا و تمام. سود هر کالا روی کارت خودش دیده و همان‌جا عوض می‌شود. انتخاب‌ها و سودها پیش‌نویس‌اند و همه با یک دکمه در پایان قدم دوم ذخیره می‌شوند؛ اگر ذخیره نشد، پیش‌نویس سالم می‌ماند." />
            </h2>
            <p className="mt-1 text-sm leading-7 text-slate-600">
              قدم {toPersianDigits(step)} از {toPersianDigits(3)} — {stepLabels[step - 1]}
              {step === 2 && ' و سود تو'}
            </p>
          </div>
          <button type="button" onClick={onExit} aria-label="بستن افزودن محصول"
            className="grid size-11 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand">
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <ol className="mt-3 flex items-center gap-2" aria-label="قدم‌های افزودن محصول">
          {stepLabels.map((label, index) => (
            <li key={label} className="flex min-w-0 flex-1 items-center gap-2">
              <span className={`flex items-center gap-1 text-xs font-extrabold ${step === index + 1 ? 'text-brand-deep' : step > index + 1 ? 'text-brand-deep' : 'text-slate-500'}`}>
                {step > index + 1 && <Check aria-hidden="true" className="size-3.5" />}
                {label}
              </span>
              {index < stepLabels.length - 1 && (
                <span aria-hidden="true" className={`h-1.5 min-w-4 flex-1 rounded-full ${step > index + 1 ? 'bg-brand-border' : 'bg-brand-soft'}`} />
              )}
            </li>
          ))}
        </ol>
      </section>

      {step === 1 && <>
        <p className="rounded-2xl border border-brand-border bg-brand-bg p-4 text-sm leading-7 text-slate-700">
          موضوع‌هایی را انتخاب کن که فروشگاهت دربارهٔ آن‌هاست؛ در قدم بعدی، از میان کالاهایی که در هر صفحه دریافت می‌شود،
          کالاهای موضوع‌های انتخاب‌شده بالاتر نشان داده می‌شوند. این انتخاب برای همهٔ فروشگاه‌هایت است و همان لحظه ذخیره می‌شود.
        </p>
        <SellerTopicPicker topics={topics} selected={pendingNicheIds} limit={profile?.nicheLimit}
          disabled={nicheSaving} saving={nicheSaving} loading={topicLoading} failed={topicError}
          retry={() => { if (nichesStatus === 'error') void fetchNiches(); if (directory.failed) directory.retry(); }}
          onToggle={id => void toggleNiche(id)}
          onBrowseCovered={() => setStep(2)} />
        <button type="button" onClick={() => setStep(2)}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-base font-extrabold text-white hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          قدم بعدی: انتخاب کالا
          <ChevronLeft aria-hidden="true" className="size-5" />
        </button>
        {pendingNicheIds.length === 0 && (
          <button type="button" onClick={() => setStep(2)}
            className="min-h-11 w-full rounded-xl px-4 text-sm font-bold text-brand-deep underline focus-visible:outline-2 focus-visible:outline-brand">
            بدون انتخاب موضوع ادامه می‌دهم
          </button>
        )}
      </>}

      {step === 2 && <>
        <label className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:ring-2 focus-within:ring-brand">
          <Search aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
          <input type="search" value={query} onChange={event => setQuery(event.target.value)}
            placeholder="جست‌وجو در کالاهای آمادهٔ فروش…" aria-label="جست‌وجو در کالاهای آمادهٔ فروش"
            className="min-h-11 min-w-0 flex-1 bg-transparent text-base text-slate-900 outline-none placeholder:text-slate-500" />
        </label>
        <p className="text-sm leading-7 text-slate-600">
          دکمهٔ هر کالا را روشن کن تا به فروشگاهت اضافه شود. درصد سود را همان‌جا با زدن روی «سود تو» عوض می‌کنی؛
          همهٔ انتخاب‌ها و سودها با یک دکمه ذخیره می‌شوند.
        </p>
        {!capacityKnown && !isMockMode() ? (
          <p role={account.error ? 'alert' : 'status'}
            className="rounded-2xl border border-brand-border bg-brand-bg p-3 text-sm font-bold leading-7 text-slate-700">
            {account.error
              ? 'ظرفیت کالای حساب دریافت نشد؛ وضعیت آن نامشخص است و هنگام ذخیره بررسی می‌شود.'
              : 'در حال دریافت ظرفیت کالای حساب…'}
            {account.error && (
              <button type="button" onClick={() => account.refresh()}
                className="ms-2 min-h-11 rounded-xl px-2 font-extrabold text-brand-deep underline focus-visible:outline-2 focus-visible:outline-brand">
                تلاش دوباره
              </button>
            )}
          </p>
        ) : capacityKnown && (
          <p className={`rounded-2xl border p-3 text-sm font-bold leading-7 ${overCapacity
            ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-brand-border bg-brand-bg text-slate-700'}`}
            role={overCapacity ? 'alert' : undefined}>
            {productLimit > 0
              ? <>ظرفیت کالای حساب: {toPersianDigits(accountProductCount)} از {toPersianDigits(productLimit)} کالا</>
              : 'ظرفیت کالای حساب: نامحدود'}
            {overCapacity && <> — از سقف گذشته‌ای؛ {toPersianDigits(accountProductCount - productLimit)} کالا را بردار یا ظرفیت را بیشتر کن.</>}
            {onCapacity && productLimit > 0 && (
              <button type="button" onClick={onCapacity}
                className="ms-2 min-h-11 rounded-xl px-2 font-extrabold text-brand-deep underline focus-visible:outline-2 focus-visible:outline-brand">
                دیدن ظرفیت حساب
              </button>
            )}
          </p>
        )}
        {loadError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p className="min-w-0 flex-1 font-bold">{loadError}</p>
            <button type="button" onClick={() => void loadPage(query)}
              className="min-h-11 rounded-xl border border-rose-200 bg-white px-3 font-bold focus-visible:outline-2 focus-visible:outline-brand">
              تلاش دوباره
            </button>
          </div>
        )}
        {(visibleSaved.length > 0 || missingSavedIds.length > 0) && (
          <section aria-label="کالاهای فعلی فروشگاه">
            <h3 className="mb-2 text-base font-extrabold text-slate-900">کالاهای فعلی فروشگاهت</h3>
            <ul className="space-y-3">
              {visibleSaved.map(product => renderCard({
                id: product.id, title: product.title, imageUrl: product.image, saved: true,
              }))}
              {missingSavedIds.map(id => renderCard({
                id, title: 'کالای فروشگاهت', saved: true, missing: true,
              }))}
            </ul>
          </section>
        )}
        <section aria-label="کالاهای آمادهٔ فروش">
          <h3 className="mb-2 text-base font-extrabold text-slate-900">کالاهای آمادهٔ فروش</h3>
          {pendingNicheIds.length > 0 && candidates.length > 0 && (
            <p className="mb-2 text-sm leading-6 text-slate-600">
              از میان کالاهای همین صفحهٔ دریافتی، کالاهای موضوع‌های انتخاب‌شده‌ات بالاتر نشان داده می‌شوند؛
              با «دیدن کالاهای بیشتر» صفحهٔ بعدی دریافت و همان‌جا مرتب می‌شود.
            </p>
          )}
          {loading && candidates.length === 0
            ? <p role="status" className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">در حال دریافت کالاها…</p>
            : candidates.length === 0 && !loadError
              ? <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-7 text-slate-600">
                  {query ? 'کالایی با این جست‌وجو پیدا نشد.' : 'فعلاً کالای آمادهٔ فروشی برای افزودن نیست.'}
                </p>
              : <ul className="space-y-3">
                  {[...candidates].sort((a, b) => {
                    const rank = (candidate: SellerProductCandidate) => {
                      const product = products.find(item => item.id === candidate.id);
                      return product && topics.productIds(product).some(id => pendingNicheIds.includes(id)) ? 0 : 1;
                    };
                    return rank(a) - rank(b);
                  }).map(candidate => renderCard({
                    id: candidate.id, title: candidate.title, imageUrl: candidate.imageUrl,
                    pricing: candidate.pricing, saved: false,
                  }))}
                </ul>}
          {hasMore && cursor && (
            <button type="button" disabled={loading} onClick={() => void loadPage(query, cursor)}
              className="mt-3 min-h-11 w-full rounded-xl border border-brand-border bg-white px-4 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60">
              {loading ? 'در حال دریافت…' : 'دیدن کالاهای بیشتر'}
            </button>
          )}
        </section>
        {saveError && (
          <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold leading-7 text-rose-800">{saveError}</p>
        )}
        <div className="sticky bottom-24 z-10 rounded-2xl bg-white/95 p-1 shadow-xl lg:bottom-4">
          <button type="button" disabled={!hasChanges || saving} onClick={() => void save()}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3.5 text-base font-extrabold text-white shadow-xl hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60">
            {saving ? 'در حال ذخیره…'
              : addedCount > 0 && removedCount > 0 ? `ذخیرهٔ تغییرها (${toPersianDigits(addedCount)} افزودن، ${toPersianDigits(removedCount)} حذف)`
              : addedCount > 0 ? `افزودن ${toPersianDigits(addedCount)} کالا به فروشگاهم`
              : removedCount > 0 ? `حذف ${toPersianDigits(removedCount)} کالا از فروشگاهم`
              : marginChangeCount > 0 ? 'ذخیرهٔ سودها'
              : 'تغییری نداده‌ای'}
          </button>
          {hasChanges && !saving && (
            <p className="mt-1 text-center text-xs font-bold text-slate-600">
              {addedCount > 0 && <>{toPersianDigits(addedCount)} کالا افزوده می‌شود </>}
              {removedCount > 0 && <>{toPersianDigits(removedCount)} کالا حذف می‌شود </>}
              {marginChangeCount > 0 && <>سود {toPersianDigits(marginChangeCount)} کالا عوض می‌شود</>}
            </p>
          )}
        </div>
        <button type="button" onClick={() => setStep(1)}
          className="min-h-11 w-full rounded-xl px-4 text-sm font-bold text-brand-deep underline focus-visible:outline-2 focus-visible:outline-brand">
          برگشت به موضوع فروشگاه
        </button>
      </>}

      {step === 3 && <>
        <section className="rounded-2xl border border-slate-200 bg-white p-5 text-center" aria-label="تمام شد">
          <span className="mx-auto grid size-14 place-items-center rounded-full border border-brand-border bg-brand-soft text-brand-deep">
            <Check aria-hidden="true" className="size-7" />
          </span>
          <h3 className="mt-3 text-lg font-black text-slate-900">تمام شد؛ تغییرها ذخیره شدند</h3>
          <p className="mt-1 text-sm leading-7 text-slate-600">
            {(currentStore?.activeProductIds?.length ?? draftIds.length) === 0
              ? 'الان کالایی در فهرست فروشگاهت نیست. برای شروع فروش، اول یک کالا اضافه کن.'
              : <>الان {toPersianDigits(currentStore?.activeProductIds?.length ?? draftIds.length)} کالا در فهرست فروشگاهت است.
                  لینک را به اشتراک بگذار تا مشتری بیاید.</>}
          </p>
          {removedIds.length > 0 && (
            <button type="button" disabled={undoing} onClick={() => void undoRemoval()}
              className="mt-3 min-h-11 rounded-xl border border-brand-border px-4 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60">
              {undoing ? 'در حال بازگردانی…' : `بازگرداندن ${toPersianDigits(removedIds.length)} کالای حذف‌شده`}
            </button>
          )}
          {undoMessage && (
            <p aria-live="polite" className="mt-3 text-sm font-bold leading-7 text-brand-deep">{undoMessage}</p>
          )}
        </section>
        {storefrontHref && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="لینک فروشگاه">
            <SellerStoreShare href={storefrontHref} />
          </section>
        )}
        {(currentStore?.activeProductIds?.length ?? draftIds.length) > 0 && (
          <button type="button" onClick={() => void shareStore()}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-base font-extrabold text-white hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
            <Share2 aria-hidden="true" className="size-5" />
            اشتراک‌گذاری لینک فروشگاه
          </button>
        )}
        <p aria-live="polite" className="text-sm font-bold text-brand-deep empty:hidden">{shareMessage}</p>
        <button type="button" onClick={onDone}
          className="flex min-h-11 w-full items-center justify-center rounded-xl border border-brand-border bg-white px-4 py-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand">
          برگشت به خانه
        </button>
        <button type="button" onClick={() => setStep(2)}
          className="min-h-11 w-full rounded-xl px-4 text-sm font-bold text-brand-deep underline focus-visible:outline-2 focus-visible:outline-brand">
          افزودن کالای بیشتر
        </button>
      </>}

      <SellerProductPricingModal isOpen={!!pricingProduct} product={pricingProduct}
        onClose={() => setPricingProduct(null)}
        effectiveMargins={pricingProduct
          ? new Map((variantMargins?.get(pricingProduct.id) ?? []).map(row => [row.variantId, row]))
          : undefined}
        hasVariants={pricingHasVariants || !!pricingProduct?.variants?.length} />
    </div>
  );
}
