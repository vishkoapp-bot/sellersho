import React, { useEffect, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { SellerStorefrontHeader } from './SellerStorefrontHeader';
import { SellerStorefrontHero } from './SellerStorefrontHero';
import { SellerStorefrontCategories } from './SellerStorefrontCategories';
import { SellerStorefrontProductGrid } from './SellerStorefrontProductGrid';
import { SellerStorefrontAbout } from './SellerStorefrontAbout';
import { SellerStorefrontFooter } from './SellerStorefrontFooter';
import { ProductCard } from '../ProductCard';
import { SpecialDealsSlider } from '../SpecialDealsSlider';
import { Search, Home, Info, PackageSearch, X } from 'lucide-react';
import { storeApi } from '../../services/storeApi';
import { catalogApi } from '../../services/catalogApi';
import { StorefrontTemplate, TemplateFallback, isKnownTemplateId, resolveTemplateAccent } from './templates/TemplateRegistry';
import { resolveTemplateConfig, templateCustom } from './templates/templateTypes';
import { publicStoreText, storeDisplayName } from './templates/templateContent';
import { StorefrontLinks } from './StorefrontLinks';
import { useContentPolicy } from '../../services/contentPolicy';
import type { TemplateConfig } from './templates/templateTypes';
import { StorefrontWidgetProducts } from './templates/StoreSections';
import { useStorefrontProducts } from './useStorefrontProducts';
import { productCanBePurchased } from '../../utils/productPurchase';
import { CENTRAL_SHOP_PATH, PLATFORM_HOSTNAME } from '../../utils/platformHost';
import { sellerSectionHref } from '../seller/SellerNavigation';

interface Props {
  onBackToCustomerSite?: () => void;
}

const widgetFilters = { widgetProductsOnly: true, inStockOnly: true, limit: 100 };
const stockCheck = { inStockOnly: true, limit: 1 };

// crypto.randomUUID exists only in secure contexts (HTTPS/localhost); the live and preview origins are plain HTTP, so fall back instead of throwing. Uniqueness is all the call sites need.
const newUuid = (): string => {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* fall through to the fallback */ }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
};

export const SellerStorefrontView: React.FC<Props> = ({ onBackToCustomerSite }) => {
  const { currentStore, products: centralProducts, categories, searchQuery, setSearchQuery, setIsTrackingModalOpen, sellerSession } = useStore();
  const { faqItems } = useContentPolicy();

  // Editorial sections use the unfiltered assortment and its store prices.
  // The catalogue switches to a separate paged feed when a filter is active.
  const storeSlug = currentStore.ownerType === 'dropshipper' ? currentStore.slug : undefined;
  const widget = currentStore.sellerDealsWidgetConfig;
  const widgetDeadline = Date.parse(widget?.endsAt ?? '');
  const [expiredDeadline, setExpiredDeadline] = useState<number>();
  const widgetExpired = widgetDeadline <= Date.now() || widgetDeadline === expiredDeadline;
  useEffect(() => {
    const delay = widgetDeadline - Date.now();
    if (!(delay > 0 && delay < 2_147_483_647)) return;
    const timer = window.setTimeout(() => setExpiredDeadline(widgetDeadline), delay + 1);
    return () => window.clearTimeout(timer);
  }, [widgetDeadline]);
  const productsFeed = useStorefrontProducts(storeSlug, undefined, widgetExpired ? widget?.endsAt : undefined);
  const firstPageHasBuyable = productsFeed.items.some(productCanBePurchased);
  const stockFeed = useStorefrontProducts(storeSlug && !productsFeed.loading && productsFeed.total > 0 && !firstPageHasBuyable
    ? storeSlug : undefined, stockCheck);
  const emptyStore = Boolean(storeSlug && !productsFeed.loading && !productsFeed.error
    && (productsFeed.total === 0 || (!firstPageHasBuyable && !stockFeed.loading && !stockFeed.error && stockFeed.total === 0)));
  const widgetFeed = useStorefrontProducts(widget?.productIds?.length && !widgetExpired ? storeSlug : undefined, widgetFilters, widget?.endsAt);
  const [categoryFeed, setCategoryFeed] = useState<{ slug: string; slugs: string[] } | null>(null);
  useEffect(() => {
    if (!storeSlug) return;
    const controller = new AbortController();
    catalogApi.getStoreCategorySlugs(storeSlug, { publicStorefront: true, signal: controller.signal })
      .then(slugs => { if (!controller.signal.aborted) setCategoryFeed({ slug: storeSlug, slugs }); })
      .catch(() => { if (!controller.signal.aborted) setCategoryFeed(null); });
    return () => controller.abort();
  }, [storeSlug]);
  const products = currentStore.ownerType === 'dropshipper' ? productsFeed.items : centralProducts;
  const [templateId, setTemplateId] = useState<string | null>(null);
  // ISO-E: the store this templateId was resolved FOR. A plain
  // templateId state survives SPA navigation, so store B's first
  // paint would otherwise render store A's template/accent until
  // the effect re-ran. Rendering only uses templateId when its
  // owner is the current store (see resolvedTemplateId below).
  const [templateStoreId, setTemplateStoreId] = useState<string | null>(null);
  const [templateConfig, setTemplateConfig] = useState<TemplateConfig>({});
  // FIX3 (step-zero decision): template resolution. The public store
  // response now carries the store's templateId, templateConfig
  // (presentation keys only) and logo (see team05PublicStoreView):
  // live's own storefront fetches the store by slug with NO auth and
  // renders H4[templateId] ?? Modern, and the template catalogue is
  // public, so the configured template is public presentation, not
  // owner-private data. A public visitor therefore sees the store's
  // configured template (no more silent Modern fallback for public).
  // The authenticated seller template API remains only as a fallback
  // for the owner's own preview when the public response has no
  // templateId yet. Absent templateId still means tpl-modern-1, the
  // live default (jv). An unknown templateId renders the status page
  // (TemplateFallback), never a silent fallback to another template.
  useEffect(() => {
    // ISO-E: owner-track every resolution, and cancel the in-flight
    // seller-template fetch when the store changes, so a slow
    // response for store A can never install A's template on B.
    const storeId = currentStore.id;
    if (currentStore.templateId) {
      setTemplateId(currentStore.templateId);
      setTemplateStoreId(storeId);
      setTemplateConfig((currentStore.templateConfig || {}) as TemplateConfig);
      return;
    }
    if (sellerSession?.storeId === currentStore.id && currentStore.slug) {
      let cancelled = false;
      storeApi.getSellerStoreTemplate(currentStore.slug)
        .then((res) => {
          if (cancelled) return;
          setTemplateId(res.templateId || 'tpl-modern-1');
          setTemplateStoreId(storeId);
          setTemplateConfig((res.templateConfig || {}) as TemplateConfig);
        })
        .catch(() => { if (!cancelled) { setTemplateId('tpl-modern-1'); setTemplateStoreId(storeId); } });
      return () => { cancelled = true; };
    }
    setTemplateId('tpl-modern-1');
    setTemplateStoreId(storeId);
  }, [currentStore.id, currentStore.slug, currentStore.templateId, currentStore.templateConfig, sellerSession?.storeId]);
  const [activeTab, setActiveTab] = useState<'home' | 'about'>('home');
  // The storefront footer's «درباره ما» points at the store's OWN
  // about: template layouts render it as a page section and the
  // footer scrolls to it directly; this fallback layout keeps the
  // about behind the tab above, so the footer dispatches this event
  // and the view selects the tab itself.
  useEffect(() => {
    const showAbout = () => {
      setActiveTab('about');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('selersho:storefront-about', showAbout);
    return () => window.removeEventListener('selersho:storefront-about', showAbout);
  }, []);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [publicWidget, setPublicWidget] = useState<{ id: string; name: string; productIds: string[] } | null>(null);
  // Owner preview resolves builderConfig.widgets from the panel
  // session; real visitors carry no builderConfig, so fall back to
  // the public DTO's widgets-only subset (builderWidgets) before
  // defaulting every toggle to on.
  const builderWidgets = currentStore.builderConfig?.widgets || currentStore.builderWidgets || {
    heroBanner: true,
    dealsSlider: true,
    categoriesGrid: true,
    storeDealsWidget: true,
    trustBar: true,
  };
  useEffect(() => {
    // ISO-E: clear the previous store's widget FIRST (it used to
    // linger on store B until B's fetch resolved, and forever when
    // B's fetch failed), and ignore a stale response for store A.
    setPublicWidget(null);
    if (!currentStore.slug || !builderWidgets.storeDealsWidget) return;
    let cancelled = false;
    storeApi.getPublicSellerCampaigns(currentStore.slug).then((campaigns) => {
      if (cancelled) return;
      const widget = campaigns.find((campaign) => campaign.type === 'widget');
      if (widget) { setPublicWidget({ id: widget.id, name: widget.name, productIds: widget.productIds }); storeApi.recordSellerAdEvent(widget.id, 'impression', newUuid()).catch(() => undefined); }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [currentStore.slug, builderWidgets.storeDealsWidget]);

  // Storefront Guard: If store doesn't exist or is invalid
  if (!currentStore || !currentStore.id) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-slate-50 min-h-[480px] space-y-3.5">
        <div className="w-16 h-16 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shadow-xs">
          <PackageSearch className="w-8 h-8"  strokeWidth={1.5}/>
        </div>
        <div>
          <h2 className="text-sm font-bold text-slate-900">ویترین فروشگاه در دسترس نیست</h2>
          <p className="text-xs text-slate-500 mt-1 max-w-[280px]">
            نشانی فروشگاه نامعتبر است یا در حال حاضر توسط مدیریت فروشگاه موقتاً غیرفعال شده است. لطفاً بعداً مراجعه فرمایید.
          </p>
        </div>
      </div>
    );
  }

  // FIX3: when a template is resolved, the template component
  // renders the storefront (with the existing about/footer
  // sections below it, placement unchanged). An unknown templateId
  // renders the status page, not another template and not the builder
  // layout. The source builder layout below is the fallback only while
  // no template id has been resolved at all (loading state).
  // ISO-E: only a template resolved for THIS store may render; any
  // other value means "not resolved yet" (builder loading layout).
  const resolvedTemplateId = templateStoreId === currentStore.id ? templateId : null;
  if (emptyStore && (!resolvedTemplateId || isKnownTemplateId(resolvedTemplateId))) {
    const isOwner = sellerSession?.storeId === currentStore.id;
    const shopHref = new URL(CENTRAL_SHOP_PATH, location.hostname === PLATFORM_HOSTNAME || location.hostname === 'localhost' || location.hostname === '127.0.0.1'
      ? location.origin : 'https://' + PLATFORM_HOSTNAME).href;
    return (
      <div className="flex flex-1 flex-col bg-white" dir="rtl">
        <main className="mx-auto grid w-full max-w-xl flex-1 content-center justify-items-center gap-3 px-5 py-16 text-center">
          <div className="grid size-14 place-items-center rounded-2xl bg-brand-soft text-brand-deep"><PackageSearch size={24} aria-hidden="true" /></div>
          <p className="text-sm font-bold text-slate-600">{storeDisplayName(currentStore)}</p>
          <h1 className="text-2xl font-black leading-10 text-brand-deep">فروشگاه در حال آماده‌سازی است</h1>
          <p className="max-w-sm text-sm leading-7 text-slate-700">به‌زودی می‌توانی کالاهای این فروشگاه را اینجا ببینی.</p>
          <a className="mt-1 inline-flex min-h-11 items-center rounded-xl bg-brand-deep px-4 text-sm font-bold text-white" href={shopHref}>رفتن به فروشگاه سلرشو</a>
          {isOwner && <a className="inline-flex min-h-11 items-center px-3 text-sm font-bold text-brand-deep underline"
            href={sellerSectionHref('catalog', undefined, currentStore.id)}>انتخاب کالای موجود برای ویترین</a>}
        </main>
      </div>
    );
  }
  if (resolvedTemplateId) {
    const known = isKnownTemplateId(resolvedTemplateId);
    const config = resolveTemplateConfig(resolvedTemplateId, templateConfig);
    const categorySlugs = categoryFeed && categoryFeed.slug === storeSlug ? categoryFeed.slugs : undefined;
    return (
      <StorefrontLinks store={currentStore} config={config} products={products} categorySlugs={categorySlugs}
        widgetProducts={widgetFeed.items} faqItems={faqItems}>
      <div className="flex-1 flex flex-col bg-white">
        <SellerStorefrontHeader onOpenSearch={() => setIsSearchOpen(true)}
          variant={known ? 'themed' : 'modern'} navigationProducts={products} />
        {known ? (
          <StorefrontWidgetProducts.Provider value={widgetFeed.items}>
            <StorefrontTemplate key={currentStore.id} templateId={resolvedTemplateId} store={currentStore}
              products={products} categories={categories}
              accentColor={resolveTemplateAccent(resolvedTemplateId, config.accentColor)}
              config={config}
              productFeed={storeSlug ? {
                ...productsFeed, store: currentStore,
                categorySlugs,
                categoryLabels: Object.fromEntries((templateCustom(config).categoryOverrides ?? [])
                  .flatMap(category => category.label || category.name ? [[category.slug, (category.label || category.name)!]] : [])),
              } : undefined} />
          </StorefrontWidgetProducts.Provider>
        ) : <TemplateFallback templateId={resolvedTemplateId} />}
        <SellerStorefrontFooter variant={known ? 'themed' : 'modern'} storeProducts={products} />
      </div>
      </StorefrontLinks>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-white">
      {/* 1. Branded Header */}
      <SellerStorefrontHeader onOpenSearch={() => setIsSearchOpen(true)} />

      {/* Search Overlay Drawer */}
      {isSearchOpen && (
        <div className="bg-slate-50 border-b border-slate-200 p-3 flex items-center gap-2 animate-in fade-in duration-200">
          <div className="relative flex-1 flex items-center bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 shadow-2xs">
            <Search className="w-4 h-4 text-slate-400 shrink-0 ml-1.5"  strokeWidth={1.5}/>
            <input
              type="text"
              autoFocus
              placeholder="جستجوی محصول در این فروشگاه..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full text-xs text-slate-800 placeholder-slate-400 focus:outline-hidden"
            />
          </div>
          <button
            onClick={() => {
              setIsSearchOpen(false);
              setSearchQuery('');
            }}
            className="p-1.5 rounded-xl hover:bg-slate-200 text-slate-500"
          >
            <X className="w-5 h-5"  strokeWidth={1.5}/>
          </button>
        </div>
      )}

      {/* 2. Secondary Navigation Tabs */}
      <div className="bg-slate-50 border-b border-slate-200/80 px-3 py-1.5 flex items-center justify-around text-xs font-bold text-slate-600 select-none">
        <button
          onClick={() => setActiveTab('home')}
          className={`flex items-center gap-1 py-1 px-3 rounded-lg transition-all ${
            activeTab === 'home' ? 'bg-[#007dfa] text-white shadow-2xs' : 'hover:text-blue-600'
          }`}
        >
          <Home className="w-3.5 h-3.5"  strokeWidth={1.5}/>
          <span>ویترین خانه</span>
        </button>

        <button
          onClick={() => setActiveTab('about')}
          className={`flex items-center gap-1 py-1 px-3 rounded-lg transition-all ${
            activeTab === 'about' ? 'bg-[#007dfa] text-white shadow-2xs' : 'hover:text-blue-600'
          }`}
        >
          <Info className="w-3.5 h-3.5"  strokeWidth={1.5}/>
          <span>درباره فروشگاه</span>
        </button>

        <button
          onClick={() => setIsTrackingModalOpen(true)}
          className="flex items-center gap-1 py-1 px-3 rounded-lg text-slate-600 hover:text-blue-600"
        >
          <PackageSearch className="w-3.5 h-3.5 text-blue-600"  strokeWidth={1.5}/>
          <span>پیگیری خرید</span>
        </button>
      </div>

      {/* 3. Main Storefront Body */}
      <main className="flex-1 space-y-2">
        {activeTab === 'home' && (
          <>
            {builderWidgets.heroBanner && <SellerStorefrontHero />}
            {builderWidgets.categoriesGrid && <SellerStorefrontCategories />}
            {builderWidgets.dealsSlider && <SpecialDealsSlider products={products} storeBrand={{ name: storeDisplayName(currentStore), accentColor: resolveTemplateAccent(currentStore.templateId || 'tpl-modern-1', templateConfig.accentColor) }} />}
            {builderWidgets.storeDealsWidget && publicWidget && widgetFeed.items.length > 0 && (
              <div className="mx-3.5 my-2 p-3 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-2xl text-white flex items-center justify-between shadow-xs">
                <div>
                  <span className="text-[10px] bg-white/20 px-2 py-0.5 rounded-full font-bold">پیشنهاد شگفت‌انگیز ویترین</span>
                  <h4 className="text-xs font-black mt-1">{publicStoreText(publicWidget.name)}</h4>
                </div>
                <span className="text-[11px] font-bold bg-white text-blue-700 px-2.5 py-1 rounded-xl">مشاهده تخفیف‌ها</span>
              </div>
            )}
            {builderWidgets.storeDealsWidget && publicWidget && widgetFeed.items.length > 0 && <section className="mx-3.5 grid grid-cols-2 gap-2" aria-label="کالاهای منتخب ویجت">
              {widgetFeed.items.map(product => <ProductCard key={product.id} product={product} />)}
            </section>}
            <SellerStorefrontProductGrid products={products} hasMore={productsFeed.hasMore} onLoadMore={productsFeed.loadMore} loadingMore={productsFeed.loadingMore} />
          </>
        )}

        {activeTab === 'about' && <SellerStorefrontAbout products={products} />}
      </main>

      {/* 4. Branded Footer */}
      <SellerStorefrontFooter storeProducts={products} />
    </div>
  );
};
