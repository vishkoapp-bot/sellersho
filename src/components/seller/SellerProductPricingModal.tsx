import { PanelIssue, PanelLoading } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { markedUpPrice, parsePercent } from '../../utils/money';
import React, { useState, useEffect } from 'react';
import { Product } from '../../types';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { storeApi, type SellerVariantEffectiveMargin } from '../../services/storeApi';
import { catalogApi } from '../../services/catalogApi';
import { mapBackendProduct } from '../../context/ProductContext';
import { activeProductVariants, resolvePurchase, sellerVariantPreview } from '../../utils/productPurchase';
import { isMockMode } from '../../services/apiClient';
import { OFFICIAL_NICHES } from '../../data/niches';
import { automaticSellerMargin, roundTo100, resolveBaseCostR, resolvePlatformPct, resolvePricing } from '../../utils/pricingEngine';
import { Layers, AlertTriangle } from 'lucide-react';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';

const secondaryAction = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 font-bold text-slate-700 hover:bg-brand-bg focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50';
const primaryAction = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-3 py-2 text-center font-bold text-white hover:bg-brand-deep focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50';

interface Props {
  product: Product | null;
  assortment?: Product[];
  hasVariants?: boolean;
  isOpen: boolean;
  onClose: () => void;
  effectiveMargins?: ReadonlyMap<string, SellerVariantEffectiveMargin>;
}

function MarginChoices({ value, min, max, label, choose }: {
  value: string;
  min: number;
  max: number;
  label: string;
  choose: (value: string) => void;
}) {
  const format = (n: number) => n.toLocaleString('fa-IR');
  const automatic = automaticSellerMargin(max);
  const amounts = [0, 10, 20, 30].filter(pct => pct >= min && pct <= max);
  const percent = value === '' ? automatic : Math.max(min, Math.min(max, Number(value)));
  const percentLabel = format(percent) + '٪';
  return <div className="space-y-1">
    <div role="group" aria-label="انتخاب سریع درصد سود" className="flex flex-wrap gap-1">
      {[...amounts.map(String), ''].map(pct => (
        <button key={pct} type="button" onClick={() => choose(pct)}
          aria-label={pct ? `انتخاب سود ${format(Number(pct))} درصد` : 'سود خودکار'}
          aria-pressed={pct === value}
          className="min-h-11 min-w-10 grow rounded-lg border border-slate-200 px-2 text-xs font-bold text-slate-700 aria-pressed:border-brand-deep aria-pressed:bg-brand-deep aria-pressed:text-white focus-visible:ring-2 focus-visible:ring-brand">
          {pct ? format(Number(pct)) + '٪' : 'خودکار ' + format(automatic) + '٪'}
        </button>
      ))}
    </div>
    <div>
      <input type="range" dir="rtl" min={min} max={max} value={percent}
        step={Number.isInteger(max) && Number.isInteger(percent) ? 1 : 0.01}
        disabled={max <= min} aria-label={label} aria-valuetext={percentLabel}
        onChange={event => choose(event.currentTarget.value)}
        className="block h-11 w-full cursor-pointer rounded-lg accent-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-deep" />
      <div aria-hidden="true" className="-mt-1 flex justify-between text-xs tabular-nums text-slate-600">
        <span>{format(min)}٪</span>
        <span className="font-bold text-brand-deep">{value === '' ? 'خودکار ' + percentLabel : percent === 0 ? 'بدون سود' : 'سود ' + percentLabel}</span>
        <span>{format(max)}٪</span>
      </div>
    </div>
  </div>;
}

interface ModalContentProps {
  product: Product;
  assortment?: Product[];
  hasVariants?: boolean;
  onClose: () => void;
  effectiveMargins?: ReadonlyMap<string, SellerVariantEffectiveMargin>;
}

const SellerProductPricingModalContent: React.FC<ModalContentProps> = ({ product, assortment, onClose, effectiveMargins, hasVariants }) => {
  const {
    products,
    niches,
    currentStore,
    updateStoreProductPriceOverrideWithMode,
    updateStoreNichePriceOverride,
    platformSettings,
    formatPrice,
    toPersianDigits,
  } = useStore();
  const { success, error } = useToast();

  const [showNicheConfirmModal, setShowNicheConfirmModal] = useState(false);
  const [scopedPricingProduct, setScopedPricingProduct] = useState<Product | null>(null);
  // P2(a)/P2(c): full (unscoped) variant list + per-store settings.
  // Visibility is derived by comparing the store-scoped DTO against
  // the central DTO (a hidden variant is absent from the scoped list);
  // there is no bulk GET endpoint for these settings (backend P1-P2
  // spec), so nothing here invents one.
  const isCentralStore = !currentStore || currentStore.ownerType !== 'dropshipper';
  const [centralPricingProduct, setCentralPricingProduct] = useState<Product | null>(null);
  const [failedRead, setFailedRead] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setFailedRead(false);
    setScopedFetchDone(false);
    setCentralFetchDone(false);
    setAttempt(value => value + 1);
  };
  const [scopedFetchDone, setScopedFetchDone] = useState(false);
  const [centralFetchDone, setCentralFetchDone] = useState(false);
  const [visibilityInputs, setVisibilityInputs] = useState<Record<string, boolean>>({});
  const [visibilitySaved, setVisibilitySaved] = useState<Record<string, boolean>>({});
  const [defaultInput, setDefaultInput] = useState<string | null>(null);
  const [defaultSaved, setDefaultSaved] = useState<string | null>(null);
  const variantSettingsReady = !isMockMode() && !isCentralStore && scopedFetchDone && centralFetchDone;
  const pricingProduct = scopedPricingProduct ?? product;
  const pricingVariants = activeProductVariants(centralPricingProduct ?? pricingProduct);
  const scopedVariantIds = new Set(activeProductVariants(pricingProduct).map((v) => v.id));
  useEffect(() => {
    if (isMockMode() || !currentStore?.slug) { setScopedFetchDone(true); return; }
    let cancelled = false;
    catalogApi.getProductById(product.id, currentStore.slug)
      .then((dto) => { if (!cancelled) setScopedPricingProduct(mapBackendProduct(dto)); })
      .catch(() => { if (!cancelled) setFailedRead(true); })
      .finally(() => { if (!cancelled) setScopedFetchDone(true); });
    return () => { cancelled = true; };
  }, [product.id, currentStore?.slug, attempt]);
  useEffect(() => {
    if (isMockMode() || isCentralStore) { setCentralPricingProduct(null); setCentralFetchDone(true); return; }
    let cancelled = false;
    catalogApi.getProductById(product.id)
      .then((dto) => { if (!cancelled) setCentralPricingProduct(mapBackendProduct(dto)); })
      .catch(() => { if (!cancelled) setFailedRead(true); })
      .finally(() => { if (!cancelled) setCentralFetchDone(true); });
    return () => { cancelled = true; };
  }, [product.id, attempt]);
  // Snapshot the settings once both DTOs have landed (the modal is
  // keyed per product, so this runs once per open).
  useEffect(() => {
    if (!variantSettingsReady) return;
    const vis: Record<string, boolean> = {};
    for (const v of pricingVariants) vis[v.id] = scopedVariantIds.has(v.id);
    setVisibilitySaved(vis);
    setVisibilityInputs(vis);
    const def = pricingProduct.storeDefaultVariantId ?? null;
    setDefaultSaved(def);
    setDefaultInput(def);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variantSettingsReady]);

  // Percent base price R = C x (1+pct/100) (server percent engine).
  const platformPct = resolvePlatformPct(pricingProduct, platformSettings);

  // Live: store-level admin margin lock (candidate context carries only the
  // store flag; live also has per-product / per-niche locks — see report).
  const isLocked = !!currentStore.isMarginLockedByAdmin;
  const variantCount = pricingVariants.length;
  const isVariantProduct = !!hasVariants || product.productType === 'variable' || pricingProduct.productType === 'variable'
    || centralPricingProduct?.productType === 'variable' || !!product.variants?.length
    || variantCount > 0 || !!effectiveMargins?.size || !!products.find((p) => p.id === product.id)?.variants?.length;
  const showPlainPricing = !isVariantProduct && (isCentralStore || isMockMode() || centralFetchDone);
  const baseCostR = showPlainPricing ? resolveBaseCostR(pricingProduct, platformSettings) : 0;
  const visibleVariantCount = pricingVariants.filter((v) => visibilityInputs[v.id] !== false).length;
  const allVariantsHidden = variantSettingsReady && variantCount > 0 && visibleVariantCount === 0;
  const baseUnknown = !isFinite(baseCostR) || baseCostR <= 0;

  // A bulk pricing target must be an actual product_niches relation.
  // Account topic selections and inferred category matches are display only.
  const official = isMockMode() ? OFFICIAL_NICHES : niches;
  const linkedNiche = official.find(n => product.nicheIds?.includes(n.id));
  // The live checkout ignores niche overrides. Never offer a save that
  // would only change the seller's preview and leave the customer price intact.
  const productNiche = isMockMode() ? linkedNiche : undefined;
  const nicheProducts = productNiche ? (assortment ?? products).filter(p =>
    p.productType !== 'variable' && !p.variants?.length && p.nicheIds?.includes(productNiche.id)
  ) : [];

  // Current product pricing state
  const existingOverride = isVariantProduct ? undefined : currentStore.productPriceOverrides?.[product.id];

  // A blank draft removes an override and restores automatic seller pricing.
  const [profitVal, setProfitVal] = useState<string>(
    existingOverride !== undefined ? existingOverride.toString() : ''
  );
  const [applyToNiche, setApplyToNiche] = useState(false);

  const numVal = Number(profitVal);

  const minAllowed = 0;
  // ISO-C margin model: global ceiling from platform settings (a
  // per-product ceiling, when set by the platform, is enforced
  // server-side and surfaced by the save error path).
  const maxAllowed = platformSettings.maxProfitMargin ?? 35;
  const effectiveCeiling = effectiveMargins?.values().next().value?.ceilingPct ?? maxAllowed;
  let validPrecision = false;
  try { parsePercent(numVal); validPrecision = true; } catch { /* invalid draft */ }
  const isProfitValid = profitVal !== '' && validPrecision && numVal >= minAllowed && numVal <= maxAllowed;
  const automatic = automaticSellerMargin(isVariantProduct ? effectiveCeiling : maxAllowed);
  const fallbackPct = profitVal && isProfitValid ? numVal : automatic;
  const previewValid = profitVal === '' || isProfitValid;

  // The allowed margin band comes from the server's pricing settings
  // (platformSettings), so the seller always sees the real range before
  // saving. Save failures are reported by kind: a 400 names the range, a
  // 403 is the admin lock, anything else is a server error — never blame
  // the range for a server failure.
  const rangeText = `از ${toPersianDigits(minAllowed)}٪ تا ${toPersianDigits(isVariantProduct ? effectiveCeiling : maxAllowed)}٪`;
  const saveErrorText = (status?: number): string => {
    if (status === 400) return `ذخیره انجام نشد؛ درصد سود باید در بازه مجاز پلتفرم باشد (${rangeText}).`;
    if (status === 403) return 'ذخیره انجام نشد؛ قیمت‌گذاری این فروشگاه توسط مدیر پلتفرم قفل شده است.';
    return 'ذخیره انجام نشد؛ خطای سرور رخ داد. چند لحظه دیگر دوباره تلاش کنید.';
  };

  // Priority 2.1: Use Canonical resolvePricing from pricingEngine
  const currentPrice = showPlainPricing ? resolvePricing(pricingProduct, currentStore, platformSettings).finalPrice : undefined;
  const simulatedPricing = showPlainPricing ? resolvePricing(pricingProduct, {
    ...currentStore,
    productPriceOverrides: { ...(currentStore.productPriceOverrides || {}), [product.id]: previewValid ? fallbackPct : maxAllowed },
  }, platformSettings) : undefined;
  const finalPriceP = previewValid && simulatedPricing ? simulatedPricing.finalPrice : baseCostR;
  const netProfitToman = finalPriceP - baseCostR;
  // Displayed margin is the applied input margin (server definition), not
  // profit/final — so the number shown matches the number typed.
  const effectiveMarginPercent = previewValid ? simulatedPricing?.marginPercent ?? 0 : 0;

  const [plainSaving, setPlainSaving] = useState(false);
  const inFlight = React.useRef(false);
  const saveOnce = async (save: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPlainSaving(true);
    try { await save(); }
    finally { inFlight.current = false; setPlainSaving(false); }
  };

  const handleInitialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isVariantProduct) {
      if (variantCount > 0) await handleSaveVariantMargins();
      return;
    }
    if (showPlainPricing && !isLocked) await saveOnce(savePlain);
  };

  const savePlain = async () => {
    if (profitVal === '') {
      if (applyToNiche) {
        error('برای اعمال گروهی روی موضوع، ابتدا درصد سود را وارد کن.');
        return;
      }
      // Only a blank draft resets a saved margin. Zero is a valid override.
      if (existingOverride !== undefined) {
        const res = await updateStoreProductPriceOverrideWithMode(product.id, null);
        if (!res.ok) {
          error(saveErrorText(res.status));
          return;
        }
        success(`سود سفارشی کالای «${product.title}» حذف شد؛ از این پس سود خودکار ${toPersianDigits(automatic)}٪ اعمال می‌شود.`);
      } else {
        success(`برای کالای «${product.title}» درصدی تعیین نشده است؛ سود خودکار ${toPersianDigits(automatic)}٪ اعمال می‌شود.`);
      }
      onClose();
      return;
    }
    if (!isProfitValid) {
      if (!isNaN(numVal) && numVal > maxAllowed) {
        error(`حداکثر درصد سود مجاز ${toPersianDigits(maxAllowed)}٪ است.`);
      } else {
        error(`حداقل درصد سود مجاز ${toPersianDigits(minAllowed)}٪ است و مقادیر منفی پذیرفته نیستند.`);
      }
      return;
    }

    if (applyToNiche && productNiche && numVal > 0) {
      setShowNicheConfirmModal(true);
      return;
    }

    // Awaited: the toast must not claim success when the server rejects
    // (floor/ceiling/lock); on rejection the context reverts the value.
    const res = await updateStoreProductPriceOverrideWithMode(product.id, numVal);
    if (!res.ok) {
      error(saveErrorText(res.status));
      return;
    }
    success(`سود ${toPersianDigits(numVal)}٪ برای «${product.title}» ذخیره شد.`);
    onClose();
  };

  const handleConfirmNicheBulkApply = async () => {
    if (!productNiche || isLocked || !isProfitValid || numVal <= 0) return;
    const resNiche = await updateStoreNichePriceOverride(productNiche.id, numVal);
    if (!resNiche.ok) {
      error(saveErrorText(resNiche.status));
      return;
    }
    const resProduct = await updateStoreProductPriceOverrideWithMode(product.id, numVal);
    if (!resProduct.ok) {
      error('سود گروه ذخیره شد، اما ذخیرهٔ سود اختصاصی این محصول تأیید نشد.');
      return;
    }
    success(`نرخ سود موضوع «${productNiche.title}» ذخیره شد.`);
    setShowNicheConfirmModal(false);
    onClose();
  };

  // Each variant has its own cost and independent percentage.
  const [variantInputs, setVariantInputs] = useState<Record<string, string>>({});
  const [variantSaved, setVariantSaved] = useState<Record<string, string>>({});
  const [variantSaving, setVariantSaving] = useState(false);

  useEffect(() => {
    if (!isVariantProduct || isMockMode() || !currentStore?.id) return;
    let cancelled = false;
    storeApi.getSellerVariantOverrides(currentStore.id)
      .then((rows) => {
        if (cancelled) return;
        const next: Record<string, string> = {};
        for (const row of rows) {
          if (row.productId === product.id && row.mode === 'percent') {
            next[row.variantId] = String(row.value);
          }
        }
        setVariantSaved(next);
        setVariantInputs(draft => ({ ...next, ...draft }));
      })
      .catch(() => { if (!cancelled) setFailedRead(true); });
    return () => { cancelled = true; };
  }, [isVariantProduct, currentStore.id, product.id, attempt]);

  const invalidVariant = (id: string) => {
    const raw = variantInputs[id];
    if (!raw || effectiveMargins?.get(id)?.locked) return false;
    const value = Number(raw);
    try { parsePercent(value); } catch { return true; }
    return value < minAllowed || value > effectiveCeiling;
  };
  const hasInvalidVariant = pricingVariants.some(v => invalidVariant(v.id));

  const handleSaveVariantMargins = async () => {
    if (isLocked || variantSaving || hasInvalidVariant) return;
    const variants = pricingVariants;
    if (!currentStore?.id) { error('فروشگاه فعال مشخص نیست.'); return; }
    setVariantSaving(true);
    const nextSaved = { ...variantSaved };
    let firstError: string | null = null;
    for (const v of variants) {
      if (effectiveMargins?.get(v.id)?.locked) continue;
      const raw = variantInputs[v.id];
      const saved = variantSaved[v.id];
      if ((raw ?? '') === (saved ?? '')) continue;
      try {
        if (raw === undefined || raw === '') {
          if (saved !== undefined) {
            await storeApi.deleteSellerVariantOverride(currentStore.id, product.id, v.id);
            delete nextSaved[v.id];
          }
        } else {
          await storeApi.setSellerVariantOverride({ storeId: currentStore.id, productId: product.id, variantId: v.id, value: Number(raw), mode: 'percent' });
          nextSaved[v.id] = raw;
        }
      } catch (err: any) {
        // Revert this row on server rejection (same rule as the product modal).
        setVariantInputs((prev) => ({ ...prev, [v.id]: saved ?? '' }));
        if (saved === undefined) delete nextSaved[v.id]; else nextSaved[v.id] = saved;
        if (!firstError) firstError = err?.message || 'ذخیره سود تنوع انجام نشد.';
      }
    }
    setVariantSaved(nextSaved);
    // P2(a) visibility: only changed rows are PUT; a failed row reverts
    // to its saved value (same firstError pattern as the margin loop).
    const nextVisibilitySaved = { ...visibilitySaved };
    for (const v of variants) {
      if (!variantSettingsReady) break;
      const next = visibilityInputs[v.id];
      const saved = visibilitySaved[v.id];
      if (next === undefined || next === saved) continue;
      try {
        await storeApi.setSellerVariantVisibility(currentStore.slug, product.id, v.id, next); // F2: /seller/stores/{slug}/… resolves by SLUG only (GetStoreBySlug) — passing the store id ("store-mone") 404s. Margin overrides above correctly keep .id (backend checks ownership by ID).
        nextVisibilitySaved[v.id] = next;
      } catch (err: any) {
        setVisibilityInputs((prev) => ({ ...prev, [v.id]: saved ?? true }));
        nextVisibilitySaved[v.id] = saved ?? true;
        if (!firstError) firstError = err?.message || 'ذخیره نمایش تنوع انجام نشد.';
      }
    }
    setVisibilitySaved(nextVisibilitySaved);
    // P2(c) store default: if the chosen default is now hidden, the
    // store falls back to the first visible purchasable variant (or no
    // store default at all when nothing is visible).
    if (variantSettingsReady) {
      let defaultToSave = defaultInput;
      if (defaultToSave) {
        const defVariant = variants.find((v) => v.id === defaultToSave);
        const defVisible = defVariant ? (visibilityInputs[defVariant.id] ?? true) : false;
        if (!defVariant || !defVisible) {
          const fallback = variants.find((v) => (visibilityInputs[v.id] ?? true) && resolvePurchase(pricingProduct, v.id) != null);
          defaultToSave = fallback?.id ?? null;
        }
      }
      if (defaultToSave !== defaultSaved) {
        try {
          if (defaultToSave) await storeApi.setSellerStoreDefaultVariant(currentStore.slug, product.id, defaultToSave); // F2: slug, not id (see visibility save above)
          else await storeApi.deleteSellerStoreDefaultVariant(currentStore.slug, product.id); // F2: slug, not id
          setDefaultSaved(defaultToSave);
        } catch (err: any) {
          setDefaultInput(defaultSaved);
          if (!firstError) firstError = err?.message || 'ذخیره مقدار پیش‌فرض کالا انجام نشد.';
        }
      }
    }
    setVariantSaving(false);
    if (firstError) { error(firstError); return; }
    success('تنظیمات تنوع‌ها ذخیره شد.');
  };

  const previewVariant = (variant: typeof pricingVariants[number]) => {
    const resolved = effectiveMargins?.get(variant.id);
    const draft = variantInputs[variant.id];
    const typed = Number(draft);
    const draftMargin = draft !== '' && Number.isFinite(typed) && typed >= 0 ? Math.min(typed, effectiveCeiling) : automatic;
    const margin = resolved && (resolved.locked || draft === undefined) ? resolved.marginPct : draftMargin;
    const baseCost = resolved?.referenceCost;
    if (baseCost == null) return { ...sellerVariantPreview(pricingProduct, variant, platformPct, margin), margin };
    try {
      const resolvedPrice = resolved?.marginPct === margin ? resolved.finalPrice : undefined;
      const finalPrice = resolvedPrice ?? markedUpPrice(baseCost, margin);
      return { baseCost, finalPrice, profit: finalPrice - baseCost, margin };
    } catch {
      return { baseCost, margin };
    }
  };

  const variantSummary = (() => {
    if (variantCount === 0) return null;
    const rowsV = pricingVariants.map(previewVariant).filter((row) => row.finalPrice != null && row.finalPrice > 0);
    if (rowsV.length === 0) return null;
    const pcts = rowsV.map((r) => r.margin);
    const finals = rowsV.map((r) => r.finalPrice!);
    const profits = rowsV.map((r) => r.profit ?? 0);
    return {
      hasCosts: rowsV.every((row) => row.baseCost != null),
      minPct: Math.min(...pcts), maxPct: Math.max(...pcts),
      minFinal: Math.min(...finals), maxFinal: Math.max(...finals),
      minProfit: Math.min(...profits), maxProfit: Math.max(...profits),
    };
  })();

  return (
    <SupplierDialog titleId="seller-profit-title" onDismiss={variantSaving || plainSaving ? undefined : onClose} wide>
        <SupplierDialogHeading id="seller-profit-title" title={isVariantProduct ? 'سود و نمایش مدل‌ها' : 'تنظیم سود کالا'} detail={product.title} onClose={onClose} busy={variantSaving || plainSaving} />

        {isLocked && (
          <div role="status" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
            مدیر پلتفرم قیمت‌گذاری این فروشگاه را قفل کرده است. تغییر سود فعلاً ممکن نیست.
          </div>
        )}

        {failedRead && <PanelIssue retry={retry}>اطلاعات قیمت یا نمایش کامل دریافت نشد. پیش از تغییر، دوباره بررسی کن.</PanelIssue>}
        {!showPlainPricing && !variantCount && !centralFetchDone && <PanelLoading label="دریافت قیمت کالا" rows={3} />}
        <form onSubmit={handleInitialSubmit} className="seller-pricing space-y-4">
          <div className="seller-price-layout">
          <div className="min-w-0 space-y-4">
          {showPlainPricing && <div className="bg-slate-50 p-3 rounded-lg border border-slate-200/80 flex items-center justify-between gap-3">
            <span className="font-bold text-slate-700">قیمت خرید</span>
            <span className="font-bold tabular-nums text-slate-900">{baseUnknown ? 'اعلام نشده' : `${formatPrice(baseCostR)} تومان`}</span>
          </div>}

          {variantCount > 0 && (
            <div className="space-y-3">
              <div className="merchant-line">
                <h4>سود و وضعیت نمایش تنوع‌ها</h4>
                <HelpExplainer title="سود هر تنوع" text={`سود هر تنوع را ${rangeText} انتخاب کن. سود خودکار ${toPersianDigits(automatic)}٪ است. فقط تنوعی که در فروشگاه نمایش داده می‌شود می‌تواند پیش‌فرض باشد.`} />
              </div>
              {pricingVariants.map((v) => {
                const typed = variantInputs[v.id] ?? '';
                const preview = previewVariant(v);
                const baseV = preview.baseCost;
                const finalV = preview.finalPrice;
                const lockedMargin = isLocked || !!effectiveMargins?.get(v.id)?.locked;
                const isVisible = visibilityInputs[v.id] ?? true;
                const isStoreDefault = defaultInput === v.id;
                return (
                  <div key={v.id} className="seller-option-row">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 break-words font-bold text-[var(--ui-ink)]">{v.variantName || v.name}</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={minAllowed}
                        max={effectiveCeiling}
                        step="any"
                        disabled={lockedMargin || variantSaving}
                        aria-describedby={lockedMargin ? `seller-locked-profit-${v.id}` : undefined}
                        value={lockedMargin ? String(preview.margin) : typed}
                        onChange={(e) => setVariantInputs((prev) => ({ ...prev, [v.id]: e.target.value }))}
                        placeholder={toPersianDigits(automatic)}
                        aria-invalid={invalidVariant(v.id)}
                        className="min-h-11 w-20 shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-center font-bold tabular-nums text-slate-800 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
                        aria-label={`درصد سود تنوع ${v.variantName || v.name}`}
                      />
                      <span aria-hidden="true" className="shrink-0 text-xs font-bold text-slate-600">٪</span>
                    </div>
                    {lockedMargin
                      ? <p id={`seller-locked-profit-${v.id}`} className="text-xs leading-6 text-slate-600">درصد سود این تنوع را مدیر تعیین کرده است.</p>
                      : !variantSaving && <MarginChoices value={typed} min={minAllowed} max={effectiveCeiling}
                          label={`تنظیم درصد سود تنوع ${v.variantName || v.name}`}
                          choose={value => setVariantInputs(previous => ({ ...previous, [v.id]: value }))} />}
                    {!isCentralStore && !isMockMode() && (variantSettingsReady ? (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-2 text-xs text-slate-700">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isVisible}
                            aria-label={`نمایش تنوع ${v.variantName || v.name} در فروشگاه`}
                            disabled={variantSaving}
                            onClick={() => setVisibilityInputs((prev) => ({ ...prev, [v.id]: !(prev[v.id] ?? true) }))}
                            className="flex min-h-11 items-center gap-2 rounded-lg px-2 font-bold hover:bg-brand-bg focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
                          >
                            <span dir="ltr" aria-hidden="true" className={`inline-flex h-6 w-11 shrink-0 items-center rounded-lg px-1 ${isVisible ? 'bg-brand-deep' : 'bg-slate-400'}`}>
                              <span className={`size-5 rounded-lg bg-white   ${isVisible ? 'translate-x-5' : ''}`} />
                            </span>
                            در فروشگاه من
                          </button>
                        <label className="flex min-h-11 items-center gap-2 rounded-lg px-2">
                          <input
                            type="radio"
                            name="store-default-variant"
                            checked={isStoreDefault}
                            disabled={variantSaving || !isVisible}
                            onChange={() => setDefaultInput(v.id)}
                            aria-label={`مقدار پیش‌فرض کالا: ${v.variantName || v.name}`}
                            className="size-4 shrink-0 accent-brand-deep focus-visible:ring-2 focus-visible:ring-brand"
                          />
                          <span className="font-bold">مقدار پیش‌فرض کالا</span>
                        </label>
                      </div>
                    ) : (
                      <p className="border-t border-slate-100 pt-2 text-xs text-slate-600">در حال بارگذاری تنظیمات تنوع…</p>
                    ))}
                    {invalidVariant(v.id) ? (
                      <p role="alert" className="text-xs leading-6 text-rose-800">سود را {rangeText} با حداکثر دو رقم اعشار وارد کن.</p>
                    ) : baseV != null && finalV != null ? (
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-slate-100 pt-2 text-xs text-slate-600">
                        <span>قیمت خرید <strong className="tabular-nums text-slate-800">{formatPrice(baseV)} تومان</strong></span>
                        <span>قیمت فروش <strong className="tabular-nums text-slate-800">{formatPrice(finalV)} تومان</strong></span>
                        <span className="font-bold text-emerald-800">سود تو {formatPrice(finalV - baseV)} تومان</span>
                      </div>
                    ) : (
                      <p className="border-t border-slate-100 pt-2 text-xs leading-5 text-slate-600">
                        {finalV != null ? `قیمت فعلی فروشگاه: ${formatPrice(finalV)} تومان. پیش‌نمایش سود پس از دریافت مبنای مجاز نمایش داده می‌شود.` : 'قیمت تنوع هنوز اعلام نشده است.'}
                      </p>
                    )}
                  </div>
                );
              })}
              {allVariantsHidden && (
                <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                  همه‌ی تنوع‌های این کالا در فروشگاهت خاموش شدند؛ کالا در فروشگاهت نمایش داده نمی‌شود.
                </p>
              )}
              {!isCentralStore && !isMockMode() && defaultInput && (
                <button type="button" disabled={variantSaving} onClick={() => setDefaultInput(null)} className={secondaryAction}>بازگشت به تنوع پیش‌فرض کالا</button>
              )}
            </div>
          )}

          {/* Section 3.2: Percent-only profit input (single-variant / plain products only) */}
          {showPlainPricing && (
          <div className="space-y-2">
            <label htmlFor="seller-product-margin" className="block font-bold text-slate-800">درصد سود این کالا</label>
            <div className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 focus-within:ring-2 focus-within:ring-brand ${
              previewValid ? 'border-slate-200 bg-slate-50' : 'border-rose-300 bg-rose-50'}`}>
              <input
                id="seller-product-margin"
                aria-describedby={previewValid ? 'seller-product-margin-range' : 'seller-product-margin-error'}
                aria-invalid={!previewValid}
                type="number"
                inputMode="decimal"
                step="any"
                min={minAllowed}
                max={maxAllowed}
                disabled={isLocked || plainSaving}
                value={profitVal}
                onChange={(e) => { setProfitVal(e.target.value); if (!Number(e.target.value)) setApplyToNiche(false); }}
                placeholder={toPersianDigits(automatic)}
                className="min-h-11 min-w-0 flex-1 bg-transparent font-bold tabular-nums text-slate-800 focus-visible:outline-2 focus-visible:outline-brand"
              />
              <span aria-hidden="true" className="shrink-0 font-bold text-slate-600">٪</span>
            </div>

            {!isLocked && !plainSaving && <MarginChoices value={profitVal} min={minAllowed} max={maxAllowed} label="تنظیم درصد سود کالا"
              choose={value => { setProfitVal(value); if (!Number(value)) setApplyToNiche(false); }} />}
            {previewValid && <p id="seller-product-margin-range" className="text-xs leading-6 text-slate-600">
              {profitVal === '' ? 'برای تعیین سود دلخواه، نوار را جابه‌جا کن یا عدد وارد کن.' : numVal === 0 ? 'قیمت فروش برابر قیمت خرید است.' : 'برای برگشت به سود پیش‌فرض، «خودکار» را بزن.'}
            </p>}
            {/* Requirement 1: Real-time validation warning */}
            {!isProfitValid && profitVal !== '' && (
              <p id="seller-product-margin-error" className="flex items-start gap-2 text-sm leading-6 text-rose-800">
                <AlertTriangle aria-hidden="true" className="mt-1 size-4 shrink-0" strokeWidth={1.5} />
                درصد سود باید {rangeText} باشد.
              </p>
            )}
          </div>

          )}

          </div>
          <section className="min-w-0 space-y-3 seller-price-summary">
          <h4>{variantCount ? 'مدل‌های کالا' : 'پیش‌نمایش قیمت'}</h4>
          {variantSettingsReady && variantCount > 0 && <ul>
            {pricingVariants.map(variant => <li key={variant.id}>
              <span>{variant.variantName || variant.name}</span>
              <strong>{visibilityInputs[variant.id] === false ? 'پنهان' : defaultInput === variant.id ? 'پیش‌فرض' : 'نمایش در فروشگاه'}</strong>
            </li>)}
          </ul>}
          {hasInvalidVariant ? null : variantCount > 0 && variantSummary ? (
            <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              {variantSettingsReady && (
                <p className="text-xs leading-6 text-emerald-900">تنوع‌های فعال در فروشگاهت: {toPersianDigits(visibleVariantCount)} از {toPersianDigits(variantCount)}{defaultSaved ? ` · پیش‌فرض: ${pricingVariants.find((v) => v.id === defaultSaved)?.variantName || pricingVariants.find((v) => v.id === defaultSaved)?.name || ''}` : ''}</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-bold text-emerald-900">{variantSummary.hasCosts ? 'قیمت فروش تنوع‌ها' : 'قیمت فعلی تنوع‌ها در فروشگاه'}</span>
                <span className="text-base font-bold tabular-nums text-emerald-900">
                  {variantSummary.minFinal === variantSummary.maxFinal
                    ? `${formatPrice(variantSummary.minFinal)} تومان`
                    : `از ${formatPrice(variantSummary.minFinal)} تومان`}
                </span>
              </div>
              {variantSummary.hasCosts && <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-emerald-200 pt-2 text-xs leading-5 text-emerald-900">
                <span>سود پیش از تخفیف <strong className="tabular-nums">{formatPrice(variantSummary.minProfit)} تومان{variantSummary.maxProfit !== variantSummary.minProfit ? ' به بالا' : ''}</strong></span>
                <span>درصد سود {variantSummary.minPct === variantSummary.maxPct ? `${toPersianDigits(variantSummary.minPct)}٪` : `${toPersianDigits(variantSummary.minPct)}٪ تا ${toPersianDigits(variantSummary.maxPct)}٪`}</span>
              </div>}
            </div>
          ) : isVariantProduct ? (
            <p className="text-sm text-slate-600">قیمت تنوع‌ها هنوز اعلام نشده است.</p>
          ) : !showPlainPricing || !previewValid ? null : baseUnknown ? (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-700">{profitVal === '' ? 'سود خودکار' : 'سود انتخابی تو'}</span>
                <span className="text-base font-bold tabular-nums text-slate-800">{toPersianDigits(fallbackPct)}٪</span>
              </div>
              <p className="text-sm leading-6 text-slate-600">قیمت فروش بعد از اعلام قیمت خرید محاسبه می‌شود.</p>
            </div>
          ) : (
          <div aria-live="polite" className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-emerald-900">قیمت فروش به مشتری
                {currentPrice != null && currentPrice !== finalPriceP && <small className="block text-xs font-normal text-slate-700">
                  قبل از تغییر {formatPrice(currentPrice)} تومان
                </small>}
              </span>
              <span className="text-base font-bold tabular-nums text-emerald-900">{formatPrice(finalPriceP)} تومان</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-emerald-200 pt-2 text-xs leading-5 text-emerald-900">
              <span>سود پیش از تخفیف <strong className="tabular-nums">{formatPrice(netProfitToman)} تومان</strong></span>
              <span>درصد سود {toPersianDigits(effectiveMarginPercent)}٪</span>
            </div>
          </div>

          )}
          </section>
          </div>
          {showPlainPricing && linkedNiche && !productNiche && (
            <p className="text-xs leading-6 text-slate-600">تغییر سود فقط برای همین کالا در موضوع «{linkedNiche.title}» است.</p>
          )}
          {showPlainPricing && productNiche && (<>
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg border border-brand-border bg-brand-bg p-3 focus-within:ring-2 focus-within:ring-brand">
            <span className="flex min-w-0 items-start gap-2">
              <Layers aria-hidden="true" className="mt-1 size-4 shrink-0 text-brand-deep" strokeWidth={1.5} />
              <span>
                <span className="block font-bold text-slate-800">
                  اعمال روی کالاهای سادهٔ موضوع «{productNiche.title}»
                </span>
                <span className="block text-xs leading-6 text-slate-600">
                  {toPersianDigits(nicheProducts.length)} کالا · با تأیید جداگانه
                </span>
              </span>
            </span>
            <input
              type="checkbox"
              disabled={isLocked || plainSaving || !isProfitValid || numVal === 0}
              checked={applyToNiche}
              onChange={(e) => setApplyToNiche(e.target.checked)}
              className="size-4 shrink-0 accent-brand-deep"
            />
          </label>

          </>)}

          <div className="sticky -bottom-4 z-10 -mb-4 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white py-3 sm:-bottom-5 sm:-mb-5">
            <button type="button" onClick={onClose} disabled={variantSaving || plainSaving} className={secondaryAction}>
              {showPlainPricing ? 'انصراف' : 'بستن'}
            </button>
            {showPlainPricing && <button type="submit" disabled={!previewValid || isLocked || plainSaving} className={primaryAction}>
              {plainSaving ? 'در حال ذخیره…' : applyToNiche ? 'بازبینی و تأیید' : 'ذخیره و اعمال در ویترین'}
            </button>}
            {variantCount > 0 && <button type="submit" disabled={isLocked || variantSaving || hasInvalidVariant} className={primaryAction}>
              {variantSaving ? 'در حال ذخیره…' : 'ذخیره تنظیمات تنوع‌ها'}
            </button>}
          </div>
        </form>

        {/* Requirement 3: Two-Step Confirmation Modal for Bulk Niche Pricing */}
        {showPlainPricing && productNiche && showNicheConfirmModal && (
          <SupplierDialog titleId="seller-niche-profit-title" onDismiss={() => setShowNicheConfirmModal(false)}>
              <SupplierDialogHeading id="seller-niche-profit-title" title="بازبینی سود گروهی" onClose={() => setShowNicheConfirmModal(false)} />
              <div className="space-y-3 text-sm leading-6 text-slate-600">
                <p>
                  نرخ سود <strong className="text-brand-deep">{toPersianDigits(numVal)}٪</strong> روی کالاهای سادهٔ موضوع <strong className="text-slate-900">«{productNiche.title}»</strong> اعمال می‌شود.
                </p>

                <div className="space-y-2 rounded-lg border border-brand-border bg-brand-bg p-3">
                  <p className="font-bold text-[var(--ui-ink)]">کالاهای این موضوع ({toPersianDigits(nicheProducts.length)} کالا)</p>
                  <ul className="max-h-36 divide-y divide-brand-border overflow-y-auto">
                    {nicheProducts.map((p) => (
                      <li key={p.id} className="flex flex-wrap justify-between gap-x-2 py-2 text-xs leading-5">
                        <span className="min-w-0 break-words">{p.title}</span>
                        <span className="tabular-nums text-slate-600">قیمت خرید {formatPrice(resolveBaseCostR(p, platformSettings))} تومان</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                  این نرخ فقط برای کالاهای ساده‌ای اعمال می‌شود که سود جداگانه ندارند.
                </p>
              </div>

              <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3 text-sm">
                <button
                  type="button"
                  onClick={() => setShowNicheConfirmModal(false)}
                  className={secondaryAction}
                >
                  انصراف و بازگشت
                </button>
                <button
                  type="button"
                  disabled={plainSaving}
                  onClick={() => void saveOnce(handleConfirmNicheBulkApply)}
                  className={primaryAction}
                >
                  تأیید نهایی و اعمال گروهی
                </button>
              </div>
          </SupplierDialog>
        )}
    </SupplierDialog>
  );
};


export const SellerProductPricingModal: React.FC<Props> = ({ product, assortment, isOpen, onClose, effectiveMargins, hasVariants }) => {
  if (!isOpen || !product) return null;
  return <SellerProductPricingModalContent key={product.id} product={product} assortment={assortment} onClose={onClose} effectiveMargins={effectiveMargins} hasVariants={hasVariants} />;
};

