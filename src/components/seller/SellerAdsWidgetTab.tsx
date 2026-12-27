import React, { useEffect, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { AdCampaignStatsModal } from '../common/AdCampaignStatsModal';
import { SellerCentralDeals } from './SellerCentralDeals';
import { SellerAdLibrary } from './SellerAdLibrary';
import { SellerCampaign, storeApi } from '../../services/storeApi';
import { resolvePricing } from '../../utils/pricingEngine';
import type { Product } from '../../types';
import { isMockMode } from '../../services/apiClient';
import { useContentLimits, isContentTextValid } from '../../services/contentPolicy';
import { ContentCounter } from '../common/ContentCounter';
import { HelpExplainer } from '../common/HelpExplainer';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import { matchesPromotionProduct, useSellerPromotionProducts } from './useSellerPromotionProducts';
import {
  Megaphone,
  MousePointerClick,
  Check,
  Clock,
  Flame,
  TrendingUp,
  ChevronDown,
} from 'lucide-react';

export const SellerAdsWidgetTab: React.FC = () => {
  const {
    products,
    orders,
    currentStore,
    platformSettings,
    updateStoreBuilderConfig,
    updateSellerDealsWidgetConfig,
    formatPrice,
    toPersianDigits,
  } = useStore();
  const { success, error } = useToast();
  const limits = useContentLimits();
  const [productSearch, setProductSearch] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [saving, setSaving] = useState(false);

  const [showStatsModal, setShowStatsModal] = useState(false);
  const [analytics, setAnalytics] = useState({ impressions: 0, clicks: 0, ctr: 0 });
  const [hasAnalytics, setHasAnalytics] = useState(false);
  const [campaigns, setCampaigns] = useState<SellerCampaign[]>([]);
  const [campaignError, setCampaignError] = useState('');
  const [campaignLoading, setCampaignLoading] = useState(false);
  const [newCampaignName, setNewCampaignName] = useState('');
  const [newCampaignType, setNewCampaignType] = useState<'banner'|'link'>('banner');
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  useEffect(() => {
    if (isMockMode() || !currentStore.slug) return;
    setCampaignLoading(true);
    storeApi.getSellerCampaigns(currentStore.slug).then(async (loaded) => {
      setCampaigns(loaded);
      const widget = loaded.find((campaign) => campaign.type === 'widget');
      if (!widget) return;
      const result = await storeApi.getSellerCampaignAnalytics(currentStore.slug, widget.id);
      setAnalytics(result); setHasAnalytics(true);
    }).catch(() => { setHasAnalytics(false); setCampaignError('گرفتن برنامه‌های تبلیغاتی انجام نشد.'); }).finally(() => setCampaignLoading(false));
  }, [currentStore.slug]);

  const widgets = currentStore.builderConfig?.widgets || {
    heroBanner: true,
    dealsSlider: true,
    categoriesGrid: true,
    storeDealsWidget: true,
    trustBar: true,
    contactInfo: true,
  };

  const isCentralDealsActive = widgets.dealsSlider;
  const isSellerDealsActive = widgets.storeDealsWidget;

  // Section 4.1 & 4.5: Ad Revenue model and weighted average
  const sellerClickRate = platformSettings.adRevenue?.sellerClickShare || 3000;
  const validClicksCount = analytics.clicks;
  const totalAdRevenue = 0;
  const averageClickShare = sellerClickRate;

  // Section 4.3.b: Seller Deals Config
  const sellerDealsConfig = currentStore.sellerDealsWidgetConfig || {
    title: 'پیشنهاد شگفت‌انگیز ویژه فروشگاه ما',
    productIds: [],
    countdownHours: 24,
    endsAt: '۲۳:۵۹:۵۹',
  };

  const [customDealsHours, setCustomDealsHours] = useState(sellerDealsConfig.countdownHours.toString());
  const [selectedDealsProducts, setSelectedDealsProducts] = useState<string[]>(sellerDealsConfig.productIds);
  const [dealTitle, setDealTitle] = useState(sellerDealsConfig.title);
  const [dealDiscounts, setDealDiscounts] = useState<Record<string, number>>(sellerDealsConfig.discounts || {});
  const { products: selectableProducts, loading: loadingProducts, incomplete: incompleteProducts, reload: reloadProducts } = useSellerPromotionProducts(currentStore.slug, products, currentStore.activeProductIds);
  const visibleProducts = selectableProducts.filter(product => matchesPromotionProduct(product, productSearch) && (!selectedOnly || selectedDealsProducts.includes(product.id)));
  const eligibleSelectedIds = selectedDealsProducts.filter(id => selectableProducts.some(product => product.id === id));
  const widgetProductIDs = currentStore.sellerDealsWidgetConfig?.productIds;
  const widgetEndsAt = Date.parse(currentStore.sellerDealsWidgetConfig?.endsAt || '');
  useEffect(() => {
    setCustomDealsHours(sellerDealsConfig.countdownHours.toString());
    setSelectedDealsProducts(sellerDealsConfig.productIds);
    setDealTitle(sellerDealsConfig.title);
    setDealDiscounts(sellerDealsConfig.discounts || {});
    setProductSearch('');
    setSelectedOnly(false);
  }, [currentStore.id]);
  const backendDealCap = (product: Product): number | undefined => {
    if (!(product.supplierBaseCost > 0) || !(product.price > 0) || isMockMode()) return undefined;
    const referenceCost = product.supplierBaseCost + (product.platformMargin || 0);
    if (!(referenceCost > 0)) return undefined;
    const activeDiscount = widgetEndsAt > Date.now() && widgetProductIDs?.includes(product.id) && currentStore.sellerDealsWidgetConfig?.discounts?.[product.id];
    // During an active offer the catalogue shows its discounted price.
    // The compare-at price retains the regular pre-widget price.
    const regular = activeDiscount ? Math.max(product.originalPrice, product.price) : product.price;
    return Math.max(0, Math.floor((regular - referenceCost) * 100 / referenceCost));
  };
  const dealMarginCap = (product: Product): number => backendDealCap(product) ?? Math.max(0, Math.floor(resolvePricing(product, currentStore, platformSettings).marginPercent || 0));
  // Admin store lock: the backend resolver marks this store's
  // resolutions AdminLocked and refuses the widget discount entirely,
  // so the panel must not promise one. The scoped DTO carries no
  // per-product lock/tier signal, so this store-level flag is the lock
  // detection that exists. A saved discount value stays displayed
  // (disabled) and is still sent on save: the backend ignores it while
  // locked and applies it if the lock is lifted.
  const storeMarginLocked = !!currentStore.isMarginLockedByAdmin;
  const setDealDiscount = (product: Product, raw: number) => {
    const cap = dealMarginCap(product);
    const value = Number.isFinite(raw) ? Math.min(cap, Math.max(0, Math.floor(raw))) : 0;
    setDealDiscounts((prev) => ({ ...prev, [product.id]: value }));
  };

  const [savingWidget, setSavingWidget] = useState(false);

  // Section 4.3.c: Best Sellers derived dynamically from real platform orders
  const bestSellerProductIds = Array.from(
    new Set(orders.flatMap((o) => o.items.map((i) => i.product.id)))
  );
  const bestSellersCount = bestSellerProductIds.length;

  const toggleWidget = async (key: 'dealsSlider' | 'storeDealsWidget') => {
    if (savingWidget) return;
    setSavingWidget(true);
    try {
      await updateStoreBuilderConfig({
        ...currentStore.builderConfig,
        selectedTheme: currentStore.builderConfig?.selectedTheme || 'general',
        accentColor: currentStore.builderConfig?.accentColor || '',
        widgets: { ...widgets, [key]: !widgets[key] },
      }, true);
    } catch {
      error('ذخیرهٔ وضعیت نمایش پیشنهادها تأیید نشد. دوباره تلاش کن.');
    } finally {
      setSavingWidget(false);
    }
  };

  const handleSaveSellerDeals = async () => {
    if (!isContentTextValid(dealTitle, limits.bannerTitle)) { error('عنوان بخش پیشنهاد ویژه را در محدودهٔ مجاز و بدون پیوند یا کد وارد کنید.'); return; }
    if (!dealTitle.trim() || !Number.isInteger(Number(customDealsHours)) || Number(customDealsHours) < 1 || Number(customDealsHours) > 168) { error('عنوان و زمان معتبر بین ۱ تا ۱۶۸ ساعت وارد کنید.'); return; }
    if (eligibleSelectedIds.length === 0) { error('حداقل یک کالا انتخاب کنید.'); return; }
    // Discounts ship only for currently-selected products, re-clamped
    // to each product's current margin cap; zero entries are omitted.
    const discounts: Record<string, number> = {};
    eligibleSelectedIds.forEach((id) => {
      const product = selectableProducts.find((item) => item.id === id);
      if (!product) return;
      const value = Math.min(dealMarginCap(product), Math.max(0, Math.floor(dealDiscounts[id] || 0)));
      if (value > 0) discounts[id] = value;
    });
    const config = {
      title: dealTitle.trim(),
      productIds: eligibleSelectedIds,
      countdownHours: Number(customDealsHours) || 24,
      endsAt: new Date(Date.now() + Number(customDealsHours) * 3600000).toISOString(),
      discounts,
    };
    if (saving) return;
    setSaving(true);
    try {
      const saved = isMockMode() ? config : await storeApi.saveAdWidget(currentStore.slug, config);
      if (saved?.title !== config.title || saved.countdownHours !== config.countdownHours
        || !Array.isArray(saved.productIds) || saved.productIds.length !== config.productIds.length
        || config.productIds.some((id, index) => id !== saved.productIds[index] || saved.discounts?.[id] !== discounts[id])) {
        throw new Error('ذخیرهٔ تنظیمات پیشنهاد ویژه تأیید نشد.');
      }
      updateSellerDealsWidgetConfig(saved);
      if (!isMockMode()) void storeApi.getSellerCampaigns(currentStore.slug).then(setCampaigns).catch(() => setCampaignError('گرفتن برنامه‌های تبلیغاتی انجام نشد.'));
      success('تنظیمات بخش پیشنهاد ویژه شگفت‌انگیز اختصاصی فروشگاه ذخیره شد.');
    } catch (err: unknown) { error((err as any)?.status === 400 ? 'برخی از کالاهای انتخاب‌شده در کاتالوگ فروشگاه نیستند؛ اول از تب «انتخاب کالا» آن‌ها را به فروشگاه اضافه کنید.' : err instanceof Error ? err.message : 'ذخیره بخش پیشنهاد ویژه انجام نشد.'); }
    finally { setSaving(false); }
  };

  const createCampaign = async () => {
    if (!isContentTextValid(newCampaignName, limits.bannerTitle)) { error('عنوان برنامه را در محدودهٔ مجاز و بدون پیوند یا کد وارد کنید.'); return; }
    if (!newCampaignName.trim() || creatingCampaign) { error('اول اسم برنامه تبلیغاتی را بنویس.'); return; }
    setCreatingCampaign(true);
    try {
      const campaign = await storeApi.createSellerCampaign(currentStore.slug, {
        name: newCampaignName.trim(),
        type: newCampaignType,
        productIds: selectedDealsProducts,
        status: 'active',
      });
      setCampaigns((items) => [campaign, ...items]); setNewCampaignName(''); success('برنامه تبلیغاتی ساخته و فعال شد.');
    } catch (cause: any) { error(cause.message || 'ساختن برنامه انجام نشد. دوباره تلاش کن.'); } finally { setCreatingCampaign(false); }
  };

  return (
    <div className="space-y-4 pb-6">
      <SupplierSectionHeading title="تبلیغات فروشگاه" description="پیشنهاد ویژه برای فروشگاه بساز، بنر کالا دریافت کن و کلیک‌ها را ببین." icon={<Megaphone />} help="پیشنهاد ویژه برای فروشگاه خودت می‌سازی و کلیک‌ها را می‌بینی. تبلیغ فقط داخل فروشگاه تو نمایش داده می‌شود." />

      {/* 3. Section 4.3: Three Distinct Widgets */}
      <nav aria-label="بخش‌های تبلیغات" className="flex flex-wrap gap-2">{[["seller-deal", "پیشنهاد ویژه"], ["seller-banners", "بنر آماده"], ["seller-campaigns", "برنامه‌ها و آمار"]].map(([id, label]) => <button type="button" key={id} className="min-h-11 rounded-xl bg-brand-soft px-3 text-sm font-bold text-brand-deep" onClick={() => { const el = document.getElementById(id); if (el instanceof HTMLDetailsElement) el.open = true; el?.focus({ preventScroll: true }); el?.scrollIntoView({ block: "start" }); }}>{label}</button>)}</nav>
      <section id="seller-deal" tabIndex={-1} className="scroll-mt-24 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h3 className="flex items-center gap-1 text-base font-extrabold text-slate-900">
          شگفت‌انگیز اختصاصی فروشگاه من
          <HelpExplainer title="پیشنهاد ویژهٔ فروشگاه" text="زمان پیشنهاد از لحظهٔ ذخیره شروع می‌شود و ذخیرهٔ دوباره زمان را از نو آغاز می‌کند. برای هر کالای انتخاب‌شده می‌توانی درصدی از سود خودت را به‌عنوان تخفیف بگذاری؛ تخفیف فقط در بازهٔ همین پیشنهاد اعمال می‌شود و از سود همان کالا بیشتر نمی‌شود. فقط کالاهای فعال فروشگاهت در این بخش قرار می‌گیرند." />
        </h3>
        <p className="text-sm leading-6 text-slate-600">پیشنهاد ذخیره‌شده در قالب‌های مدرن، الکترونیک و دیجی‌استایل نمایش داده می‌شود.</p>
        <label className="flex items-center gap-2 text-xs font-bold"><input aria-label="نمایش شگفت‌انگیز اختصاصی در پیش‌نمایش پنل" type="checkbox" className="size-4 accent-brand-deep" checked={isSellerDealsActive} disabled={savingWidget} onChange={() => void toggleWidget('storeDealsWidget')} />نمایش در پیش‌نمایش همین بخش</label>
        <p className="text-xs leading-6 text-slate-500">تصویر، نام و قیمت کالاها را ببینید و انتخاب کنید. فقط کالاهای فعال کاتالوگ فروشگاه در این بخش پیشنهاد ویژه قرار می‌گیرند.</p>
        <label className="block text-xs">عنوان بخش پیشنهاد ویژه<input aria-label="عنوان بخش پیشنهاد ویژه" value={dealTitle} onChange={(event) => setDealTitle(event.target.value)} className="mt-1 w-full rounded-xl border bg-slate-50 p-2" /><ContentCounter value={dealTitle} limit={limits.bannerTitle} /></label>
        <label className="block text-xs">مدت پیشنهاد (ساعت)<input aria-label="مدت پیشنهاد (ساعت)" type="number" min="1" max="168" value={customDealsHours} onChange={(event) => setCustomDealsHours(event.target.value)} className="mt-1 w-full rounded-xl border bg-slate-50 p-2" /></label>
        <input aria-label="جست‌وجوی کالاهای بخش پیشنهاد ویژه" placeholder="جستجوی نام کالا…" value={productSearch} onChange={(event) => setProductSearch(event.target.value)} className="w-full rounded-xl border bg-slate-50 p-2 text-xs" />
        <label className="flex gap-2 text-xs"><input type="checkbox" className="size-4 accent-brand-deep" checked={selectedOnly} onChange={(event) => setSelectedOnly(event.target.checked)} />فقط انتخاب‌شده‌ها · {toPersianDigits(eligibleSelectedIds.length)} کالا</label>
        {loadingProducts && <p role="status" className="text-xs text-slate-500">در حال دریافت کالاهای فروشگاه…</p>}
        {incompleteProducts && <div className="flex flex-wrap items-center gap-2 text-xs text-amber-700"><p role="alert">فهرست کامل کالاها دریافت نشد.</p><button type="button" onClick={reloadProducts} className="rounded-xl bg-amber-100 px-2 py-1">تلاش دوباره</button></div>}
        <div className="grid max-h-96 grid-cols-2 gap-2 overflow-y-auto">{visibleProducts.map((product) => { const isSelected = selectedDealsProducts.includes(product.id); const cap = dealMarginCap(product); return <div key={product.id} className={`space-y-2 rounded-xl border p-2 ${isSelected ? 'border-brand bg-brand-soft' : 'border-slate-200'}`}>
          <img loading="lazy" src={product.image} alt={product.title} className="h-24 w-full object-contain" />
          <span className="block text-[11px] font-bold">{product.title}</span><span className="block text-[10px] text-emerald-700">{formatPrice(product.price)} تومان</span>
          <label className="flex cursor-pointer items-center gap-2 text-xs"><input aria-label={`انتخاب ${product.title}`} type="checkbox" className="size-4 accent-brand-deep" checked={isSelected} onChange={(event) => setSelectedDealsProducts((ids) => event.target.checked ? [...ids, product.id] : ids.filter((id) => id !== product.id))} />انتخاب کالا</label>
          {isSelected && <span className="block space-y-1 rounded-xl border border-brand-border bg-white/80 p-1.5">
            <span className="flex items-center justify-between gap-1 text-[10px] text-slate-500"><span>درصد تخفیف (٪)</span><span>از سود تو: حداکثر {toPersianDigits(cap)}٪</span></span>
            <input aria-label={`درصد تخفیف ${product.title}`} type="number" min={0} max={cap} step={1} disabled={cap <= 0 || storeMarginLocked} value={dealDiscounts[product.id] ?? 0} onChange={(event) => setDealDiscount(product, Number(event.target.value))} className="w-full rounded-xl border bg-white p-1.5 text-center text-xs disabled:opacity-50" />
            {storeMarginLocked && <span className="block text-[10px] leading-5 text-amber-700">قیمت این کالا قفل ادمین است و تخفیف کمپین روی آن اعمال نمی‌شود</span>}
          </span>}
        </div>; })}</div>
        {!loadingProducts && !incompleteProducts && visibleProducts.length === 0 && <p className="p-4 text-xs text-slate-500">{productSearch.trim() || selectedOnly ? 'کالایی با این فیلتر پیدا نشد.' : 'برای افزودن کالا به فروشگاه از تب انتخاب کالا استفاده کنید.'}</p>}
        {currentStore.sellerDealsWidgetConfig && <div className="rounded-xl bg-emerald-50 p-3 text-xs leading-6 text-emerald-900"><strong>تنظیمات ذخیره‌شده: {currentStore.sellerDealsWidgetConfig.title}</strong><p>{toPersianDigits(currentStore.sellerDealsWidgetConfig.productIds.length)} کالا · پایان: {Number.isNaN(Date.parse(currentStore.sellerDealsWidgetConfig.endsAt)) ? 'ذخیره مجدد زمان لازم است' : new Date(currentStore.sellerDealsWidgetConfig.endsAt).toLocaleString('fa-IR')}</p></div>}
        <button type="button" disabled={saving || loadingProducts || incompleteProducts} onClick={handleSaveSellerDeals} className="min-h-11 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">{saving ? 'در حال ذخیره…' : 'ذخیره پیشنهاد ویژه'}</button>
      </section>
      <SellerAdLibrary activeBannerCampaignId={campaigns.find(c => c.type === "banner" && c.status === "active")?.id} />
      <section id="seller-campaigns" tabIndex={-1} className="scroll-mt-24 space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
        <div className="flex items-center justify-between"><h3 className="text-xs font-bold text-slate-800">برنامه‌های تبلیغاتی تو</h3><span className="text-[10px] text-slate-400">{campaignLoading ? 'در حال دریافت...' : `${toPersianDigits(campaigns.length)} برنامه`}</span></div>
        {campaignError && <p className="text-xs text-rose-600">{campaignError}</p>}
        {!campaignLoading && !campaignError && campaigns.length === 0 && <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500 leading-6">هنوز برنامه تبلیغاتی نساخته‌ای. برنامه (کمپین) یعنی یک تبلیغ زمان‌دار؛ مثلاً بنری که مدتی نشان داده می‌شود. از کادر پایین اسمش را بنویس و «ساختن» را بزن.</p>}
        {campaigns.map((campaign) => {
          const kind = { banner: 'بنر', link: 'لینک', widget: 'پیشنهاد ویژه' }[campaign.type];
          const expired = campaign.type === 'widget' && widgetEndsAt <= Date.now();
          const status = expired ? 'پایان‌یافته' : { active: 'فعال', paused: 'متوقف', archived: 'بایگانی‌شده', draft: 'پیش‌نویس' }[campaign.status];
          const canChangeStatus = campaign.type !== 'widget' && (campaign.status === 'active' || campaign.status === 'paused');
          const nextStatus = campaign.status === 'active' ? 'paused' : 'active';
          return <div key={campaign.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-xs">
            <div><strong>{campaign.name}</strong><span className="mr-2 text-[10px] text-slate-500">{kind} · {status}</span></div>
            {canChangeStatus && <button type="button" className={`rounded-xl px-2 py-1 text-[10px] ${nextStatus === 'paused' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`} onClick={() => {
              void storeApi.setSellerCampaignStatus(currentStore.slug, campaign.id, nextStatus)
                .then(() => setCampaigns(items => items.map(item => item.id === campaign.id ? { ...item, status: nextStatus } : item)))
                .catch(cause => error(cause instanceof Error ? cause.message : 'تغییر وضعیت برنامه انجام نشد.'));
            }}>{nextStatus === 'paused' ? 'متوقف کن' : 'دوباره فعال کن'}</button>}
          </div>;
        })}
        <div className="grid gap-2 border-t border-slate-100 pt-2 sm:grid-cols-[1fr_auto_auto]"><label><input aria-label="نام برنامه تبلیغاتی" value={newCampaignName} onChange={(event) => setNewCampaignName(event.target.value)} placeholder="اسم برنامه، مثلاً: بنر اینستاگرام" className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2 text-xs" /><ContentCounter value={newCampaignName} limit={limits.bannerTitle} /></label><select aria-label="نوع برنامه تبلیغاتی" value={newCampaignType} onChange={(event) => setNewCampaignType(event.target.value as 'banner'|'link')} className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-xs"><option value="banner">بنر</option><option value="link">لینک</option></select><button type="button" disabled={creatingCampaign} onClick={createCampaign} className="rounded-xl bg-brand-deep px-3 py-2 text-xs font-bold text-white disabled:opacity-50">ساختن</button></div>
      </section>
      <div className="space-y-3">
        {/* Widget A: شگفت‌انگیز سراسری (Central Amazing Deals) */}
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200/90 shadow-2xs space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-rose-500"  strokeWidth={1.5}/>
              <div>
                <span className="text-xs font-bold text-slate-800 block">پیشنهادهای ویژه همه فروشگاه‌ها</span>
                <span className="text-[10px] text-slate-400">تخفیف‌هایی که پلتفرم برای همه فروشگاه‌ها گذاشته است</span>
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="پیشنهادهای ویژه همه فروشگاه‌ها" checked={isCentralDealsActive}
              disabled={savingWidget} onChange={() => void toggleWidget('dealsSlider')}
              className="w-4 h-4 accent-brand-deep cursor-pointer"
            />
          </div>

          {isCentralDealsActive && <SellerCentralDeals key={currentStore.id} />}
        </div>

        {/* Widget C: پرفروش‌ترین‌ها (Best Sellers) */}
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200/90 shadow-2xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-600"  strokeWidth={1.5}/>
            <div>
              <span className="text-xs font-bold text-slate-800 block">پرفروش‌ترین کالاهای همه فروشگاه‌ها</span>
              <span className="text-[10px] text-slate-400 block mt-0.5">
                خودکار از روی {toPersianDigits(bestSellersCount)} کالایی ساخته می‌شود که در همه فروشگاه‌ها بیشتر از همه سفارش گرفته‌اند
              </span>
            </div>
          </div>
          <span className="text-[9px] bg-emerald-50 text-emerald-700 font-bold px-2 py-0.5 rounded-full border border-emerald-200">
            خودکار
          </span>
        </div>
      </div>

      <details className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-xl text-base font-extrabold text-slate-900 focus-visible:ring-2 focus-visible:ring-brand">
          <MousePointerClick aria-hidden="true" className="size-5 shrink-0 text-brand-deep" />
          عملکرد تبلیغات
          <ChevronDown aria-hidden="true" className="ms-auto size-5 shrink-0 text-brand-deep group-open:rotate-180" />
        </summary>
        <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
          <p className="text-sm leading-6 text-slate-600">{hasAnalytics ? 'آمار براساس کلیک‌های واقعی روی تبلیغ‌هاست.' : 'هنوز کسی روی تبلیغ‌هایت کلیک نکرده است.'}</p>
          <dl className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-600">تعداد کلیک‌ها</dt><dd className="mt-1 text-sm font-extrabold text-slate-900">{toPersianDigits(validClicksCount)}</dd></div>
            <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-600">هزینه هر کلیک</dt><dd className="mt-1 text-sm font-extrabold text-slate-900">هنوز تعیین نشده</dd></div>
            <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-600">درآمد از تبلیغات</dt><dd className="mt-1 text-sm font-extrabold text-slate-900">هنوز گزارشی نیست</dd></div>
          </dl>
          <button type="button" onClick={() => setShowStatsModal(true)} className="min-h-11 rounded-xl border border-brand-border px-3 text-xs font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">دیدن گزارش کامل کلیک‌ها</button>
        </div>
      </details>

      <AdCampaignStatsModal
        isOpen={showStatsModal}
        campaign={{ name: 'گزارش تبلیغات فروشگاه', views: toPersianDigits(analytics.impressions), clicks: toPersianDigits(validClicksCount), ctr: analytics.ctr }}
        onClose={() => setShowStatsModal(false)}
      />
    </div>
  );
};
