import { SellerCalendar } from './SellerCalendar';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { storeApi, DiscountCampaign } from '../../services/storeApi';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import {
  Percent,
  Plus,
  RotateCcw,
  Trash2,
  Tag,
  Calendar,
  Layers,
  ChevronDown,
  ChevronUp,
  Search,
  CheckCircle2,
  AlertCircle,
  ToggleLeft,
  ToggleRight,
} from 'lucide-react';
import { Product, ProductVariant } from '../../types';
import { cardPriceRangeOf, cardPriceVariantOf } from '../../utils/cardPrice';
import { activeProductVariants, isHiddenSyntheticVariant, productCanBePurchased, variantPurchasable } from '../../utils/productPurchase';
import { parsePercent } from '../../utils/money';
import { matchesPromotionProduct, useSellerPromotionProducts } from './useSellerPromotionProducts';

const toLocalInput = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const defaultRange = () => ({
  startsAt: toLocalInput(new Date()),
  endsAt: toLocalInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)), // 7 days later
});

const campaignStatus = (c: DiscountCampaign) => {
  const now = Date.now();
  if (!c.isActive) return { label: 'غیرفعال', tone: 'bg-slate-100 text-slate-500' };
  if (new Date(c.startsAt).getTime() > now) return { label: 'شروع‌نشده', tone: 'bg-amber-50 text-amber-600' };
  if (new Date(c.endsAt).getTime() <= now) return { label: 'پایان‌یافته', tone: 'bg-slate-100 text-slate-500' };
  return { label: 'در حال اجرا', tone: 'bg-emerald-50 text-emerald-600' };
};

interface ProductDiscountConfig {
  productId: string;
  // If product has no variants, this value is used
  discountPercent: number;
  // If product has variants, discounts per variant id
  variantDiscounts: Record<string, number>;
}

const sellableModels = (product: Product) => activeProductVariants(product).filter(variant =>
  !isHiddenSyntheticVariant(product, variant) && variantPurchasable(product, variant));

const validDiscountPercent = (amount: number) => {
  try { return amount > 0 && parsePercent(amount) <= 10000n; } catch { return false; }
};

function discountPreview(final: number, base: number, amount: number) {
  if (!Number.isSafeInteger(final) || !Number.isSafeInteger(base) || base <= 0 || final < base || !validDiscountPercent(amount)) return;
  const difference = BigInt(final) * parsePercent(amount);
  const cap = BigInt(final - base) * 10000n;
  const remaining = BigInt(final) * 10000n - (difference < cap ? difference : cap);
  const rounded = Number(((remaining + 500000n) / 1000000n) * 100n);
  const after = Math.max(base, Math.min(final, rounded));
  return { before: final - base, after: after - base, difference: final - after };
}

export const SellerDiscountCampaignsTab: React.FC<{ onOpenCatalog?: () => void }> = ({ onOpenCatalog }) => {
  const { currentStore, products, niches, formatPrice, toPersianDigits } = useStore();
  const slug = currentStore?.slug || '';
  const [campaigns, setCampaigns] = useState<DiscountCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Form Fields
  const [name, setName] = useState('');
  const [campaignTargetMode, setCampaignTargetMode] = useState<'custom_products' | 'niche' | 'store'>('custom_products');
  const [selectedNicheId, setSelectedNicheId] = useState('');
  const [nicheDiscountValue, setNicheDiscountValue] = useState('10');
  const [storeDiscountValue, setStoreDiscountValue] = useState('10');
  const [range, setRange] = useState(defaultRange);

  // Multi-Product & Variant Selection
  const [productSearch, setProductSearch] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [productConfigs, setProductConfigs] = useState<Record<string, ProductDiscountConfig>>({});
  const [expandedProductIds, setExpandedProductIds] = useState<Record<string, boolean>>({});

  // Products available in current store
  const { products: showcaseProducts, loading: loadingProducts, incomplete: incompleteProducts, reload: reloadProducts } = useSellerPromotionProducts(slug, products, currentStore?.activeProductIds);
  const eligibleProducts = useMemo(() => showcaseProducts.filter(product => product.discountEligible !== false && productCanBePurchased(product)), [showcaseProducts]);
  const filteredProducts = useMemo(() => eligibleProducts.filter(product => matchesPromotionProduct(product, productSearch)), [eligibleProducts, productSearch]);
  const [formOpen, setFormOpen] = useState(false);
  const [appliedTargets, setAppliedTargets] = useState<string[]>([]);
  const storeId = currentStore?.id;
  const [modelPrices, setModelPrices] = useState<Awaited<ReturnType<typeof storeApi.getSellerVariantEffectiveMargins>>>([]);
  const hasModels = eligibleProducts.some(product => sellableModels(product).length > 0);
  useEffect(() => {
    setModelPrices([]);
    if (!formOpen || !hasModels || !storeId) return;
    const controller = new AbortController();
    void storeApi.getSellerVariantEffectiveMargins(storeId, controller.signal).then(result => {
      if (!controller.signal.aborted) setModelPrices(result);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [storeId, formOpen, hasModels]);

  const scopeProducts = eligibleProducts.filter(product => campaignTargetMode === 'store' ||
    (campaignTargetMode === 'niche' ? product.nicheIds?.includes(selectedNicheId) : selectedProductIds.includes(product.id)));
  const campaignItems = scopeProducts.flatMap(product => {
    const config = productConfigs[product.id];
    const scopePercent = Number(campaignTargetMode === 'store' ? storeDiscountValue : nicheDiscountValue);
    const models = sellableModels(product);
    return (models.length ? models : [undefined]).flatMap(model => {
      const percent = campaignTargetMode === 'custom_products'
        ? (model && config?.variantDiscounts[model.id]) ?? config?.discountPercent ?? 10 : scopePercent;
      if (!validDiscountPercent(percent)) return [];
      const pricing = model ? modelPrices.find(row => row.variantId === model.id && row.productId === product.id) : undefined;
      if (pricing?.locked) return [];
      const preview = pricing
        ? discountPreview(pricing.finalPrice, pricing.referenceCost, percent)
        : model || !product.supplierBaseCost ? undefined
          : discountPreview(product.discountPercent > 0 ? product.originalPrice : product.price,
              product.supplierBaseCost + product.platformMargin, percent);
      return [{ product, model, percent, preview }];
    });
  });
  const sample = campaignItems.find(item => item.preview);

  useEffect(() => {
    setProductSearch('');
    setSelectedProductIds([]);
    setProductConfigs({});
    setExpandedProductIds({});
  }, [slug]);

  const reload = () => {
    if (!slug) { setLoading(false); setLoadFailed(true); return; }
    setLoading(true);
    setLoadFailed(false);
    storeApi.getDiscountCampaigns(slug)
      .then((list) => { setCampaigns(list); setLoading(false); })
      .catch(() => { setLoading(false); setLoadFailed(true); });
  };

  useEffect(reload, [slug]);

  // Handle toggling product selection for festival
  const toggleProductSelection = (product: Product) => {
    const isSelected = selectedProductIds.includes(product.id);
    if (isSelected) {
      setSelectedProductIds((prev) => prev.filter((id) => id !== product.id));
    } else {
      setSelectedProductIds((prev) => [...prev, product.id]);
      if (!productConfigs[product.id]) {
      const variants = sellableModels(product);
        const variantDiscounts: Record<string, number> = {};
        variants.forEach((v) => { variantDiscounts[v.id] = 10; });
        setProductConfigs((prev) => ({
          ...prev,
          [product.id]: {
            productId: product.id,
            discountPercent: 10,
            variantDiscounts,
          },
        }));
      }
      // Expand by default if it has variants
      if (product.variants && product.variants.length > 0) {
        setExpandedProductIds((prev) => ({ ...prev, [product.id]: true }));
      }
    }
  };

  // Set single product general discount percent
  const setProductBaseDiscount = (productId: string, val: number) => {
    setProductConfigs((prev) => {
      const existing = prev[productId] || { productId, discountPercent: 10, variantDiscounts: {} };
      return {
        ...prev,
        [productId]: { ...existing, discountPercent: Math.max(0, Math.min(99, val)) },
      };
    });
  };

  // Set specific variant discount
  const setVariantDiscount = (productId: string, variantId: string, val: number) => {
    setProductConfigs((prev) => {
      const existing = prev[productId] || { productId, discountPercent: 10, variantDiscounts: {} };
      return {
        ...prev,
        [productId]: {
          ...existing,
          variantDiscounts: {
            ...existing.variantDiscounts,
            [variantId]: Math.max(0, Math.min(99, val)),
          },
        },
      };
    });
  };

  // Apply uniform discount to all variants of a product
  const applyUniformDiscountToVariants = (product: Product, val: number) => {
    const clamped = Math.max(0, Math.min(99, val));
    const variantDiscounts: Record<string, number> = {};
    sellableModels(product).forEach((v) => { variantDiscounts[v.id] = clamped; });
    setProductConfigs((prev) => ({
      ...prev,
      [product.id]: {
        productId: product.id,
        discountPercent: clamped,
        variantDiscounts,
      },
    }));
  };

  const toggleExpand = (productId: string) => {
    setExpandedProductIds((prev) => ({ ...prev, [productId]: !prev[productId] }));
  };

  // Handle festival creation
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current || loadingProducts || incompleteProducts) return;
    setFormError(null);
    setFormSuccess(null);

    if (!name.trim()) {
      setFormError('لطفاً عنوان جشنواره یا نام کمپین را وارد کنید.');
      return;
    }

    const startsAt = new Date(range.startsAt);
    const endsAt = new Date(range.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      setFormError('بازهٔ زمانی جشنواره معتبر نیست؛ زمان پایان باید بعد از شروع باشد.');
      return;
    }

    if (!campaignItems.length) {
      setFormError('برای این کمپین دست‌کم یک کالا یا مدل قابل خرید و درصد تخفیف معتبر لازم است.');
      return;
    }
    const shared = { mode: 'percent' as const, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), isActive: true };
    const entries = campaignTargetMode === 'custom_products'
      ? campaignItems.map(({ product, model, percent }) => ({ ...shared,
          name: `${name.trim()} (${product.title}${model ? ` - ${model.name}` : ''})`,
          scope: model ? 'variant' as const : 'product' as const,
          targetId: model?.id ?? product.id, productId: product.id, value: percent,
        }))
      : [{ ...shared, name: name.trim(), scope: campaignTargetMode,
          targetId: campaignTargetMode === 'niche' ? selectedNicheId : '', value: campaignItems[0].percent }];
    const remaining = entries.filter(entry => !appliedTargets.includes(`${entry.scope}:${entry.targetId}`));
    if (!remaining.length) return;
    inFlight.current = true;
    setSubmitting(true);
    try {
      const results = await Promise.allSettled(remaining.map(entry => storeApi.createDiscountCampaign(slug, entry)));
      const created = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      const failure = results.find(result => result.status === 'rejected');
      setCampaigns(previous => [...created, ...previous]);
      if (failure?.status === 'rejected') {
        setAppliedTargets(previous => [...previous, ...created.map(result => `${result.scope}:${result.targetId}`)]);
        const explanation = failure.reason instanceof Error ? failure.reason.message : 'ساخت کمپین انجام نشد.';
        setFormError(created.length ? `${toPersianDigits(created.length)} بخش ثبت شد. با تلاش دوباره فقط بخش‌های باقی‌مانده ثبت می‌شوند. ${explanation}` : explanation);
        return;
      }
      setFormSuccess(`کمپین «${name.trim()}» ثبت شد. زمان اجرا را در فهرست کمپین‌ها ببین.`);
      setName('');
      setSelectedProductIds([]);
      setRange(defaultRange());
      setAppliedTargets([]);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const handleToggle = async (c: DiscountCampaign) => {
    setFormError(null);
    try {
      const updated = await storeApi.updateDiscountCampaign(slug, c.id, {
        name: c.name,
        scope: c.scope,
        targetId: c.targetId,
        mode: c.mode,
        value: c.value,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        isActive: !c.isActive,
      });
      setCampaigns((prev) => prev.map((item) => (item.id === c.id ? updated : item)));
    } catch {
      setFormError('تغییر وضعیت کمپین انجام نشد.');
    }
  };

  const handleDelete = async (c: DiscountCampaign) => {
    setFormError(null);
    try {
      await storeApi.deleteDiscountCampaign(slug, c.id);
      setCampaigns((prev) => prev.filter((item) => item.id !== c.id));
    } catch {
      setFormError('حذف کمپین انجام نشد.');
    }
  };

  const targetTitle = (c: DiscountCampaign) => {
    if (c.scope === 'variant') {
      for (const p of products) {
        const v = (p.variants || []).find((x) => x.id === c.targetId);
        if (v) return `${p.title} (${v.name})`;
      }
      return 'مدل اختصاصی';
    }
    if (c.scope === 'product') {
      return products.find((p) => p.id === c.targetId)?.title || 'محصول اختصاصی';
    }
    if (c.scope === 'niche') {
      return niches.find((n) => n.id === c.targetId)?.title || 'موضوع تخصصی';
    }
    return 'کل فروشگاه';
  };

  const heading = <SupplierSectionHeading title="کمپین‌های تخفیف" description="برای کالاها یا مدل‌های انتخابی تخفیف زمان‌دار بساز و وضعیت کمپین را پیگیری کن." icon={<Tag />} help="برای کالاهای انتخابی تخفیف زمان‌دار می‌سازی. مبلغ تخفیف از سود خودت کم می‌شود و از سقف سودت بیشتر نمی‌شود؛ مشتری فقط قیمت نهایی را می‌بیند." />;

  if (loading) {
    return (
      <div className="space-y-4">
        {heading}
        <p role="status" className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">در حال بارگذاری کمپین‌ها…</p>
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="space-y-4">
        {heading}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center" role="alert">
          <p className="text-xs font-bold text-slate-700 mb-1">بارگذاری کمپین‌ها انجام نشد</p>
          <p className="text-[11px] text-slate-400 mb-4">اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.</p>
          <button
            type="button"
            onClick={reload}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-deep px-4 py-2 text-xs font-bold text-white shadow"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            تلاش دوباره
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-8">
      {heading}

      {formError && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <p className="leading-5">{formError}</p>
        </div>
      )}

      {formSuccess && (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <p className="leading-5">{formSuccess}</p>
        </div>
      )}

      {loadingProducts ? <p role="status" className="panel-surface p-4 text-sm text-slate-600">در حال بررسی کالاهای قابل خرید فروشگاه…</p> :
        incompleteProducts ? <div role="alert" className="panel-surface flex flex-wrap items-center gap-3 p-4 text-sm text-amber-900">
          دریافت فهرست کامل کالاهای قابل خرید انجام نشد.
          <button type="button" className="min-h-11 font-bold underline" onClick={reloadProducts}>تلاش دوباره</button>
        </div> : !eligibleProducts.length ? <section className="panel-surface space-y-3 p-4 sm:p-5">
          <h3 className="font-bold text-[var(--ui-ink)]">برای ساخت اولین کمپین تخفیف، یک محصول قابل فروش به فروشگاهت اضافه کن</h3>
          {onOpenCatalog && <button type="button" className="inline-flex min-h-11 items-center rounded-xl bg-brand-deep px-4 text-sm font-bold text-white"
            onClick={onOpenCatalog}>انتخاب کالا</button>}
        </section> : <details className="group rounded-2xl border border-[var(--ui-line)] bg-white p-4 shadow-sm sm:p-5"
        onToggle={event => setFormOpen(event.currentTarget.open)}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-xl text-base font-extrabold text-[var(--ui-ink)] focus-visible:ring-2 focus-visible:ring-brand">
          <Plus aria-hidden="true" className="size-5 shrink-0 text-brand-deep" />
          ساخت کمپین تخفیف
          <ChevronDown aria-hidden="true" className="ms-auto size-5 shrink-0 text-brand-deep group-open:rotate-180" />
        </summary>
        <p className="mb-3 mt-2 border-t border-slate-100 pt-3 text-sm leading-6 text-slate-600">نام کمپین و تخفیف آن در فروشگاه و صفحه کالا نمایش داده می‌شود.</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Campaign Name */}
          <div>
            <label htmlFor="seller-campaign-name" className="block text-[11px] font-bold text-slate-700 mb-1.5">
              نام جشنواره / کمپین <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              id="seller-campaign-name" aria-label="نام جشنواره" placeholder="مثلاً: جشنواره شگفت‌انگیز پاییزه، فروش ویژه آخر هفته..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-800 focus:bg-white focus:border-brand-deep focus:outline-none transition"
            />
          </div>

          {/* Time Window */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="seller-campaign-start" className="block text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>تاریخ و ساعت شروع</span>
              </label>
              <input
                type="datetime-local" lang="fa-IR"
                id="seller-campaign-start" aria-label="تاریخ و ساعت شروع" value={range.startsAt}
                onChange={(e) => setRange((prev) => ({ ...prev, startsAt: e.target.value }))}
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:bg-white focus:outline-none"
              />
              <SellerCalendar label="شروع" value={range.startsAt} onChange={value => setRange(prev => ({ ...prev, startsAt: value }))} />
            {range.startsAt && <p className="mt-1 text-[11px] text-slate-600">شروع: {new Date(range.startsAt).toLocaleString('fa-IR')}</p>}
            </div>
            <div>
              <label htmlFor="seller-campaign-end" className="block text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>تاریخ و ساعت پایان</span>
              </label>
              <input
                type="datetime-local" lang="fa-IR"
                id="seller-campaign-end" aria-label="تاریخ و ساعت پایان" value={range.endsAt}
                onChange={(e) => setRange((prev) => ({ ...prev, endsAt: e.target.value }))}
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:bg-white focus:outline-none"
              />
              <SellerCalendar label="پایان" value={range.endsAt} onChange={value => setRange(prev => ({ ...prev, endsAt: value }))} />
            {range.endsAt && <p className="mt-1 text-[11px] text-slate-600">پایان: {new Date(range.endsAt).toLocaleString('fa-IR')}</p>}
            </div>
          </div>

          <p className="text-xs text-slate-600">زمان دستگاه ({Intl.DateTimeFormat().resolvedOptions().timeZone}) · معادل شمسی زیر هر تاریخ آمده است.</p>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-2">نوع تخفیف و هدف‌گذاری</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setCampaignTargetMode('custom_products')}
                className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                  campaignTargetMode === 'custom_products'
                    ? 'border-brand bg-brand-soft text-brand-deep shadow-2xs'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>انتخاب محصولات و مدل‌ها</span>
              </button>
              <button
                type="button"
                onClick={() => setCampaignTargetMode('niche')}
                className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                  campaignTargetMode === 'niche'
                    ? 'border-brand bg-brand-soft text-brand-deep shadow-2xs'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span>یک دسته‌بندی (موضوع)</span>
              </button>
              <button
                type="button"
                onClick={() => setCampaignTargetMode('store')}
                className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                  campaignTargetMode === 'store'
                    ? 'border-brand bg-brand-soft text-brand-deep shadow-2xs'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span>تخفیف عمومی کل فروشگاه</span>
              </button>
            </div>
          </div>

          {/* Whole Store Scope Inputs */}
          {campaignTargetMode === 'store' && (
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
              <label htmlFor="seller-campaign-all" className="block text-[11px] font-bold text-slate-700">درصد تخفیف کل محصولات فروشگاه (%)</label>
              <div className="flex items-center gap-2 max-w-xs">
                <input
                  type="number"
                  min="1"
                  max="90"
                  id="seller-campaign-all" aria-label="درصد تخفیف فروشگاه" value={storeDiscountValue}
                  onChange={(e) => setStoreDiscountValue(e.target.value)}
                  className="w-24 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-center font-bold"
                />
                <Percent className="w-4 h-4 text-slate-400" />
                <span className="text-[11px] text-slate-500">از حاشیه سود شما کسر می‌شود.</span>
              </div>
            </div>
          )}

          {/* Niche Scope Inputs */}
          {campaignTargetMode === 'niche' && (
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="seller-campaign-topic" className="block text-[11px] font-bold text-slate-700 mb-1">انتخاب موضوع</label>
                  <select
                    id="seller-campaign-topic" aria-label="موضوع تخفیف" value={selectedNicheId}
                    onChange={(e) => setSelectedNicheId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <option value="">انتخاب دسته‌بندی...</option>
                    {niches.map((n) => (
                      <option key={n.id} value={n.id}>{n.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="seller-campaign-topic-percent" className="block text-[11px] font-bold text-slate-700 mb-1">درصد تخفیف این موضوع (%)</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="1"
                      max="90"
                      id="seller-campaign-topic-percent" aria-label="درصد تخفیف موضوع" value={nicheDiscountValue}
                      onChange={(e) => setNicheDiscountValue(e.target.value)}
                      className="w-24 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-center font-bold"
                    />
                    <Percent className="w-4 h-4 text-slate-400" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* CUSTOM PRODUCTS & VARIANTS SELECTION */}
          {campaignTargetMode === 'custom_products' && (
            <div className="space-y-3 border border-slate-200 rounded-2xl p-3 bg-slate-50/50">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
                <div>
                  <h4 className="text-xs font-black text-slate-800">انتخاب کالاها و مدل‌ها</h4>
                  <p className="text-[10px] text-slate-500">
                    کالاهایی که تیک می‌خورند وارد جشنواره می‌شوند. برای کالاهای دارای مدل، می‌توانید روی هر رنگ/سایز تخفیف جدا بگذارید.
                  </p>
                </div>
                <div className="relative min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5" />
                  <input
                    type="text"
                    aria-label="جستجوی کالای کمپین"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="جستجوی کالا..."
                    className="w-full rounded-xl border border-slate-200 bg-white pr-8 pl-3 py-1.5 text-[11px] focus:outline-none focus:border-brand-deep"
                  />
                </div>
              </div>

              {!filteredProducts.length && <p className="text-xs text-slate-600">کالای قابل خریدی با این جست‌وجو پیدا نشد.</p>}

              {/* Product List */}
              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                {filteredProducts.map((product) => {
                  const isSelected = selectedProductIds.includes(product.id);
                  const variants = sellableModels(product);
                  const hasVariants = variants.length > 0;
                  // B7: price shown is the card price (default variant) —
                  // name that variant; the range line covers the rest.
                  const priced = cardPriceVariantOf(product);
                  const priceRange = cardPriceRangeOf(product);
                  const isExpanded = !!expandedProductIds[product.id];
                  const config = productConfigs[product.id] || {
                    productId: product.id,
                    discountPercent: 10,
                    variantDiscounts: {},
                  };

                  return (
                    <div
                      key={product.id}
                      className={`rounded-xl border transition ${
                        isSelected
                          ? 'border-brand bg-white shadow-2xs'
                          : 'border-slate-200/80 bg-white opacity-85 hover:opacity-100'
                      }`}
                    >
                      {/* Product Header Row */}
                      <div className="p-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            aria-label={"انتخاب " + product.title} checked={isSelected}
                            onChange={() => toggleProductSelection(product)}
                            className="h-4 w-4 rounded border-slate-300 text-brand-deep focus:ring-brand cursor-pointer"
                          />
                          <img
                            src={product.image}
                            alt={product.title}
                            className="w-10 h-10 object-cover rounded-xl border border-slate-100 shrink-0"
                          />
                          <div className="min-w-0">
                            <h5 className="text-xs font-bold text-slate-900 truncate">{product.title}</h5>
                            <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-500">
                              <span>قیمت: {priced.variant?.label ? `${priced.variant.label} · ` : ''}{formatPrice(priced.triple.price)} تومان</span>
                              {priceRange.hasRange && (
                                <span className="text-slate-400">بازه قیمت: {formatPrice(priceRange.min)} تا {formatPrice(priceRange.max)} تومان</span>
                              )}
                              {hasVariants && (
                                <span className="bg-brand-soft text-brand-deep px-1.5 py-0.2 rounded font-semibold">
                                  {toPersianDigits(variants.length)} مدل
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Controls if selected */}
                        {isSelected && (
                          <div className="flex items-center gap-2 shrink-0">
                            {!hasVariants ? (
                              <div className="flex items-center gap-1.5 bg-slate-50 px-2 py-1 rounded-xl border border-slate-200">
                                <span className="text-[10px] text-slate-600 font-bold">تخفیف:</span>
                                <input
                                  type="number"
                                  min="1"
                                  max="90"
                                  aria-label={"تخفیف " + product.title} value={config.discountPercent}
                                  onChange={(e) => setProductBaseDiscount(product.id, Number(e.target.value))}
                                  className="w-12 text-center text-xs font-extrabold text-brand-deep bg-white rounded border border-slate-200 py-0.5"
                                />
                                <span className="text-[10px] text-slate-400">٪</span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleExpand(product.id)}
                                className="inline-flex items-center gap-1 text-[11px] text-brand-deep hover:text-brand-deep font-bold px-2 py-1 rounded-xl bg-brand-soft/80 border border-brand-border"
                              >
                                <span>تنظیم تخفیف مدل‌ها</span>
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Variants Accordion */}
                      {isSelected && hasVariants && isExpanded && (
                        <div className="border-t border-slate-100 bg-slate-50/70 p-3 rounded-b-xl space-y-2">
                          <div className="flex items-center justify-between pb-2 border-b border-slate-200/60 text-[10px] text-slate-600">
                            <span className="font-bold">مدل‌های کالا (رنگ، سایز یا ویژگی)</span>
                            <div className="flex items-center gap-1.5">
                              <span>اعمال سریع درصد یکسان:</span>
                              <input
                                type="number"
                                min="1"
                                max="90"
                                aria-label={"تخفیف تمام مدل‌های " + product.title} defaultValue={10}
                                id={`quick-${product.id}`}
                                className="w-12 text-center text-xs font-bold bg-white rounded border border-slate-300 py-0.5"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const input = document.getElementById(`quick-${product.id}`) as HTMLInputElement;
                                  if (input) applyUniformDiscountToVariants(product, Number(input.value));
                                }}
                                className="px-2 py-0.5 bg-brand text-white rounded text-[10px] font-bold hover:bg-brand"
                              >
                                اعمال
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {variants.map((v) => {
                              const val = config.variantDiscounts[v.id] ?? config.discountPercent ?? 10;
                              return (
                                <div
                                  key={v.id}
                                  className="flex items-center justify-between p-2 rounded-xl bg-white border border-slate-200 text-xs"
                                >
                                  <div className="min-w-0 pr-1">
                                    <span className="font-bold text-slate-800 block truncate">{v.name}</span>
                                    <span className="text-[10px] text-slate-400">موجودی: {toPersianDigits(v.stock ?? 0)}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <input
                                      type="number"
                                      min="1"
                                      max="90"
                                      aria-label={"تخفیف مدل " + v.id} value={val}
                                      onChange={(e) => setVariantDiscount(product.id, v.id, Number(e.target.value))}
                                      className="w-12 text-center text-xs font-extrabold text-brand-deep bg-slate-50 border border-slate-200 rounded py-1"
                                    />
                                    <span className="text-[10px] text-slate-500 font-bold">٪</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {campaignItems.length > 0 && <section aria-label="پیش‌نمایش اثر تخفیف" className="space-y-2 rounded-xl border border-brand-border bg-brand-soft p-3 text-sm text-[var(--ui-ink)]">
            <p className="font-bold">{toPersianDigits(new Set(campaignItems.map(item => item.product.id)).size)} کالا · {toPersianDigits(campaignItems.length)} مورد شامل مدل‌ها</p>
            <p>درصد تخفیف از قیمت فروش کم می‌شود و حداکثر به اندازهٔ حاشیهٔ سود فروشنده است.</p>
            {sample?.preview && <p>نمونهٔ {sample.product.title}{sample.model ? `، ${sample.model.name}` : ''} با {toPersianDigits(sample.percent)}٪ تخفیف تنظیم‌شده
              <span className="block">کاهش قیمت {formatPrice(sample.preview.difference)} تومان · سود هر فروش از {formatPrice(sample.preview.before)} به {formatPrice(sample.preview.after)} تومان</span>
              <span className="block text-xs text-slate-600">محاسبه با تعرفهٔ فعلی و پیش از اعمال تخفیف‌های دیگر.</span>
            </p>}
            <p className="text-xs leading-6">شروع و پایان کمپین مطابق زمان‌بندی بالا خواهد بود.</p>
          </section>}

          <button
            type="submit"
            disabled={submitting || !campaignItems.length}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white hover:bg-brand-deep/90 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 sm:w-auto"
          >
            <Plus className="w-4 h-4" />
            <span>{submitting ? 'در حال ثبت جشنواره...' : 'ایجاد و فعال‌سازی جشنواره'}</span>
          </button>
        </form>
      </details>}

      {/* Existing Active Campaigns List */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Percent className="w-4 h-4 text-emerald-600" />
            <h3 className="text-base font-extrabold text-slate-900">کمپین‌های ثبت‌شده</h3>
          </div>
          <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
            {toPersianDigits(campaigns.length)} مورد
          </span>
        </div>

        {campaigns.length === 0 ? (
          <div className="p-8 text-center text-slate-400 text-xs">
            هنوز جشنواره یا تخفیفی برای این فروشگاه تعریف نشده است.
          </div>
        ) : (
          <div className="space-y-2.5">
            {campaigns.map((c) => {
              const status = campaignStatus(c);
              return (
                <div
                  key={c.id}
                  className="p-3 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-white hover:border-slate-200 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-slate-900">{c.name}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${status.tone}`}>
                        {status.label}
                      </span>
                      <span className="text-[10px] bg-brand-soft text-brand-deep px-2 py-0.5 rounded-md font-bold">
                        {toPersianDigits(c.value)}٪ تخفیف
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-2">
                      <span>هدف: {targetTitle(c)}</span>
                      <span>•</span>
                      <span>تا {new Date(c.endsAt).toLocaleDateString('fa-IR')}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => handleToggle(c)}
                      disabled={!c.isActive && (loadingProducts || incompleteProducts || !eligibleProducts.length)}
                      className="min-h-11 min-w-11 rounded-xl text-slate-500 hover:bg-slate-200 transition disabled:opacity-40"
                      title={c.isActive ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                      aria-label={c.isActive ? 'غیرفعال‌سازی کمپین' : 'فعال‌سازی کمپین'}
                    >
                      {c.isActive ? (
                        <ToggleRight className="w-5 h-5 text-emerald-600" />
                      ) : (
                        <ToggleLeft className="w-5 h-5 text-slate-400" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(c)}
                      className="p-1.5 rounded-xl text-rose-500 hover:bg-rose-50 transition"
                      title="حذف کمپین"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
