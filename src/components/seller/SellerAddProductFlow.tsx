import { useSellerProductDetails } from './SellerProductDetails';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Package, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { useSellerProfile } from '../../context/SellerProfileContext';
import { mapBackendProduct, useProducts } from '../../context/ProductContext';
import { isMockMode } from '../../services/apiClient';
import { availableFirst, chosenQuote, comingSoon, unavailable } from './candidateAvailability';
import { storeApi, type SellerProductCandidate, type SellerVariantEffectiveMargin } from '../../services/storeApi';
import { fa, faText, inputDecimal, inputDigits, PanelAction, PanelIssue, PanelLoading } from '../common/MerchantUI';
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
 * Select products and edit margin in place. Topic selection is optional.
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
    platformSettings, toPersianDigits,
  } = useStore();
  const { success, error } = useToast();
  const { fetchNiches, nichesStatus } = useProducts();
  const preview = useSellerProductDetails();
  const directory = useSellerTopics(niches, true);
  const { topics } = directory;
  const topicError = nichesStatus === 'error' || directory.failed;
  const topicLoading = nichesStatus === 'loading' || directory.loading;

  const [saved, setSaved] = useState(false);
  const [topicOpen, setTopicOpen] = useState(false);
  const currentList = useRef<HTMLHeadingElement>(null);
  const storeSlug = currentStore?.ownerType === 'dropshipper' ? currentStore.slug : undefined;
  const savedIds = useMemo(() => currentStore?.activeProductIds ?? [], [currentStore?.activeProductIds]);
  const [variantChoices, setVariantChoices] = useState<Record<string, string[]>>({});
  const [draftIds, setDraftIds] = useState<string[]>(savedIds);
  const [marginDraft, setMarginDraft] = useState<Record<string, number>>({});
  const [editingMargin, setEditingMargin] = useState<string>();
  const [marginText, setMarginText] = useState<string>();
  const [pendingRemoval, setPendingRemoval] = useState<string>();
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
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

  // --- topics (account-level, saved on tap like the catalog tab) ---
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
        error('ظرفیت موضوع‌ها تکمیل شده. برای افزودن موضوع جدید، یکی از انتخاب‌های قبلی را بردار.');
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

  // --- candidates + current showcase, one mixed list ---
  const [query, setQuery] = useState('');
  const [selectedTitles, setSelectedTitles] = useState<Record<string, string>>({});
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
        storeSlug, q: search, inStockOnly: false, availableFirst: true, includePricing: true,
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
    if (saved || !storeSlug) return;
    setLoading(true);
    setLoadError('');
    setHasMore(false);
    setCursor(null);
    setCandidates([]);
    const timer = window.setTimeout(() => { void loadPage(query); }, query ? 300 : 0);
    return () => {
      window.clearTimeout(timer);
      requestRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, storeSlug, query]);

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
  const visibleSaved = savedProducts.filter(product => !query || inputDigits(product.title).includes(query));
  const missingSavedIds = query ? [] : savedIds.filter(id => !products.some(product => product.id === id));
  const addedCount = draftIds.filter(id => !savedIds.includes(id)).length;
  const removedCount = savedIds.filter(id => !draftIds.includes(id)).length;
  // A typed-but-not-blurred margin is part of the draft too: leaving
  // must ask, and saving must include it.
  const outsideRange = marginText !== undefined && marginText.trim() !== "" && (!Number.isFinite(Number(marginText)) || Number(marginText) < minMargin || Number(marginText) > maxMargin);
  const typedMarginValue = marginText !== undefined && marginText.trim() !== ''
    && Number.isFinite(Number(marginText))
    ? Math.min(Math.max(Number(marginText), minMargin), maxMargin) : undefined;
  const typedMarginDirty = editingMargin !== undefined && typedMarginValue !== undefined
    && typedMarginValue !== (marginDraft[editingMargin]
      ?? currentStore?.productPriceOverrides?.[editingMargin]
      ?? candidates.find(candidate => candidate.id === editingMargin)?.pricing?.marginPercentMin
      ?? automaticSellerMargin(maxMargin));
  const marginChangeCount = Object.keys(marginDraft).length + (typedMarginDirty && editingMargin && marginDraft[editingMargin] === undefined ? 1 : 0);
  const hasChanges = addedCount > 0 || removedCount > 0 || marginChangeCount > 0;
  useEffect(() => {
    onDirtyChange?.(hasChanges && !saved);
    return () => onDirtyChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasChanges, saved]);
  useEffect(() => {
    if (!hasChanges || saved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasChanges, saved]);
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
      setVariantChoices(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)));
    } else {
      const title = candidates.find(item => item.id === id)?.title;
      if (title) setSelectedTitles(previous => ({ ...previous, [id]: title }));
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
          ? draftIds.filter(id => !savedIds.includes(id)) : undefined,
          Object.keys(variantChoices).length ? variantChoices : undefined);
        if (!result.ok) {
          setMarginDraft({});
          const marginNotice = savedMarginIds.length > 0 ? 'سودها ذخیره شدند، اما ' : '';
          setSaveError(marginNotice + (result.status === 409
            ? capacityKnown && productLimit > 0
              ? `فهرست کالاها ذخیره نشد: ظرفیت حساب ${toPersianDigits(accountProductCount)} از ${toPersianDigits(productLimit)} کالاست. انتخاب‌ها در پیش‌نویس مانده‌اند؛ از بخش ظرفیت حساب بررسی کن.`
              : 'فهرست کالاها ذخیره نشد: ظرفیت کالای حسابت تکمیل شده است. انتخاب‌ها در پیش‌نویس مانده‌اند؛ از بخش ظرفیت حساب بررسی کن.'
            : 'فهرست کالاها ذخیره نشد. انتخاب‌ها در پیش‌نویس مانده‌اند؛ دوباره تلاش کن.'));
          return;
        }
      }
      setVariantChoices({});
      setRemovedIds(leavingIds);
      setRemovedSnapshot(leavingIds.length > 0 ? snapshot : null);
      setMarginDraft({});
      account.refresh();
      success('کالاها و سودشان در فروشگاه ذخیره شدند.');
      setEditingMargin(undefined);
      setSaved(true);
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
    pricing?: SellerProductCandidate['pricing']; saved: boolean; missing?: boolean; unavailable?: boolean;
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
    const effectivePercent = editing && !outsideRange && typedMarginValue !== undefined ? typedMarginValue : margin.percent;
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
      finalPrice = margin.source === 'draft' || (editing && typedMarginDirty)
        ? base !== undefined ? markedUpPrice(base, Math.min(Math.max(effectivePercent, 0), 1000)) : undefined
        : item.pricing.suggestedPrice > 0 ? item.pricing.suggestedPrice
        : base !== undefined ? markedUpPrice(base, Math.min(Math.max(effectivePercent, 0), 1000)) : undefined;
      profit = margin.source === 'draft' || (editing && typedMarginDirty)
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
    const quote = chosenQuote(item.pricing, variantChoices[item.id]);
    const details = {
      id: item.id, title: item.title, saved: item.saved, unavailable: item.unavailable, base, sale: finalPrice,
      models: item.pricing?.variantPrices ?? variantRows, chosen: variantChoices[item.id],
      choose: item.saved || item.unavailable || saving || (!selected && productLimit > 0 && accountProductCount >= productLimit)
        ? undefined : (ids: string[]) => {
          if (!selected) toggleDraft(item.id);
          setVariantChoices(prev => ({ ...prev, [item.id]: ids }));
        },
    };
    const status = item.saved
      ? selected ? 'در فروشگاهت می‌ماند' : 'از فروشگاهت حذف می‌شود'
      : selected ? 'انتخاب شده — هنوز ذخیره نشده' : '';
    return (
      <li key={item.id} className="seller-choice" data-unavailable={item.unavailable || undefined} data-selected={selected || undefined}>
        <div className="seller-choice-heading">
          <FallbackImage srcs={[item.imageUrl]} alt="" className="seller-thumb"
            fallback={<span className="seller-thumb"><Package aria-hidden="true" size={24} /></span>} />
          <div>
            <h4>{item.missing ? faText(item.title) : preview.link(details)}</h4>
            {status && <span className="merchant-meta" role="status">{status}{details.chosen && ` · ${fa(details.chosen.length)} تنوع`}</span>}
          </div>
        </div>
        {(base !== undefined || finalPrice !== undefined) &&
          <dl className="seller-quote" aria-label="قیمت‌ها به تومان">
            {base !== undefined && <div><dt>قیمت پایه</dt><dd>{fa(base)} <small>تومان</small></dd></div>}
            {finalPrice !== undefined && <div><dt>قیمت فروش{isVariable ? ' از' : ''}</dt><dd>{fa(quote?.suggestedPrice ?? finalPrice)} <small>تومان</small></dd></div>}
          </dl>}
        {item.unavailable ? <p className="merchant-meta">فعلاً قابل افزودن نیست.</p> : item.missing ? <p className="merchant-meta">مشخصات کالا در دسترس نیست. فقط می‌توانی آن را نگه داری یا حذف کنی.</p>
          : isVariable ? (
            <>
              {quote ? <p className="merchant-meta">
                سود تنوع‌های انتخابی {fa(quote.profitMin)}{quote.profitMax !== quote.profitMin && ' تا ' + fa(quote.profitMax)} تومان
              </p> : variantProfit ? <p className="merchant-meta">
                سود مدل‌ها{' '}
                {variantProfit.pctMin === variantProfit.pctMax && variantProfit.profitMin === variantProfit.profitMax
                  ? <>{fa(variantProfit.pctMin)}٪ ({fa(variantProfit.profitMin)} تومان)</>
                  : <>{fa(variantProfit.pctMin)}٪ تا {fa(variantProfit.pctMax)}٪
                      {' '}({fa(variantProfit.profitMin)} تا {fa(variantProfit.profitMax)} تومان)</>}
                {variantProfit.automatic && ' (خودکار)'}
              </p> : item.saved && variantMarginsStatus === 'loading'
                ? <span role="status" aria-label="در حال دریافت سود مدل‌ها" className="merchant-placeholder" />
                : item.saved && variantMarginsStatus === 'failed'
                  ? <PanelIssue retry={() => setVariantMarginsRetry(value => value + 1)}>سود مدل‌ها دریافت نشد.</PanelIssue>
                  : <p className="merchant-meta">برای دیدن قیمت و سود، مدل را انتخاب کن.</p>}
              <div className="merchant-line flex-wrap">
                <PanelAction secondary pending={pricingLoadingId === item.id} onClick={() => void openPricing(item, contextProduct)}>
                  تنظیم سود مدل‌ها
                </PanelAction>
                <span className="merchant-meta">ذخیرهٔ جداگانه در پنجرهٔ مدل‌ها</span>
              </div>
              {pricingError?.id === item.id &&
                <PanelIssue retry={() => void openPricing(item, contextProduct)}>{pricingError.message}</PanelIssue>}
            </>
          ) : pricingUnknown ? (
            <p className="merchant-meta">قیمت و سود در دسترس نیست.</p>
          ) : (
            <button type="button" aria-expanded={editing} className="seller-profit"
              onClick={() => { setMarginText(undefined); setEditingMargin(editing ? undefined : item.id); }}>
              <span>سود تو {fa(effectivePercent)}٪
                {margin.source === 'automatic' && !(editing && typedMarginDirty) && ' (خودکار)'}</span>
              <strong>{profit !== undefined ? `${fa(profit)} تومان` : 'مبلغ نامشخص'}</strong>
              <span>{editing ? 'بستن' : 'تغییر سود'}</span>
            </button>
          )}
        {editing && !isVariable && !pricingUnknown && (
          <div className="seller-adjust">
            <label className="merchant-links">
              سود تو (درصد)
              <span dir="ltr">
                <input type="text" inputMode="decimal"
                  aria-invalid={outsideRange} value={marginText === undefined ? fa(margin.percent) : faText(marginText).replace('.', '٫')}
                  aria-label={`درصد سود ${item.title}`}
                  onChange={event => setMarginText(inputDecimal(event.target.value))}
                  onBlur={() => {
                    const value = Number(marginText);
                    if (outsideRange) return;
                    setMarginText(undefined);
                    if (marginText === undefined || marginText.trim() === '' || !Number.isFinite(value)) return;
                    setMarginDraft({ ...marginDraft, [item.id]: Math.min(Math.max(value, minMargin), maxMargin) });
                  }} /> ٪
              </span>
            </label>
            {outsideRange && <p role="alert" className="merchant-meta">درصد معتبر بین {fa(minMargin)} و {fa(maxMargin)} وارد کن.</p>}
            <input type="range" min={minMargin} max={maxMargin} step={1} value={effectivePercent}
              aria-label={`تنظیم درصد سود ${item.title}`}
              onChange={event => { setMarginText(undefined); setMarginDraft({ ...marginDraft, [item.id]: Number(event.target.value) }); }} />
            <p className="merchant-meta">از {fa(minMargin)}٪ تا {fa(maxMargin)}٪
              {!selected && ' · تغییر سود به‌تنهایی کالا را به فروشگاه اضافه نمی‌کند.'}
            </p>
          </div>
        )}
        <button type="button" role="switch" aria-checked={selected}
          aria-label={`انتخاب ${item.title} برای فروشگاه`}
          aria-description={item.unavailable && !selected ? comingSoon : undefined}
          className="seller-toggle" disabled={item.unavailable && !selected}
          onClick={() => {
            if (!selected && details.choose && (item.pricing?.isVariable || item.pricing?.variantPrices?.length)) {
              preview.open(details);
              return;
            }
            toggleDraft(item.id);
            if (!selected && !item.saved && !isVariable && !pricingUnknown && !(productLimit > 0 && accountProductCount >= productLimit)) {
              setEditingMargin(item.id);
              setMarginText(undefined);
            } else if (selected && !item.saved && editing) {
              setEditingMargin(undefined);
              setMarginText(undefined);
            }
          }}>
          {item.unavailable && !selected ? null : selected ? <Check size={20} aria-hidden="true" /> : <Plus size={20} aria-hidden="true" />}
          {selected ? item.saved ? 'در فروشگاه · حذف' : 'انتخاب شد · لغو انتخاب' : item.saved ? 'نگه‌داشتن در فروشگاه' : item.unavailable ? comingSoon : 'انتخاب کالا'}
        </button>
        {pendingRemoval === item.id && (
          <div role="alert" className="merchant-links">
            <p>«{faText(item.title)}» و تنظیم سود مدل‌هایش از فروشگاهت حذف شود؟</p>
            <PanelAction secondary onClick={() => { setDraftIds(draftIds.filter(id => id !== item.id)); setPendingRemoval(undefined); }}>
              بله، حذف شود
            </PanelAction>
            <button type="button" className="merchant-link" onClick={() => setPendingRemoval(undefined)}>انصراف</button>
          </div>
        )}
      </li>
    );
  };

  const savedCount = currentStore?.activeProductIds?.length ?? draftIds.length;
  const ready = visibleSaved.length + missingSavedIds.length;
  // A new search can hide selected rows without clearing the draft.
  const showSaveBar = candidates.length > 0 || ready > 0 || hasChanges || saving || !!saveError || outsideRange;
  const missingPrices = candidates.filter(item => !unavailable(item) && !item.pricing).length;
  const canShare = savedCount > 0 && !!storefrontHref;
  const blocked = outsideRange ? 'درصد سود را اصلاح کن.' : !hasChanges ? 'یک کالا انتخاب کن یا سودش را تغییر بده.' : undefined;
  return (
    <div className="merchant-stack seller-pick">
      <section aria-labelledby="seller-add-flow-title" className="merchant-links seller-page">
        <div className="merchant-line" role="group" aria-label="قدم‌های افزودن محصول">
          <h2 id="seller-add-flow-title" aria-current="step">{saved ? 'نتیجهٔ ذخیره' : 'انتخاب کالا و سود'}</h2>
          <HelpExplainer title="انتخاب کالا و سود" text="کالا را انتخاب کن و اگر خواستی سودش را تغییر بده. انتخاب‌ها و سود کالاهای تک‌مدلی با دکمهٔ ذخیره ثبت می‌شوند. سود مدل‌های مختلف را جداگانه در پنجرهٔ مدل‌ها ذخیره کن. اگر ذخیره ناموفق بود، پیش‌نویست در همین صفحه می‌ماند." />
        </div>
        <button type="button" className="merchant-icon" onClick={onExit} aria-label="بستن افزودن محصول">
          <X aria-hidden="true" size={20} />
        </button>
      </section>
      {!saved && <>
        <section className="merchant-sheet seller-selection">
          <div className="merchant-links">
            <h3>انتخاب شما</h3><span className="merchant-tag">{fa(draftIds.length)} کالا</span>
          </div>
          {addedCount > 0 && <ul>{draftIds.filter(id => !savedIds.includes(id)).map(id =>
            <li key={id}>{selectedTitles[id] ?? 'کالای انتخاب‌شده'}</li>)}</ul>}
          <p className="merchant-meta">{addedCount || removedCount
            ? `${fa(addedCount)} افزودن و ${fa(removedCount)} حذف، در انتظار ذخیره`
            : 'کالا را انتخاب کن و پیش از ذخیره، قیمت و سودش را ببین.'}</p>
          {productLimit > 0 && <progress aria-label="ظرفیت کالاها پس از ذخیره" value={Math.min(productLimit, accountProductCount)} max={productLimit} />}
        </section>
        <div className="seller-filters">
          <label className="merchant-search">
            <Search aria-hidden="true" size={20} />
            <input type="search" value={query} onChange={event => setQuery(inputDigits(event.target.value))}
              placeholder="جست‌وجوی کالا" aria-label="جست‌وجو در کالاهای کاتالوگ" />
          </label>
          <button className="merchant-link" type="button" aria-expanded={topicOpen} onClick={() => setTopicOpen(!topicOpen)}>
            <SlidersHorizontal size={16} aria-hidden="true" />
            موضوع‌ها{pendingNicheIds.length > 0 ? ` (${fa(pendingNicheIds.length)})` : ''}
          </button>
        </div>
        {topicOpen && <SellerTopicPicker topics={topics} selected={pendingNicheIds} limit={profile?.nicheLimit}
            disabled={nicheSaving} saving={nicheSaving} loading={topicLoading} failed={topicError}
            retry={() => { if (nichesStatus === 'error') void fetchNiches(); if (directory.failed) directory.retry(); }}
            onToggle={id => void toggleNiche(id)} onBrowseCovered={() => setTopicOpen(false)} />}
        {!capacityKnown && !isMockMode() ? account.error ?
          <PanelIssue retry={() => account.refresh()}>ظرفیت حساب دریافت نشد. هنگام ذخیره بررسی می‌شود.</PanelIssue>
          : <span role="status" aria-label="در حال دریافت ظرفیت کالای حساب" className="merchant-placeholder" />
          : capacityKnown && <div className="merchant-links merchant-meta" role={overCapacity ? 'alert' : undefined}>
            <span>{productLimit > 0 ? `ظرفیت کالای حساب · ${fa(accountProductCount)} از ${fa(productLimit)} کالا` : 'ظرفیت کالای حساب نامحدود است'}
              {overCapacity && <> · {fa(accountProductCount - productLimit)} کالا را بردار یا ظرفیت را بیشتر کن.</>}
            </span>
            {onCapacity && productLimit > 0 && <button type="button" onClick={onCapacity} className="merchant-link">دیدن ظرفیت حساب</button>}
          </div>}
        <section aria-label="کالاهای کاتالوگ">
          <div className="merchant-links">
            <h3>کالاهای کاتالوگ</h3>
            {ready > 0 && <button className="merchant-link" type="button" onClick={() => currentList.current?.focus()}>
              کالاهای فعلی ({fa(ready)})
            </button>}
          </div>
          {!loading && !loadError && missingPrices > 0 &&
            <PanelIssue retry={() => void loadPage(query)}>
              قیمت {fa(missingPrices)} کالا دریافت نشد.
            </PanelIssue>}
          {loading && candidates.length === 0
            ? <PanelLoading label="در حال دریافت کالاها" rows={4} media />
            : candidates.length === 0 && !loadError
              ? <div className="merchant-empty">
                  <Package size={24} aria-hidden="true" />
                  <h4>{query ? 'کالایی با این جست‌وجو پیدا نشد.' : 'فعلاً کالای آمادهٔ فروشی برای افزودن نیست.'}</h4>
                  <p>{query ? 'نام کوتاه‌تری بنویس یا همهٔ کالاها را ببین.' : 'کالای موجودی که قبلاً انتخاب نکرده‌ای اینجا می‌آید.'}</p>
                  <PanelAction secondary={showSaveBar} onClick={() => query ? setQuery('') : void loadPage(query)}>
                    {query ? 'پاک کردن جست‌وجو' : 'بررسی دوباره'}
                  </PanelAction>
                </div>
              : <ul className="seller-choices">
                  {[...candidates].sort((a, b) => {
                    const rank = (candidate: SellerProductCandidate) => {
                      const product = products.find(item => item.id === candidate.id);
                      return product && topics.productIds(product).some(id => pendingNicheIds.includes(id)) ? 0 : 1;
                    };
                    return availableFirst(a, b) || rank(a) - rank(b);
                  }).map(candidate => renderCard({
                    id: candidate.id, title: candidate.title, imageUrl: candidate.imageUrl,
                    pricing: candidate.pricing, saved: false, unavailable: unavailable(candidate),
                  }))}
                </ul>}
          {loadError && <PanelIssue primary={!showSaveBar} retry={() => void loadPage(query, candidates.length ? cursor ?? undefined : undefined)}>{loadError}</PanelIssue>}
          {hasMore && cursor && !loadError && <PanelAction secondary pending={loading} onClick={() => void loadPage(query, cursor)}>
            دیدن کالاهای بیشتر
          </PanelAction>}
        </section>
        {ready > 0 && <section aria-label="کالاهای فعلی فروشگاه">
          <h3 ref={currentList} tabIndex={-1}>کالاهای فعلی فروشگاهت</h3>
          <ul className="seller-choices">
            {visibleSaved.map(product => renderCard({
              id: product.id, title: product.title, imageUrl: product.image, saved: true,
            }))}
            {missingSavedIds.map(id => renderCard({
              id, title: 'کالای فروشگاهت', saved: true, missing: true,
            }))}
          </ul>
        </section>}
        {showSaveBar && <div className="merchant-savebar">
          {saveError && <p role="alert" className="merchant-meta">{saveError}</p>}
          {outsideRange && <button className="merchant-link" type="button" onClick={() => setMarginText(undefined)}>
            بازگشت به درصد قبلی
          </button>}
          {!outsideRange && marginChangeCount > 0 && (addedCount > 0 || removedCount > 0) &&
            <p className="merchant-meta">تغییر سود {fa(marginChangeCount)} کالا هم ذخیره می‌شود.</p>}
          <PanelAction pending={saving} reason={blocked} onClick={() => void save()}>
            {addedCount > 0 && removedCount > 0 ? `ذخیرهٔ تغییرها (${fa(addedCount)} افزودن، ${fa(removedCount)} حذف)`
              : addedCount > 0 ? `افزودن ${fa(addedCount)} کالا به فروشگاهم`
              : removedCount > 0 ? `حذف ${fa(removedCount)} کالا از فروشگاهم`
              : marginChangeCount > 0 ? 'ذخیرهٔ سودها'
              : 'تغییری نداده‌ای'}
          </PanelAction>
        </div>}
      </>}
      {saved && <section className="merchant-stack merchant-sheet" aria-label="تمام شد">
        <div>
          <div className="merchant-line"><Check aria-hidden="true" size={24} /><h3 role="status">تمام شد؛ تغییرها ذخیره شدند</h3></div>
          <p className="merchant-meta">{savedCount === 0 ? 'هنوز کالایی در فروشگاهت نیست. برای شروع، یک کالا انتخاب کن.'
            : `اکنون ${fa(savedCount)} کالا در فهرست فروشگاهت است.`}</p>
        </div>
        {removedIds.length > 0 && <PanelAction secondary pending={undoing} onClick={() => void undoRemoval()}>
          بازگرداندن {fa(removedIds.length)} کالای حذف‌شده
        </PanelAction>}
        {undoMessage && <p aria-live="polite">{undoMessage}</p>}
        {canShare && <SellerStoreShare href={storefrontHref} primary />}
        <div className="merchant-links">
          <PanelAction secondary={!!canShare} onClick={() => setSaved(false)}>افزودن کالای بیشتر</PanelAction>
          <button type="button" className="merchant-link" onClick={onDone}>برگشت به خانه</button>
        </div>
      </section>}
      {preview.dialog}
      <SellerProductPricingModal isOpen={!!pricingProduct} product={pricingProduct}
        onClose={() => setPricingProduct(null)}
        effectiveMargins={pricingProduct
          ? new Map((variantMargins?.get(pricingProduct.id) ?? []).map(row => [row.variantId, row]))
          : undefined}
        hasVariants={pricingHasVariants || !!pricingProduct?.variants?.length} />
    </div>
  );
}
