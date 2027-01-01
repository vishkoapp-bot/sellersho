import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { Store, Product, Category } from '../../../types';
import { TemplateProductGrid } from './TemplateProductGrid';
import { ProductCard } from '../../ProductCard';
import {
  sectionEnabled,
  templateCustom,
  bannersOf,
  customText,
  customCount,
} from './templateTypes';
import type { TemplateConfig, TemplateCategoryOverride } from './templateTypes';
import { toPersianDigits } from '../../../utils/formatters';
import { automaticStoreAbout, publicStoreText, storeDisplayName } from './templateContent';
import { StorefrontLink, StorefrontLinkContext } from '../StorefrontLinks';
import { StoreTrustBadges } from '../StoreTrustBadges';
import { VerifiedStoreReviews } from '../VerifiedStoreReviews';
import { useStore } from '../../../context/StoreContext';
import { followStoreLink } from '../../../utils/followStoreLink';

// FIX3 — shared storefront section components, rebuilt from live
// behaviour (live tpl-* chunk evidence), not copied live code.
// Every section is self-hiding: disabled in config OR without data
// renders nothing, so stores without configured slides/banners never
// show empty shells. No section here reads pricing, settlement,
// discount, auth or admin state; deals are derived from the product
// list the storefront already renders (discountPercent / specialDeal
// flags on the catalogue product), and timed deals from the store's
// already-public deals widget config.

export const SectionTitle: React.FC<{ children: React.ReactNode; accentColor?: string }> = ({
  children,
  accentColor,
}) => (
  <div className="flex items-center gap-2.5">
    <span className="h-5 w-1.5 rounded-full shadow-sm" style={{ backgroundColor: accentColor || '#5d44f8' }} />
    <h2 className="showcase-section-heading text-base font-black text-slate-900">{children}</h2>
    <span className="h-px flex-1 bg-slate-200/80" />
  </div>
);

// --- Category helpers ----------------------------------------------
export interface CategoryGroup {
  slug: string;
  title: string;
  image: string;
  gradient: string;
  count: number;
  products: Product[];
}

export function groupProductsByCategory(
  products: Product[],
  categories: Category[] | undefined,
  overrides?: TemplateCategoryOverride[],
): CategoryGroup[] {
  const bySlug = new Map<string, Product[]>();
  products.forEach((p) => {
    const slug = (p.category || '').trim();
    if (!slug) return;
    const list = bySlug.get(slug) || [];
    list.push(p);
    bySlug.set(slug, list);
  });
  const groups: CategoryGroup[] = [];
  bySlug.forEach((list, slug) => {
    const cat = (categories || []).find((c) => c.slug === slug);
    const override = (overrides || []).find((o) => o.slug === slug);
    groups.push({
      slug,
      title: override?.label || override?.name || cat?.title || slug,
      image: override?.image || cat?.image || '',
      gradient: cat?.gradient || 'from-slate-50 to-blue-50',
      count: list.length,
      products: list,
    });
  });
  groups.sort((a, b) => b.count - a.count);
  return groups;
}

const CategoryThumb: React.FC<{ group: CategoryGroup }> = ({ group }) => (
  <div className={`flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br ${group.gradient} shadow-md ring-1 ring-slate-900/5 transition duration-300 group-hover:scale-105 group-hover:shadow-lg`}>
    {group.image ? (
      <img src={group.image} alt="" width={64} height={64} className="h-full w-full object-cover" loading="lazy" />
    ) : (
      <span className="text-lg font-black text-slate-500">{group.title.slice(0, 1)}</span>
    )}
  </div>
);

// A7: shared category-tile selection for CategoryRail, CategoryCards
// and ModernTemplate's CategoryMosaic. Clicking a tile filters the
// products floor in place (the grid already honours selectedCategory);
// clicking the selected tile again restores all products, matching
// the legacy SellerStorefrontCategories behaviour. If the owner wants
// tile-click to navigate to a dedicated category page instead, that is
// a different behaviour — in-place filtering is what the grid and the
// legacy tiles implement.
const useStoreCategorySelect = () => {
  const { selectedCategory, setSelectedCategory, clearCatalogBrand, setSearchQuery } = useStore();
  const selectCategory = (slug: string, ownerDocument: Document) => {
    clearCatalogBrand();
    setSearchQuery('');
    setSelectedCategory(selectedCategory === slug ? 'all' : slug);
    ownerDocument.getElementById('products')?.scrollIntoView({ block: 'start' });
  };
  return { selectedCategory, selectCategory };
};

export function StorefrontCategoryLink({ slug, children, ...props }: Omit<React.ComponentProps<'a'>, 'href' | 'onClick'> & { slug: string }) {
  const { selectedCategory, selectCategory } = useStoreCategorySelect();
  return <a {...props} href="#products" aria-current={selectedCategory === slug ? 'true' : undefined}
    onClick={event => followStoreLink(event, () => selectCategory(slug, event.currentTarget.ownerDocument))}>{children}</a>;
}

export function StorefrontBrandLink({ brand, children, ...props }: Omit<React.ComponentProps<'a'>, 'href' | 'onClick'> & { brand: string }) {
  const { openCatalogBrand } = useStore();
  return <a {...props} href="#products" onClick={event => followStoreLink(event, () => openCatalogBrand(brand))}>{children}</a>;
}

// --- Category rail (live categoryRails: most-product categories) ---
export const CategoryRail: React.FC<{
  products: Product[];
  categories?: Category[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ products, categories, config, accentColor }) => {
  const custom = templateCustom(config);
  const groups = useMemo(
    () => groupProductsByCategory(products, categories, custom.categoryOverrides),
    [products, categories, config],
  );
  if (!sectionEnabled(config, 'categoryRail') || groups.length === 0) return null;
  const maxRails = customCount(config, 'categoryRailsMax', 3);
  const perRail = customCount(config, 'categoryRailsCount', 8);
  const rails = groups.slice(0, maxRails);
  const title = customText(config, 'categoriesTitle', 'دسته‌بندی‌ها'); // live Digikala + Electronic render default
  return (
    <section id="categoryRail" data-testid="store-category-rail" aria-label="دسته‌بندی‌ها" className="space-y-5">
      <SectionTitle accentColor={accentColor}>{title}</SectionTitle>
      {rails.map((group) => (
        <div key={group.slug} className="group space-y-3">
          <StorefrontCategoryLink slug={group.slug}
            className="flex cursor-pointer items-center gap-3 px-1"
          >
            <CategoryThumb group={group} />
            <div>
              <p className="text-sm font-black text-slate-900">{group.title}</p>
              <p className="mt-0.5 text-xs text-slate-500">{toPersianDigits(group.count)} کالا</p>
            </div>
          </StorefrontCategoryLink>
          <div className="flex gap-3 overflow-x-auto pb-1.5 no-scrollbar">
            {group.products.slice(0, perRail).map((p) => (
              <div key={p.id} className="w-[160px] shrink-0 lg:w-[180px]">
                <ProductCard product={p} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
};

// --- Category cards grid (Fashion's categories block: no rails) ----
export const CategoryCards: React.FC<{
  products: Product[];
  categories?: Category[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ products, categories, config, accentColor }) => {
  const custom = templateCustom(config);
  const groups = useMemo(
    () => groupProductsByCategory(products, categories, custom.categoryOverrides),
    [products, categories, config],
  );
  if (!sectionEnabled(config, 'categoryRail') || groups.length === 0) return null;
  const limit = customCount(config, 'categoriesCount', 8);
  const title = customText(config, 'categoriesTitle', 'دسته‌بندی‌ها');
  return (
    <section data-testid="store-category-cards" aria-label="دسته‌بندی‌ها" className="space-y-4">
      <SectionTitle accentColor={accentColor}>{title}</SectionTitle>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        {groups.slice(0, limit).map((group) => (
          <StorefrontCategoryLink slug={group.slug}
            key={group.slug}
            className="group flex cursor-pointer flex-col items-center gap-2 text-center"
          >
            <CategoryThumb group={group} />
            <span className="w-full truncate text-xs font-extrabold text-slate-800">{group.title}</span>
            <span className="text-[11px] text-slate-500">{toPersianDigits(group.count)} کالا</span>
          </StorefrontCategoryLink>
        ))}
      </div>
    </section>
  );
};

// --- Banners (live banners: seller-configured, self-hide) ----------
export const BannerRow: React.FC<{ config: TemplateConfig }> = ({ config }) => {
  const banners = bannersOf(config);
  if (!sectionEnabled(config, 'banners') || banners.length === 0) return null;
  return (
    <section id="banners" data-testid="store-banners" className="grid grid-cols-2 gap-3">
      {banners.map((b, i) => {
        const tile = (
          <div className="group relative overflow-hidden rounded-3xl shadow-sm ring-1 ring-slate-900/5">
            <img src={b.image} alt={b.title || ''} className="h-32 w-full object-cover transition duration-500 group-hover:scale-105 lg:h-44" loading="lazy" />
            {b.title ? (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent p-3 pt-10">
                <p className="text-sm font-black text-white drop-shadow">{b.title}</p>
              </div>
            ) : null}
          </div>
        );
        return (
          <div key={`${b.image}-${i}`}>
            <StorefrontLink to={b.link} label={b.title || 'مشاهدهٔ بنر'} className="block">{tile}</StorefrontLink>
          </div>
        );
      })}
    </section>
  );
};

// --- Deals (live deals: discounted products of this store) ---------
export function discountedProducts(products: Product[]): Product[] {
  return products
    .filter((p) => p.discountPercent > 0 || p.specialDeal)
    .sort((a, b) => b.discountPercent - a.discountPercent);
}

export const DealsSection: React.FC<{
  products: Product[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ products, config, accentColor }) => {
  if (!sectionEnabled(config, 'deals')) return null;
  const deals = discountedProducts(products).slice(0, customCount(config, 'dealsCount', 10));
  if (deals.length === 0) return null;
  const title = customText(config, 'dealsTitle', 'پیشنهاد شگفت‌انگیز'); // live Digikala + Electronic render default
  return (
    <section id="deals" data-testid="store-deals" className="space-y-4">
      <SectionTitle accentColor={accentColor}>{title}</SectionTitle>
      <TemplateProductGrid products={deals} columnsClass="grid-cols-2 lg:grid-cols-4" />
    </section>
  );
};

// Campaign compare-at wiring: when the API payload for a widget
// product carries a regular price (originalPrice) above the campaign
// selling price but no positive discountPercent, derive the percent
// so ProductCard renders the regular price struck through next to the
// campaign price. Products already carrying a percent pass untouched.
const withCampaignCompareAt = (p: Product): Product =>
  p.originalPrice > p.price && !(p.discountPercent > 0)
    ? { ...p, discountPercent: Math.round((1 - p.price / p.originalPrice) * 100) }
    : p;

export const StorefrontWidgetProducts = createContext<Product[] | null>(null);

// --- Timed deals (live timedDeals: public deals widget + countdown) -
export const TimedDealsSection: React.FC<{
  store: Store;
  products: Product[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ store, products, config, accentColor }) => {
  const widgetProducts = useContext(StorefrontWidgetProducts) ?? products;
  const widget = store.sellerDealsWidgetConfig;
  const endsAt = widget?.endsAt ? Date.parse(widget.endsAt) : NaN;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (Number.isNaN(endsAt)) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [endsAt]);
  if (!sectionEnabled(config, 'timedDeals') || !widget) return null;
  const items = widgetProducts.filter((p) => Array.isArray(widget.productIds) && widget.productIds.includes(p.id)).map(withCampaignCompareAt);
  if (items.length === 0) return null;
  // An expired timed offer hides itself (live countdown behaviour).
  if (widget.endsAt && (!Number.isFinite(endsAt) || endsAt <= now)) return null;
  let countdown: string | null = null;
  if (!Number.isNaN(endsAt)) {
    const total = Math.max(0, Math.floor((endsAt - now) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    countdown = `${toPersianDigits(String(h).padStart(2, '0'))}:${toPersianDigits(String(m).padStart(2, '0'))}:${toPersianDigits(String(s).padStart(2, '0'))}`;
  }
  return (
    <section id="timedDeals" data-testid="store-timed-deals" className="space-y-4 rounded-3xl border border-slate-200/60 bg-gradient-to-b from-slate-50 to-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <SectionTitle accentColor={accentColor}>{templateCustom(config).timedTitle || publicStoreText(widget.title) || 'پیشنهاد زمان‌دار'}</SectionTitle>
        {countdown ? (
          <span className="rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-black text-white shadow-sm" dir="ltr">
            {countdown}
          </span>
        ) : null}
      </div>
      <TemplateProductGrid products={items} columnsClass="grid-cols-2 lg:grid-cols-4" />
    </section>
  );
};

// --- Brands rail (live brands: distinct real brands of the store) ----
export const BrandsRail: React.FC<{
  products: Product[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ products, config, accentColor }) => {
  if (!sectionEnabled(config, 'brands')) return null;
  const brands: string[] = [];
  products.forEach((p) => {
    const name = (p.brand || '').trim();
    if (name && !brands.includes(name)) brands.push(name);
  });
  if (brands.length === 0) return null;
  return (
    <section data-testid="store-brands" className="space-y-4">
      <SectionTitle accentColor={accentColor}>{customText(config, 'brandsTitle', 'برندها')}</SectionTitle>
      <div className="flex gap-3 overflow-x-auto pb-1.5 no-scrollbar">
        {brands.map((brand) => (
          <StorefrontBrandLink brand={brand}
            key={brand}
            className="flex shrink-0 items-center gap-2.5 rounded-2xl border border-slate-200/60 bg-white px-3.5 py-2.5 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-md"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-xs font-black text-slate-600 ring-1 ring-slate-900/5">
              {brand.slice(0, 2)}
            </span>
            <span className="text-xs font-bold text-slate-800">{brand}</span>
          </StorefrontBrandLink>
        ))}
      </div>
    </section>
  );
};

// --- Featured / bestsellers -----------------------------------------
export const FeaturedSection: React.FC<{
  products: Product[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ products, config, accentColor }) => {
  if (!sectionEnabled(config, 'featured')) return null;
  const featured = products.filter((p) => p.featured).slice(0, customCount(config, 'featuredCount', 10));
  if (featured.length === 0) return null;
  const title = customText(config, 'featuredTitle', 'کالاهای منتخب');
  return (
    <section id="featured" data-testid="store-featured" className="space-y-4">
      <SectionTitle accentColor={accentColor}>{title}</SectionTitle>
      <TemplateProductGrid products={featured} columnsClass="grid-cols-2 lg:grid-cols-4" />
    </section>
  );
};

export const BestsellersSection: React.FC<{
  products: Product[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ products, config, accentColor }) => {
  if (!sectionEnabled(config, 'bestsellers')) return null;
  const best = [...products]
    .sort((a, b) => (b.salesCount || 0) - (a.salesCount || 0))
    .slice(0, customCount(config, 'bestsellersCount', 10));
  if (best.length === 0 || best.every((p) => (p.salesCount || 0) <= 0)) return null;
  const title = customText(config, 'bestSellersTitle', 'پرفروش‌ترین‌ها');
  return (
    <section id="bestsellers" data-testid="store-bestsellers" className="space-y-4">
      <SectionTitle accentColor={accentColor}>{title}</SectionTitle>
      <div className="flex gap-3 overflow-x-auto pb-1.5 no-scrollbar">
        {best.map((p) => (
          <div key={p.id} className="w-[160px] shrink-0 lg:w-[180px]">
            <ProductCard product={p} />
          </div>
        ))}
      </div>
    </section>
  );
};


export function TrustStripSection({ store, config }: { store: Store; config: TemplateConfig }) {
  return sectionEnabled(config, 'trustStrip') ? <StoreTrustBadges storeId={store.id} /> : null;
}

export const DiscountedSection: React.FC<{
  products: Product[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ products, config, accentColor }) => {
  if (!sectionEnabled(config, 'discounted')) return null;
  const items = discountedProducts(products).slice(0, customCount(config, 'discountedCount', 10));
  if (items.length === 0) return null;
  return (
    <section id="discounted" data-testid="store-discounted" className="space-y-4">
      <SectionTitle accentColor={accentColor}>{customText(config, 'discountedTitle', 'کالاهای تخفیف‌دار')}</SectionTitle>
      <TemplateProductGrid products={items} columnsClass="grid-cols-2 lg:grid-cols-4" />
    </section>
  );
};

export function AboutSection({ store, products, categories, config, accentColor }: {
  store: Store; products: Product[]; categories?: Category[]; config: TemplateConfig; accentColor: string;
}) {
  if (!sectionEnabled(config, 'about')) return null;
  return (
    <section id="about" data-testid="store-about" className="space-y-3">
      <SectionTitle accentColor={accentColor}>درباره {storeDisplayName(store)}</SectionTitle>
      <p className="text-sm leading-8 text-slate-600">{automaticStoreAbout(store, products, categories)}</p>
    </section>
  );
}

export const TopRatedSection: React.FC<{
  products: Product[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ products, config, accentColor }) => {
  if (!sectionEnabled(config, 'topRated')) return null;
  const items = [...products]
    .filter((p) => (p.rating || 0) > 0)
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, customCount(config, 'topRatedCount', 10));
  if (items.length === 0) return null;
  return (
    <section id="topRated" data-testid="store-top-rated" className="space-y-4">
      <SectionTitle accentColor={accentColor}>{customText(config, 'topRatedTitle', 'پرامتیازترین‌ها')}</SectionTitle>
      <TemplateProductGrid products={items} columnsClass="grid-cols-2 lg:grid-cols-4" />
    </section>
  );
};

export const CampaignSection: React.FC<{
  store: Store;
  products: Product[];
  config: TemplateConfig;
  accentColor: string;
}> = ({ store, products, config, accentColor }) => {
  const widgetProducts = useContext(StorefrontWidgetProducts) ?? products;
  if (!sectionEnabled(config, 'campaign')) return null;
  const widget = store.sellerDealsWidgetConfig;
  if (!widget) return null;
  const endsAt = widget.endsAt ? Date.parse(widget.endsAt) : NaN;
  // Mirror TimedDealsSection's expiry rule: once the widget window
  // has ended, the campaign showcase hides itself instead of
  // presenting the widget products under the widget title forever.
  if (widget.endsAt && (!Number.isFinite(endsAt) || endsAt <= Date.now())) return null;
  const items = widgetProducts.filter((p) => Array.isArray(widget.productIds) && widget.productIds.includes(p.id)).map(withCampaignCompareAt);
  if (items.length === 0) return null;
  return (
    <section id="campaign" data-testid="store-campaign" className="space-y-4">
      <SectionTitle accentColor={accentColor}>{publicStoreText(widget.title) || 'پیشنهاد ویژه'}</SectionTitle>
      <TemplateProductGrid products={items} columnsClass="grid-cols-2 lg:grid-cols-4" />
    </section>
  );
};

export const FaqSection: React.FC<{
  config: TemplateConfig;
  accentColor: string;
}> = ({ config, accentColor }) => {
  const items = useContext(StorefrontLinkContext)?.faqItems ?? [];
  if (!sectionEnabled(config, 'faq') || items.length === 0) return null;
  return (
    <section id="faq" data-testid="store-faq" className="space-y-3">
      <SectionTitle accentColor={accentColor}>پرسش‌های متداول</SectionTitle>
      {items.map((f) => (
        <div key={f.q} className="rounded-3xl border border-slate-200/60 bg-white p-4 shadow-sm">
          <p className="text-[13px] font-black text-slate-900">{f.q}</p>
          <p className="text-xs text-slate-500 leading-6 mt-1.5">{f.a}</p>
        </div>
      ))}
    </section>
  );
};
export function TestimonialsSection({ store, config, accentColor }: { store: Store; config: TemplateConfig; accentColor: string }) {
  const preview = useContext(StorefrontLinkContext)?.preview;
  return sectionEnabled(config, 'testimonials') ? <VerifiedStoreReviews title={templateCustom(config).reviewsTitle} storeId={store.id} accentColor={accentColor} preview={preview} /> : null;
}

// --- Lookbook (wide collection banner with overlaid title) ----------
export const LookbookSection: React.FC<{
  config: TemplateConfig;
  accentColor: string;
}> = ({ config, accentColor }) => {
  if (!sectionEnabled(config, 'lookbook')) return null;
  const custom = templateCustom(config);
  const image = (custom.lookbookImage || '').trim();
  const title = (custom.lookbookTitle || '').trim();
  const subtitle = (custom.lookbookSubtitle || '').trim();
  if (!image && !title) return null;
  const link = (custom.lookbookLink || '').trim();
  const body = (
    <div className="relative overflow-hidden rounded-3xl bg-slate-100 shadow-lg shadow-slate-900/10 ring-1 ring-black/5">
      {image ? (
        <img src={image} alt={title} className="h-64 w-full object-cover lg:h-80" loading="lazy" />
      ) : (
        <div className="flex h-64 w-full items-center justify-center lg:h-80" style={{ backgroundColor: accentColor }}>
          <span className="px-4 text-center text-xl font-black text-white lg:text-2xl">{title}</span>
        </div>
      )}
      {image && (title || subtitle) ? (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-5 pt-16 text-right">
          {title ? <p className="text-2xl font-black leading-9 text-white drop-shadow-md">{title}</p> : null}
          {subtitle ? <p className="mt-1 text-sm leading-6 text-white/90">{subtitle}</p> : null}
        </div>
      ) : null}
    </div>
  );
  return (
    <section id="lookbook" data-testid="store-lookbook">
      <StorefrontLink to={link} label={title || 'مشاهدهٔ مجموعه'} className="block">{body}</StorefrontLink>
    </section>
  );
};
