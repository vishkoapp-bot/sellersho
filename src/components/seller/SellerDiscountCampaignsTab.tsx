import { SellerCalendar } from './SellerCalendar';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { storeApi, DiscountCampaign } from '../../services/storeApi';
import { PanelAction, PanelEmpty, PanelIssue, PanelLoading, PanelTitle, inputDigits } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { Calendar, ChevronDown, ChevronUp, Percent, Plus, Search, Trash2 } from 'lucide-react';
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
  if (!c.isActive) return { label: 'غیرفعال' };
  if (new Date(c.startsAt).getTime() > now) return { label: 'شروع‌نشده' };
  if (new Date(c.endsAt).getTime() <= now) return { label: 'پایان‌یافته' };
  return { label: 'در حال اجرا' };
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
  const [updating, setUpdating] = useState<{ id: string; action: 'toggle' | 'delete' }>();
  const [marginStatus, setMarginStatus] = useState<'loading' | 'ready' | 'failed'>('ready');
  const [marginAttempt, setMarginAttempt] = useState(0);
  const editor = useRef<HTMLDetailsElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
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
    setMarginStatus('ready');
    if (!formOpen || !hasModels || !storeId) return;
    const controller = new AbortController();
    setMarginStatus('loading');
    void storeApi.getSellerVariantEffectiveMargins(storeId, controller.signal).then(result => {
      if (!controller.signal.aborted) { setModelPrices(result); setMarginStatus('ready'); }
    }).catch(() => { if (!controller.signal.aborted) setMarginStatus('failed'); });
    return () => controller.abort();
  }, [storeId, formOpen, hasModels, marginAttempt]);

  useEffect(() => {
    if (formSuccess && editor.current) editor.current.open = false;
    if (formSuccess || formError) feedback.current?.focus();
  }, [formError, formSuccess]);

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
    setFormSuccess(null);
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
    setFormSuccess(null);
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

  const heading = <PanelTitle title="تخفیف زمان‌دار"
    help="نام کمپین و تخفیف آن در فروشگاه نمایش داده می‌شوند. مبلغ تخفیف از سود خودت کم می‌شود و از سقف سودت بیشتر نمی‌شود. مشتری فقط قیمت نهایی را می‌بیند."
    status={!loading && !loadFailed && campaigns.length > 0 ? `${toPersianDigits(campaigns.filter(c => campaignStatus(c).label === 'در حال اجرا').length)} کمپین در حال اجرا` : undefined} />;

  if (loading) return <div className="merchant-stack">{heading}<PanelLoading label="در حال بارگذاری کمپین‌ها…" /></div>;
  if (loadFailed) return <div className="merchant-stack">{heading}
    <PanelIssue retry={reload}>بارگذاری کمپین‌ها انجام نشد</PanelIssue>
  </div>;
  return (
    <div className="merchant-stack">
      {heading}
      {(formError || formSuccess) && <div ref={feedback} tabIndex={-1} className={formError ? 'merchant-issue' : 'merchant-tag'}
        role={formError ? 'alert' : 'status'}>{formError || formSuccess}</div>}
      {loadingProducts ? <PanelLoading label="در حال بررسی کالاهای قابل خرید فروشگاه…" media rows={2} /> :
        incompleteProducts ? <PanelIssue retry={reloadProducts}>دریافت فهرست کامل کالاهای قابل خرید انجام نشد.</PanelIssue>
        : !eligibleProducts.length ? <PanelEmpty title="کالای قابل فروش نداری"
          detail="برای ساخت اولین کمپین تخفیف، یک محصول قابل فروش به فروشگاهت اضافه کن"
          action={onOpenCatalog && <PanelAction onClick={onOpenCatalog}>انتخاب کالا</PanelAction>} />
        : <details ref={editor} className="merchant-compose seller-campaign"
          onToggle={event => setFormOpen(event.currentTarget.open)}>
        <summary className="merchant-line">
          <Plus aria-hidden="true" size={20} />
          ساخت کمپین تخفیف
          <ChevronDown aria-hidden="true" className="ms-auto" size={20} />
        </summary>
        <form onSubmit={handleSubmit} className="merchant-stack">
          {/* Campaign Name */}
          <div>
            <label htmlFor="seller-campaign-name" className="block text-sm font-medium text-slate-700 mb-2">
              نام کمپین <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              id="seller-campaign-name" aria-label="نام جشنواره" placeholder="نامی که مشتری می‌بیند"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-800 focus:bg-white focus:border-brand-deep focus-visible:outline-2 focus-visible:outline-brand"
            />
          </div>

          {/* Time Window */}
          <div className="seller-dates">
            <div>
              <label htmlFor="seller-campaign-start" className="block text-sm font-medium text-slate-700 mb-2 flex items-center gap-1">
                <Calendar className="w-4 h-4 text-slate-400" />
                <span>تاریخ و ساعت شروع</span>
              </label>
              <input
                type="datetime-local" lang="fa-IR"
                id="seller-campaign-start" aria-label="تاریخ و ساعت شروع" value={range.startsAt}
                onChange={(e) => setRange((prev) => ({ ...prev, startsAt: e.target.value }))}
                className="min-h-11 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:bg-white focus-visible:outline-2 focus-visible:outline-brand"
              />
              <SellerCalendar label="شروع" value={range.startsAt} onChange={value => setRange(prev => ({ ...prev, startsAt: value }))} />
            {range.startsAt && <p className="mt-1 text-xs text-slate-600">شروع: {new Date(range.startsAt).toLocaleString('fa-IR')}</p>}
            </div>
            <div>
              <label htmlFor="seller-campaign-end" className="block text-sm font-medium text-slate-700 mb-2 flex items-center gap-1">
                <Calendar className="w-4 h-4 text-slate-400" />
                <span>تاریخ و ساعت پایان</span>
              </label>
              <input
                type="datetime-local" lang="fa-IR"
                id="seller-campaign-end" aria-label="تاریخ و ساعت پایان" value={range.endsAt}
                onChange={(e) => setRange((prev) => ({ ...prev, endsAt: e.target.value }))}
                className="min-h-11 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:bg-white focus-visible:outline-2 focus-visible:outline-brand"
              />
              <SellerCalendar label="پایان" value={range.endsAt} onChange={value => setRange(prev => ({ ...prev, endsAt: value }))} />
            {range.endsAt && <p className="mt-1 text-xs text-slate-600">پایان: {new Date(range.endsAt).toLocaleString('fa-IR')}</p>}
            </div>
          </div>

          <div>
            <h3>تخفیف برای کدام کالاهاست؟</h3>
            <div role="group" aria-label="نوع تخفیف و هدف‌گذاری" className="merchant-tabs">
              {([['custom_products', 'کالا و مدل'], ['niche', 'یک موضوع'], ['store', 'کل فروشگاه']] as const).map(([key, title]) =>
                <button type="button" key={key} aria-pressed={campaignTargetMode === key} onClick={() => setCampaignTargetMode(key)}>{title}</button>)}
            </div>
          </div>

          {/* Whole Store Scope Inputs */}
          {campaignTargetMode === 'store' && (
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
              <label htmlFor="seller-campaign-all" className="block text-sm font-medium text-slate-700">درصد تخفیف کل محصولات فروشگاه</label>
              <div className="flex items-center gap-2 max-w-xs">
                <input
                  type="number" inputMode="numeric"
                  min="1"
                  max="90"
                  id="seller-campaign-all" aria-label="درصد تخفیف فروشگاه" value={storeDiscountValue}
                  onChange={(e) => setStoreDiscountValue(e.target.value)}
                  className="w-24 rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-center font-bold"
                />
                <Percent className="w-4 h-4 text-slate-400" />
                <span className="text-xs text-slate-500">از حاشیه سود شما کسر می‌شود.</span>
              </div>
            </div>
          )}

          {/* Niche Scope Inputs */}
          {campaignTargetMode === 'niche' && (
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="seller-campaign-topic" className="block text-sm font-medium text-slate-700 mb-1">انتخاب موضوع</label>
                  <select
                    id="seller-campaign-topic" aria-label="موضوع تخفیف" value={selectedNicheId}
                    onChange={(e) => setSelectedNicheId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <option value="">انتخاب دسته‌بندی...</option>
                    {niches.map((n) => (
                      <option key={n.id} value={n.id}>{n.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="seller-campaign-topic-percent" className="block text-sm font-medium text-slate-700 mb-1">درصد تخفیف این موضوع</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number" inputMode="numeric"
                      min="1"
                      max="90"
                      id="seller-campaign-topic-percent" aria-label="درصد تخفیف موضوع" value={nicheDiscountValue}
                      onChange={(e) => setNicheDiscountValue(e.target.value)}
                      className="w-24 rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-center font-bold"
                    />
                    <Percent className="w-4 h-4 text-slate-400" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* CUSTOM PRODUCTS & VARIANTS SELECTION */}
          {campaignTargetMode === 'custom_products' && (
            <div className="merchant-stack">
              <div className="merchant-links">
                <div className="merchant-line">
                  <h4>انتخاب کالاها و مدل‌ها</h4>
                  <HelpExplainer title="انتخاب کالاها و مدل‌ها" text="فقط کالاهای انتخابی وارد کمپین می‌شوند. برای رنگ یا اندازهٔ خاص، تنظیم تخفیف مدل‌ها را باز کن." />
                </div>
                <label className="merchant-search">
                  <Search size={20} aria-hidden="true" />
                  <input type="search" aria-label="جستجوی کالای کمپین" value={productSearch}
                    onChange={event => setProductSearch(inputDigits(event.target.value))} placeholder="جست‌وجوی کالا" />
                </label>
              </div>
              {!filteredProducts.length && <PanelEmpty title="کالای قابل خریدی با این جست‌وجو پیدا نشد."
                detail="نام کوتاه‌تری از کالا را وارد کن." action={<button type="button" className="merchant-link" onClick={() => setProductSearch('')}>پاک کردن جست‌وجو</button>} />}
              <div className="seller-targets">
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
                    <div key={product.id} data-selected={isSelected || undefined}>
                      <div className="merchant-links">
                        <label className="seller-choose">
                          <input type="checkbox" aria-label={'انتخاب ' + product.title} checked={isSelected}
                            onChange={() => toggleProductSelection(product)} />
                          {product.image && <img src={product.image} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />}
                          <span>
                            <strong>{product.title}</strong>
                            <span className="merchant-meta block">قیمت: {priced.variant?.label ? `${priced.variant.label} · ` : ''}{formatPrice(priced.triple.price)} تومان</span>
                            {priceRange.hasRange && <span className="merchant-meta block">بازه قیمت: {formatPrice(priceRange.min)} تا {formatPrice(priceRange.max)} تومان</span>}
                            {hasVariants && <span className="merchant-meta">{toPersianDigits(variants.length)} مدل</span>}
                          </span>
                        </label>

                        {/* Controls if selected */}
                        {isSelected && (
                          <div className="merchant-line flex-wrap">
                            {!hasVariants ? (
                              <div className="merchant-line">
                                <span className="text-xs text-slate-600 font-bold">تخفیف:</span>
                                <input
                                  type="number" inputMode="numeric"
                                  min="1"
                                  max="90"
                                  aria-label={"تخفیف " + product.title} value={config.discountPercent}
                                  onChange={(e) => setProductBaseDiscount(product.id, Number(e.target.value))}
                                  className="w-24 text-center text-xs font-bold text-brand-deep bg-white rounded border border-slate-200 py-1"
                                />
                                <span className="text-xs text-slate-400">٪</span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleExpand(product.id)}
                                className="merchant-link" aria-expanded={isExpanded}
                              >
                                <span>تنظیم تخفیف مدل‌ها</span>
                                {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Variants Accordion */}
                      {isSelected && hasVariants && isExpanded && (
                        <div className="merchant-stack py-3">
                          <div className="merchant-links">
                            <h5>مدل‌های کالا</h5>
                            <div className="merchant-line flex-wrap">
                              <span>درصد همهٔ مدل‌ها</span>
                              <input
                                type="number" inputMode="numeric"
                                min="1"
                                max="90"
                                aria-label={"تخفیف تمام مدل‌های " + product.title} defaultValue={10}
                                id={`quick-${product.id}`}
                                className="w-24 text-center text-xs font-bold bg-white rounded border border-slate-300 py-1"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const input = document.getElementById(`quick-${product.id}`) as HTMLInputElement;
                                  if (input) applyUniformDiscountToVariants(product, Number(input.value));
                                }}
                                className="merchant-button merchant-secondary"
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
                                  className="merchant-links border-t py-2"
                                >
                                  <div className="min-w-0">
                                    <strong className="block">{v.name}</strong>
                                    <span className="merchant-meta">موجودی: {v.stock == null ? 'نامشخص' : toPersianDigits(v.stock)}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <input
                                      type="number" inputMode="numeric"
                                      min="1"
                                      max="90"
                                      aria-label={"تخفیف مدل " + v.name} value={val}
                                      onChange={(e) => setVariantDiscount(product.id, v.id, Number(e.target.value))}
                                      className="w-24 text-center text-xs font-bold text-brand-deep bg-slate-50 border border-slate-200 rounded py-1"
                                    />
                                    <span className="text-xs text-slate-500 font-bold">٪</span>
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

          {marginStatus === 'loading' && <PanelLoading label="بررسی قیمت مدل‌ها" rows={1} />}
          {marginStatus === 'failed' && <PanelIssue retry={() => setMarginAttempt(attempt => attempt + 1)}>پیش‌نمایش سود مدل‌ها دریافت نشد.</PanelIssue>}
          {campaignItems.length > 0 && <section aria-label="پیش‌نمایش اثر تخفیف" className="merchant-strip">
            <strong>{toPersianDigits(new Set(campaignItems.map(item => item.product.id)).size)} کالا · {toPersianDigits(campaignItems.length)} مورد شامل مدل‌ها</strong>
            {sample?.preview && <div>
              <div className="merchant-line">
                <span>نمونهٔ {sample.product.title}{sample.model ? `، ${sample.model.name}` : ''} با {toPersianDigits(sample.percent)}٪ تخفیف تنظیم‌شده</span>
                <HelpExplainer title="پیش‌نمایش اثر تخفیف" text="تخفیف از قیمت فروش کم می‌شود و حداکثر به اندازهٔ حاشیهٔ سود فروشنده است. این محاسبه با تعرفهٔ فعلی و پیش از اعمال تخفیف‌های دیگر است." />
              </div>
              <p>کاهش قیمت {formatPrice(sample.preview.difference)} تومان · سود هر فروش از {formatPrice(sample.preview.before)} به {formatPrice(sample.preview.after)} تومان</p>
            </div>}
          </section>}
          <PanelAction type="submit" pending={submitting} reason={campaignItems.length ? undefined
            : campaignTargetMode === 'custom_products' ? 'یک کالای قابل خرید را با درصد تخفیف معتبر انتخاب کن.'
            : campaignTargetMode === 'niche' && !selectedNicheId ? 'موضوع تخفیف را انتخاب کن.'
            : 'محدودهٔ انتخابی باید کالای قابل خرید و درصد تخفیف معتبر داشته باشد.'}>
            {formError && appliedTargets.length ? 'ثبت موارد باقی‌مانده' : 'ایجاد و فعال‌سازی جشنواره'}
          </PanelAction>
        </form>
      </details>}
      <section className="merchant-stack" aria-label="کمپین‌های ثبت‌شده">
        <div className="merchant-links">
          <h3>کمپین‌های ثبت‌شده</h3>
          <span className="merchant-meta">{toPersianDigits(campaigns.length)} مورد</span>
        </div>
        {!campaigns.length && <p role="status" className="merchant-meta">هنوز جشنواره یا تخفیفی برای این فروشگاه تعریف نشده است. بعد از ساخت، زمان اجرا را اینجا می‌بینی.</p>}
        {campaigns.map(c => {
          const status = campaignStatus(c);
          const changing = updating?.id === c.id;
          return <article key={c.id} className="merchant-record">
            <div className="merchant-links">
              <h4>{c.name}</h4>
              <span className="merchant-tag">{status.label}</span>
            </div>
            <p>{targetTitle(c)} · {toPersianDigits(c.value)}٪ تخفیف</p>
            <p className="merchant-meta">{new Date(c.startsAt).toLocaleString('fa-IR')} تا {new Date(c.endsAt).toLocaleString('fa-IR')}</p>
            <div className="merchant-line flex-wrap">
              <PanelAction secondary onClick={async () => {
                setUpdating({id: c.id, action: 'toggle'});
                try { await handleToggle(c); } finally { setUpdating(undefined); }
              }} pending={changing && updating.action === 'toggle'} disabled={!!updating}
                reason={!c.isActive && (loadingProducts || incompleteProducts || !eligibleProducts.length)
                  ? 'برای فعال‌سازی، ابتدا فهرست کالاهای قابل فروش را بررسی کن.' : undefined}
                aria-label={c.isActive ? 'غیرفعال‌سازی کمپین' : 'فعال‌سازی کمپین'}>
                {c.isActive ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
              </PanelAction>
              <PanelAction secondary aria-label="حذف کمپین" pending={changing && updating.action === 'delete'} disabled={!!updating} onClick={async () => {
                if (!window.confirm(`کمپین «${c.name}» حذف شود؟`)) return;
                setUpdating({id: c.id, action: 'delete'});
                try { await handleDelete(c); } finally { setUpdating(undefined); }
              }}><Trash2 size={16} aria-hidden="true" />حذف کمپین</PanelAction>
            </div>
          </article>;
        })}
      </section>
    </div>
  );
};
