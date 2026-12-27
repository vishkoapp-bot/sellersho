import React, { useEffect, useState } from 'react';
import { ArrowLeft, Store } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { mapBackendProduct } from '../context/ProductContext';
import { isMockMode } from '../services/apiClient';
import { catalogApi } from '../services/catalogApi';
import { homepageApi, homepageNumber, homepageSelection, homepageTileLayout, orderHomepageItems, sortHomepageSections, tileLayouts, type HomepageSection } from '../services/homepageApi';
import { bannersApi, centralCampaignImage, cleanBannerTitle, isUsableBanner, type ApiBanner } from '../services/bannersApi';
import type { Product } from '../types';
import { followStoreLink } from '../utils/followStoreLink';
import { pathForView } from '../utils/routing';
import { productCanBePurchased } from '../utils/productPurchase';
import { catalogHierarchy } from '../utils/catalogHierarchy';
import { ProductCarouselSection } from './ProductCarouselSection';
import { ProductGridSection } from './ProductGridSection';
import { campaignAddress, uniqueCampaignBanners, HeroSlider } from './HeroSlider';

function BannerTiles({ id, position, title, offset, limit, selection, wide }: { id: string; position: 'promo' | 'tile'; title?: string; offset: number; limit?: number; selection?: string[]; wide?: boolean }) {
  const { openCatalogCategory, categories } = useStore();
  const [banners, setBanners] = useState<ApiBanner[]>([]);

  useEffect(() => {
    let active = true;
    bannersApi.getBanners(position).then(items => {
      if (active) setBanners(items.filter(isUsableBanner));
    }).catch(() => {});
    return () => { active = false; };
  }, [position]);

  const first = selection ? 0 : offset;
  const selected = uniqueCampaignBanners(orderHomepageItems(banners, selection).filter(banner => {
    const title = cleanBannerTitle(banner.title);
    return !!banner.imageUrl?.trim() && !!(campaignAddress(banner) || (title && categories.some(category => category.title === title)));
  })).slice(first, limit === undefined ? undefined : first + limit);
  if (!selected.length) return null;
  return (
    <section id={id} aria-label={title || 'پیشنهادهای خرید'}>
      {title && <div className="central-section-title"><h2>{title}</h2></div>}
      <div className={`central-promo-grid central-promo-grid--${position}`} data-layout={wide ? 'wide' : undefined}>
      {selected.map(banner => {
        const title = cleanBannerTitle(banner.title);
        const address = campaignAddress(banner);
        const categorySlug = categories.find(category => category.title === title)?.slug ?? 'all';
        return (
          <a key={banner.id} className="central-promo-tile" href={address || pathForView('catalog', { categorySlug })}
            onClick={address ? undefined : event => followStoreLink(event, () => openCatalogCategory(categorySlug))}>
            {banner.imageUrl && <img src={centralCampaignImage(banner.imageUrl)} alt={title ? '' : 'پیشنهاد فروشگاه'} width="640" height="320"
              loading="lazy" decoding="async" onError={() => setBanners(items => items.filter(item => item.id !== banner.id))} />}
            {title && <span className="central-promo-caption">
              <span><strong>{title}</strong>{banner.subtitle && <small>{banner.subtitle}</small>}</span>
              <ArrowLeft size={17} aria-hidden="true" />
            </span>}
          </a>
        );
      })}
      </div>
    </section>
  );
}

function HomepageProducts({ section, primaryGrid }: { section: HomepageSection; primaryGrid: boolean }) {
  const { products, categories, catalogFilter, catalogLoading, catalogError } = useStore();
  const config = section.config ?? {};
  const selection = homepageSelection(config.productIds);
  const idsKey = selection === undefined ? undefined : JSON.stringify(selection);
  const slug = !selection && typeof config.categorySlug === 'string' && config.categorySlug !== 'all' ? config.categorySlug.trim() : '';
  const isGrid = config.productLayout === 'grid' || (config.productLayout !== 'carousel' && section.sectionType === 'product_grid');
  const limit = homepageNumber(config.limit, 1, isGrid ? 24 : 16) ?? (isGrid ? 8 : 16);
  const title = section.title?.trim();
  const [categoryProducts, setCategoryProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failedPhotos, setFailedPhotos] = useState<Set<string>>(new Set());
  const photoKey = (product: Product) => JSON.stringify([product.id, product.image, product.images]);
  const includeUnavailable = config.includeUnavailable === true;
  const scoped = (includeUnavailable || !!slug || !!selection?.length || catalogFilter?.inStockOnly === false) && !isMockMode();

  useEffect(() => {
    if (!scoped) return;
    const controller = new AbortController();
    setCategoryProducts(null);
    setError(false);
    const ids: string[] | undefined = idsKey === undefined ? undefined : JSON.parse(idsKey);
    void catalogApi.getProductsPage({ category: slug, ids, inStockOnly: !includeUnavailable, sort: includeUnavailable ? 'newest' : undefined, limit: ids?.length ?? limit }, { signal: controller.signal }).then(page => {
      if (!controller.signal.aborted) setCategoryProducts(orderHomepageItems(page.items, ids).map(mapBackendProduct));
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [scoped, slug, idsKey, limit, attempt, includeUnavailable]);

  const subtree = !scoped && slug ? catalogHierarchy(categories, slug).descendants : null;
  const items = scoped ? categoryProducts ?? [] : selection ? orderHomepageItems(products, selection) : subtree ? products.filter(p => subtree.has(p.category)) : products;

  const curated = items.filter(product => product.title.trim() && (product.image?.trim() || product.images?.some(src => src.trim()))
    && (includeUnavailable || (productCanBePurchased(product) && !failedPhotos.has(photoKey(product)))));
  const loading = scoped ? categoryProducts === null && !error : Boolean(catalogLoading);
  const failed = scoped ? error : Boolean(catalogError);
  const rejectPhoto = (product: Product) => setFailedPhotos(previous => new Set([...previous, photoKey(product)]));
  if (!curated.length && !loading && !failed) return null;

  return isGrid ? (
    <ProductGridSection id={primaryGrid ? undefined : section.id} title={title} categorySlug={slug || undefined}
      limit={limit} previewProducts={curated} previewLoading={loading} previewError={failed}
      onImageUnavailable={rejectPhoto} onRetry={scoped ? () => setAttempt(value => value + 1) : undefined} />
  ) : <ProductCarouselSection id={section.id} title={title || 'پیشنهادها'} categorySlug={slug || undefined} products={curated.slice(0, limit)} onImageUnavailable={rejectPhoto} />;
}

export const HomeFeedSections: React.FC<{ draftSections?: HomepageSection[] }> = ({ draftSections }) => {
  const { publicStores, stores, openStorefront } = useStore();
  const [sections, setSections] = useState<HomepageSection[]>([]);
  const preview = draftSections !== undefined;

  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    homepageApi.getSections(controller.signal).then(items => {
      if (!controller.signal.aborted) setSections(sortHomepageSections(items.filter(section => section.isActive)));
    }).catch(() => {});
    return () => controller.abort();
  }, [preview]);

  const visibleSections = draftSections ? sortHomepageSections(draftSections.filter(section => section.isActive)) : sections;
  const firstGrid = visibleSections.find(section => section.config?.productLayout === 'grid' || (section.sectionType === 'product_grid' && section.config?.productLayout !== 'carousel'))?.id;
  const renderSection = (section: HomepageSection) => {
    const config = section.config ?? {};
    const title = section.title?.trim() || undefined;
    const offset = homepageNumber(config.offset, 0, 999) ?? 0;
    switch (section.sectionType) {
      case 'product_carousel':
      case 'product_grid': return <HomepageProducts key={section.id} section={section} primaryGrid={section.id === firstGrid} />;
      case 'store_carousel': {
        const limit = homepageNumber(config.limit, 1, 50);
        const selection = homepageSelection(config.storeIds);
        const first = selection ? 0 : offset;
        const active = orderHomepageItems((publicStores ?? stores).filter(store => store.ownerType === 'dropshipper' && (!store.status || store.status === 'active')), selection)
          .slice(first, limit === undefined ? undefined : first + limit);
        if (!active.length) return null;
        return (
          <section key={section.id} id={section.id} className="central-store-section">
            <div className="central-section-title"><h2>{title || 'ویترین فروشندگان'}</h2></div>
            <div className="central-store-rail" data-layout={config.storeLayout === 'rail' ? 'rail' : undefined}>
              {active.map(store => (
                <a key={store.id} href={pathForView('seller_storefront', { storeSlug: store.slug })}
                  onClick={event => followStoreLink(event, () => openStorefront(store.slug))}>
                  {store.logo ? <img src={store.logo} alt="" width="40" height="40" loading="lazy" /> : <Store size={22} aria-hidden="true" />}
                  <strong>{store.name}</strong>
                  {store.tagline && <span>{store.tagline}</span>}
                </a>
              ))}
            </div>
          </section>
        );
      }
      case 'promo_banner': {
        const index = homepageNumber(config.index, 0, 999);
        const selection = homepageSelection(config.bannerIds);
        return <BannerTiles key={section.id} id={`promo-${section.id}`} position="promo" title={title} offset={index ?? 0} limit={index === undefined || selection ? undefined : 1} selection={selection} wide={config.bannerLayout === 'wide'} />;
      }
      case 'tile_grid': return <BannerTiles key={section.id} id={`tile-${section.id}`} position="tile" title={title} offset={offset} limit={tileLayouts[homepageTileLayout(config.layout) ?? 'quad']} selection={homepageSelection(config.bannerIds)} />;
      case 'secondary_slider': return <HeroSlider key={section.id} position="secondary" sectionTitle={title} limit={homepageNumber(config.limit, 1, 50)} selection={homepageSelection(config.bannerIds)} wide={config.bannerLayout === 'wide'} />;
      default: return null;
    }
  };
  return visibleSections.map(section => (
    <div key={section.id} id={`home-slot-${section.id}`} className="homepage-section-slot" data-surface={section.config?.surface === 'tinted' ? 'tinted' : undefined}>
      {renderSection(section)}
    </div>
  ));
};
