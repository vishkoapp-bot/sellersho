import React, { useEffect, useState } from 'react';
import { ArrowLeft, Store } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { mapBackendProduct } from '../context/ProductContext';
import { isMockMode } from '../services/apiClient';
import { catalogApi } from '../services/catalogApi';
import { homepageApi, homepageNumber, homepageTileLayout, sortHomepageSections, tileLayouts, type HomepageSection } from '../services/homepageApi';
import { bannersApi, centralCampaignImage, cleanBannerTitle, isUsableBanner, type ApiBanner } from '../services/bannersApi';
import type { Product } from '../types';
import { followStoreLink } from '../utils/followStoreLink';
import { pathForView } from '../utils/routing';
import { ProductCarouselSection } from './ProductCarouselSection';
import { ProductGridSection } from './ProductGridSection';
import { campaignAddress, HeroSlider } from './HeroSlider';

function BannerTiles({ id, position, title, offset, limit }: { id: string; position: 'promo' | 'tile'; title?: string; offset: number; limit?: number }) {
  const { openCatalogCategory, categories } = useStore();
  const [banners, setBanners] = useState<ApiBanner[]>([]);

  useEffect(() => {
    let active = true;
    bannersApi.getBanners(position).then(items => {
      if (active) setBanners(items.filter(isUsableBanner));
    }).catch(() => {});
    return () => { active = false; };
  }, [position]);

  const selected = banners.slice(offset, limit === undefined ? undefined : offset + limit);
  if (!selected.length) return null;
  return (
    <section id={id} aria-label={title || 'پیشنهادهای خرید'}>
      {title && <div className="central-section-title"><h2>{title}</h2></div>}
      <div className={`central-promo-grid central-promo-grid--${position}`}>
      {selected.map(banner => {
        const title = cleanBannerTitle(banner.title);
        const address = campaignAddress(banner);
        const categorySlug = categories.find(category => category.title === title)?.slug ?? 'all';
        return (
          <a key={banner.id} className="central-promo-tile" href={address || pathForView('catalog', { categorySlug })}
            onClick={address ? undefined : event => followStoreLink(event, () => openCatalogCategory(categorySlug))}>
            {banner.imageUrl && <img src={centralCampaignImage(banner.imageUrl)} alt={title ? '' : 'پیشنهاد فروشگاه'} width="640" height="320"
              loading="lazy" decoding="async" onError={event => { event.currentTarget.hidden = true; }} />}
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
  const { products } = useStore();
  const config = section.config ?? {};
  const slug = typeof config.categorySlug === 'string' && config.categorySlug !== 'all' ? config.categorySlug.trim() : '';
  const isGrid = section.sectionType === 'product_grid';
  const limit = homepageNumber(config.limit, 1, isGrid ? 24 : 16) ?? (isGrid ? 8 : 16);
  const title = section.title?.trim();
  const [categoryProducts, setCategoryProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const scoped = !!slug && !isMockMode();

  useEffect(() => {
    if (!scoped) return;
    const controller = new AbortController();
    setCategoryProducts(null);
    setError(false);
    void catalogApi.getProductsPage({ category: slug, limit }, { signal: controller.signal }).then(page => {
      if (!controller.signal.aborted) setCategoryProducts(page.items.map(mapBackendProduct));
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [scoped, slug, limit, attempt]);

  const items = scoped ? categoryProducts ?? [] : slug ? products.filter(product => product.category === slug) : products;

  return isGrid ? (
    <ProductGridSection id={primaryGrid ? undefined : section.id} title={title} categorySlug={slug || undefined}
      limit={limit} previewProducts={slug ? items : undefined}
      previewLoading={scoped ? categoryProducts === null && !error : undefined}
      previewError={scoped ? error : undefined} onRetry={scoped ? () => setAttempt(value => value + 1) : undefined} />
  ) : <ProductCarouselSection id={section.id} title={title || 'پیشنهادها'} categorySlug={slug || undefined} products={items.slice(0, limit)} />;
}

export const HomeFeedSections: React.FC = () => {
  const { stores, openStorefront } = useStore();
  const [sections, setSections] = useState<HomepageSection[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    homepageApi.getSections(controller.signal).then(items => {
      if (!controller.signal.aborted) setSections(sortHomepageSections(items.filter(section => section.isActive)));
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  const firstGrid = sections.find(section => section.sectionType === 'product_grid')?.id;
  return sections.map(section => {
    const config = section.config ?? {};
    const title = section.title?.trim() || undefined;
    const offset = homepageNumber(config.offset, 0, 999) ?? 0;
    switch (section.sectionType) {
      case 'product_carousel':
      case 'product_grid': return <HomepageProducts key={section.id} section={section} primaryGrid={section.id === firstGrid} />;
      case 'store_carousel': {
        const limit = homepageNumber(config.limit, 1, 50);
        const active = stores.filter(store => store.ownerType === 'dropshipper' && store.status !== 'suspended' && store.status !== 'inactive')
          .slice(offset, limit === undefined ? undefined : offset + limit);
        if (!active.length) return null;
        return (
          <section key={section.id} id={section.id} className="central-store-section">
            <div className="central-section-title"><h2>{title || 'ویترین فروشندگان'}</h2></div>
            <div className="central-store-rail">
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
        return <BannerTiles key={section.id} id={`promo-${section.id}`} position="promo" title={title} offset={index ?? 0} limit={index === undefined ? undefined : 1} />;
      }
      case 'tile_grid': return <BannerTiles key={section.id} id={`tile-${section.id}`} position="tile" title={title} offset={offset} limit={tileLayouts[homepageTileLayout(config.layout) ?? 'quad']} />;
      case 'secondary_slider': return <HeroSlider key={section.id} position="secondary" sectionTitle={title} limit={homepageNumber(config.limit, 1, 50)} />;
      default: return null;
    }
  });
};
