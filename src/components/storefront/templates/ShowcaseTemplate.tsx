import { StorefrontCatalogue } from './StorefrontCatalogue';
import { StorefrontHero } from './StorefrontHero';
import { automaticStoreAbout, storeDisplayName } from './templateContent';
import React, { useContext, useEffect, useId, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, LayoutGrid, Plus, Minus, Headphones, Truck, Package, LockKeyhole, Leaf, Mountain, Sun, Sprout } from 'lucide-react';
import type { Product } from '../../../types';
import type { StorefrontTemplateProps, TemplateConfig } from './templateTypes';
import {
  resolveTemplateConfig,
  orderedEnabledSections,
  templateCustom,
  customText,
  customCount,
  storefrontProducts,
} from './templateTypes';
import {
  StorefrontBrandLink,
  DealsSection,
  TimedDealsSection,
  TrustStripSection,
  DiscountedSection,
  TopRatedSection,
  CampaignSection,
  TestimonialsSection,
  groupProductsByCategory,
  StorefrontCategoryLink,
} from './StoreSections';
import type { CategoryGroup } from './StoreSections';
import { TemplateProductGrid } from './TemplateProductGrid';
import { useStore } from '../../../context/StoreContext';
import { formatPrice, toPersianDigits } from '../../../utils/formatters';
import { cardPriceOf } from '../../../utils/cardPrice';
import { catalogApi } from '../../../services/catalogApi';
import { mapBackendProduct } from '../../../context/ProductContext';
import { StorefrontLink, StorefrontLinkContext } from '../StorefrontLinks';
import { resolveStorefrontTarget } from './templateDestinations';
import { FallbackImage } from '../../common/FallbackImage';

const productImage = (p: Product): string => {
  const fromField = (p.image || '').trim();
  if (fromField) return fromField;
  const first = Array.isArray(p.images)
    ? p.images.find((x) => typeof x === 'string' && x.trim() !== '')
    : undefined;
  return first || '';
};

function CategoryMosaic({ groups, config, hasCatalogue, iconFor }: {
  groups: CategoryGroup[];
  config: TemplateConfig;
  hasCatalogue: boolean;
  iconFor?: (title: string) => typeof LayoutGrid;
}) {
  const [expanded, setExpanded] = useState(false);
  const categoriesId = useId();
  if (groups.length === 0) return null;
  const overrides = templateCustom(config).categoryOverrides;
  const shown = groups.slice(0, customCount(config, 'categoriesCount', 8));
  return (
    <section id="categoryRail" data-testid={iconFor ? "store-category-tiles" : "store-category-mosaic"} aria-label="دسته‌بندی‌ها" className="modern-section">
      <h2 className={customText(config, 'categoriesTitle', '') === 'دسته‌بندی‌ها' ? 'sr-only' : ''}>{customText(config, 'categoriesTitle', 'دسته‌بندی‌ها')}</h2>
      <div className="modern-category-grid" id={categoriesId} data-single={shown.length === 1} data-expanded={expanded}>
        {shown.map(group => {
          const Icon = iconFor?.(group.title);
          const images = [group.image, ...group.products.map(productImage)];
          const content = <>
            <div className="modern-category-image">
              {Icon && !overrides?.some(item => item.slug === group.slug && item.image) ? <Icon strokeWidth={1.4}/> : <FallbackImage srcs={images} width={440} height={330} alt="" loading="lazy"
                fallback={<LayoutGrid aria-hidden="true" size={30} strokeWidth={1.4} />} />}
            </div>
            <div className="modern-category-caption">
              <div><h3>{group.title}</h3><p>{toPersianDigits(group.count)} کالا</p></div>
              {hasCatalogue && <ArrowLeft size={17} aria-hidden="true" />}
            </div>
          </>;
          return hasCatalogue ? (
            <StorefrontCategoryLink key={group.slug} slug={group.slug} data-category={group.slug} className="modern-category">{content}</StorefrontCategoryLink>
          ) : <div key={group.slug} className="modern-category">{content}</div>;
        })}
      </div>
      {!iconFor && shown.length > 4 && <button type="button" className="modern-text-link modern-category-expand"
        aria-expanded={expanded} aria-controls={categoriesId} onClick={() => setExpanded(value => !value)}>
        {expanded ? 'نمایش دسته‌های کمتر' : 'نمایش همه دسته‌ها'}
      </button>}
    </section>
  );
}

function Merchandising({ products, config, tabs = false, rail }: { products: Product[]; config: TemplateConfig; tabs?: boolean; rail?: boolean }) {
  const row = React.useRef<HTMLDivElement>(null);
  const move = (direction: number) => {
    const list = row.current;
    if (list) list.scrollBy({ left: direction * list.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  const [tab, setTab] = useState(0);
  const custom = templateCustom(config);
  const featured = products.filter(p => p.featured);
  const choices = custom.picks?.length
    ? custom.picks.flatMap(item => products.filter(p => 'product:' + p.id === item.link))
    : [...featured, ...products.filter(p => !p.featured)];
  const rails = tabs ? [
    { title: customText(config,'bestSellersTitle','پرفروش‌ها'), items: products.filter(p => p.salesCount).sort((a,b) => (b.salesCount || 0) - (a.salesCount || 0)) },
    { title: 'محبوب‌ترین‌ها', items: products.filter(p => p.rating > 0).sort((a,b) => b.rating - a.rating) },
    { title: 'تازه‌ها', items: products },
  ].filter(rail => rail.items.length) : [{ title: customText(config,'featuredTitle','انتخاب‌های فروشگاه'), items: choices }];
  const current = rails[tab] || rails[0];
  if (!current?.items.length) return null;
  const shown = Array.from(new Set(current.items)).slice(0, customCount(config, tabs ? 'bestsellersCount' : 'featuredCount', 4));
  const id = tabs ? 'bestsellers' : 'featured';
  return <section className="modern-section" id={id} data-testid={'store-' + id}>
    <div className="nava-heading">
      {tabs ? <div className="nava-tabs">{rails.map((rail,i) =>
        <button type="button" key={i} aria-pressed={current === rail} onClick={() => setTab(i)}>{rail.title}</button>)}</div> :
        <><h2>{current.title}</h2>{rail && shown.length > 4 ? <div className="tech-arrows"><button type="button" aria-label="کالاهای قبلی" onClick={() => move(1)}><ChevronRight/></button><button type="button" aria-label="کالاهای بعدی" onClick={() => move(-1)}><ChevronLeft/></button></div> : <StorefrontLink to="#products" inactive="hide">مشاهده همه <ArrowLeft size={18}/></StorefrontLink>}</>}
    </div>
    {rail ? <div ref={row} className="tech-rail"><TemplateProductGrid products={shown} columnsClass="nava-row" /></div> : <TemplateProductGrid products={shown} columnsClass="nava-row" />}
  </section>;
}

function Collection({ config, products }: { config: TemplateConfig; products: Product[] }) {
  const context = useContext(StorefrontLinkContext);
  const [open,setOpen] = useState<number>();
  const c = templateCustom(config);
  if (!c.lookbookImage && !c.lookbookTitle) return null;
  const compact = c.lookbookImage === '/templates/modern/look.webp' && (c.pins ?? []).every(p => Number(p.x) >= 28 && Number(p.x) <= 72);
  return <section id="lookbook" data-compact={compact} data-testid="store-lookbook" className="nava-look"
    onKeyDown={e => { if (e.key === 'Escape') setOpen(undefined); }}>
    <div className="nava-scene">
      {c.lookbookImage && <img loading="lazy" src={c.lookbookImage} alt="" />}
      {c.lookbookImage && c.pins?.map(({ link, x, y },i) => {
        const target = context && resolveStorefrontTarget(link, context.scope);
        if (target?.kind !== 'product') return null;
        const p = target.product ?? products.find(product => 'product:' + product.id === link);
        return <div key={i} className="nava-pin" style={{ '--pin-x': x+'%', '--pin-y': y+'%' } as React.CSSProperties}>
          <button type="button" aria-label={p?.title || 'مشاهده محصول'} aria-expanded={open === i}
            onClick={() => setOpen(open === i ? undefined : i)}>{open === i ? <Minus/> : <Plus/>}</button>
          {open === i && <div className="nava-pop" style={{ [Number(y) > 45 ? 'bottom' : 'top']: '110%', transform: 'translateX(-'+x+'%)' }}>
            {p && <>{productImage(p) && <img loading="lazy" src={productImage(p)} alt=""/>}<strong>{p.title}</strong><p>{formatPrice(cardPriceOf(p).price)} تومان</p></>}
            <StorefrontLink to={link} className="nava-cta">مشاهده محصول <ArrowLeft size={15}/></StorefrontLink>
          </div>}
        </div>;
      })}
    </div>
    <div className="nava-story"><h2>{c.lookbookTitle}</h2><p>{c.lookbookSubtitle}</p>
      <StorefrontLink to={c.lookbookLink} inactive="hide" className="nava-cta">مشاهده مجموعه <ArrowLeft size={18}/></StorefrontLink>
    </div>
  </section>;
}

function StoreServices() {
  const { setIsTrackingModalOpen, openStaticPage } = useStore();
  const preview = useContext(StorefrontLinkContext)?.preview;
  return <div className="nava-services" id="trustStrip">
    <span><LockKeyhole/>پرداخت امن</span><span><Truck/>ارسال سفارش</span>
    <button type="button" onClick={() => !preview && openStaticPage('faq')}><Headphones/>راهنمای خرید</button>
    <button type="button" onClick={() => !preview && setIsTrackingModalOpen(true)}><Package/>پیگیری سفارش</button>
  </div>;
}

// Resolve a bounded set of selected items outside the first catalog page using this store's prices.
function useSelectedProducts(items: Product[], config: TemplateConfig, store: StorefrontTemplateProps['store']) {
  const scope = useContext(StorefrontLinkContext);
  const custom = templateCustom(config);
  const ids = [...new Set([...(custom.picks || []), ...(custom.pins || [])].map(p => p.link.slice(8)))]
    .filter(id => scope?.scope.publishedIds.has(id) && !scope.scope.productMap.has(id));
  const key = scope?.preview || !ids.length ? '' : JSON.stringify([store.id,store.slug,ids]);
  const [extra,setExtra] = useState<{key:string; items:Product[]}>();
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const [,slug,missing] = JSON.parse(key) as [string,string,string[]];
    void Promise.all(missing.map(async id => {
      try {
        const product = mapBackendProduct(await catalogApi.getProductById(id, slug));
        return product.id === id ? [product] : [];
      } catch { return []; }
    })).then(results => { if (!cancelled) setExtra({key,items:results.flat()}); });
    return () => { cancelled = true; };
  }, [key]);
  return extra?.key === key ? items.concat(storefrontProducts(store,extra.items)) : items;
}

export const ShowcaseTemplate: React.FC<StorefrontTemplateProps & { templateId: 'tpl-modern-1' | 'tpl-tech-1'; iconFor?: (title: string) => typeof LayoutGrid }> = ({ templateId, iconFor, store, products, accentColor, config, categories, productFeed }) => {
  const tech = templateId === 'tpl-tech-1';
  const cfg = resolveTemplateConfig(templateId, config);
  const items = storefrontProducts(store, products);
  const selected = useSelectedProducts(items, cfg, store);
  const { faqItems = [] } = useContext(StorefrontLinkContext) || {};
  const order = orderedEnabledSections(cfg);
  const custom = templateCustom(cfg);
  const seen = new Set<string>();
  const once = (group: string): boolean => {
    if (seen.has(group)) return false;
    seen.add(group);
    return true;
  };

  const categoryGroups = groupProductsByCategory(items, categories, custom.categoryOverrides);

  const hasCatalogue = order.includes('products') || order.includes('allProducts');
  const renderHero = () => <StorefrontHero modern store={store} config={cfg} products={items} />;

  const renderSection = (key: string): React.ReactNode => {
    switch (key) {
      case 'announcement':
        return null;
      case 'hero':
      case 'heroSlides':
        return once('hero') ? renderHero() : null;
      case 'trustStrip':
        return <><StoreServices/><TrustStripSection store={store} config={cfg} /></>;
      case 'categoryRail':
        return <CategoryMosaic iconFor={iconFor} groups={categoryGroups} config={cfg} hasCatalogue={hasCatalogue} />;
      case 'banners':
      case 'promo':
        return once('banners') && custom.banners?.some(b => b.image) ? <section id="banners" data-testid="store-banners" className="nava-promos">
          {custom.banners.filter(b => b.image).map((b,i) => <StorefrontLink key={i} to={b.link} inactive="container" className="nava-promo">
            <img loading="lazy" src={b.image} alt={b.title || ''}/>
            <div><h2>{b.title}</h2>{b.link && <span>{tech ? 'مشاهده' : 'مشاهده مجموعه'} <ArrowLeft size={17}/></span>}</div>
          </StorefrontLink>)}
        </section> : null;
      case 'deals':
        return <DealsSection products={items} config={cfg} accentColor={accentColor} />;
      case 'timedDeals':
        return <TimedDealsSection store={store} products={items} config={cfg} accentColor={accentColor} />;
      case 'brands':
        {
          const brands = [...new Set(items.map(p => p.brand?.trim()).filter((b): b is string => !!b))];
          return brands.length ? <section className="nava-brands" id="brands" data-testid="store-brands">
            <h2>{custom.brandsTitle}</h2>{brands.map((brand,i) => {
              const Icon = [Leaf, Mountain, Sun, Sprout][i%4];
              const body = <>{!tech && <Icon/>}{brand}</>;
              return hasCatalogue ? <StorefrontBrandLink key={brand} brand={brand}>{body}</StorefrontBrandLink> : <span key={brand}>{body}</span>;
            })}</section> : null;
        }
      case 'featured':
        return <Merchandising rail={tech} products={selected} config={cfg} />;
      case 'bestsellers':
        return <Merchandising tabs products={items} config={cfg} />;
      case 'discounted':
        return <DiscountedSection products={items} config={cfg} accentColor={accentColor} />;
      case 'topRated':
        return <TopRatedSection products={items} config={cfg} accentColor={accentColor} />;
      case 'about':
        return (
          <section id="about" className="nava-about" data-testid="store-about">
            <div><h2>{custom.storyHeading || 'درباره ' + storeDisplayName(store)}</h2><p>{custom.storyCaption}</p>
            <details><summary>داستان ما <ArrowLeft size={18}/></summary>{automaticStoreAbout(store,items,categories)}</details></div>
            {custom.storyPhoto && <img src={custom.storyPhoto} alt="" loading="lazy"/>}
          </section>
        );
      case 'campaign':
        return <CampaignSection store={store} products={items} config={cfg} accentColor={accentColor} />;
      case 'testimonials':
        return <TestimonialsSection store={store} config={cfg} accentColor={accentColor} />;
      case 'faq':
        return faqItems.length ? <section id="faq" data-testid="store-faq"><h2>{custom.faqTitle || 'پرسش‌های متداول'}</h2>
          {faqItems.map(({q,a}) => <details key={q}><summary>{q} <Plus size={18}/></summary><p>{a}</p></details>)}</section> : null;
      case 'lookbook':
        return <Collection config={cfg} products={selected}/>;
      case 'products':
      case 'allProducts':
        return once('products') ? (
          <StorefrontCatalogue tech={tech} showAvailabilityFilter items={items} categoryGroups={categoryGroups}
            productsTitle={customText(cfg, 'productsTitle', 'همه کالاها')} productFeed={productFeed} />
        ) : null;
      default:
        return null;
    }
  };

  return (
    <main className="fashion-storefront storefront-showcase modern-showcase" data-storefront-theme={templateId}
      style={{ '--tpl-accent': accentColor } as React.CSSProperties}>
      {!order.some(key => key === 'hero' || key === 'heroSlides') && <h1 className="sr-only">{storeDisplayName(store)}</h1>}
      <div className="showcase-sections modern-sections">
        {order.map(key => <React.Fragment key={key}>{renderSection(key)}</React.Fragment>)}
      </div>
    </main>
  );
};
