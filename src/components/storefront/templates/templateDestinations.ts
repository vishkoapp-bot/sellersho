import type { Product, Store } from '../../../types';
import { buildProductUrl, isStoreScopeSlug, pathForView } from '../../../utils/routing';
import { destinationSections, isCategorySlug, templateDestination } from './templateContent';
import { bannersOf, orderedEnabledSections, storefrontProducts, templateCustom, type TemplateConfig } from './templateTypes';

export interface StorefrontScopeInput {
  store: Store;
  config: TemplateConfig;
  products: Product[];
  categorySlugs?: string[];
  widgetProducts?: Product[];
  hasFaq?: boolean;
}

export function storefrontScope({ store, config, products, categorySlugs, widgetProducts, hasFaq }: StorefrontScopeInput) {
  const items = storefrontProducts(store, products);
  const categories = new Set([...items.map(item => item.category), ...(categorySlugs ?? [])].filter(isCategorySlug));
  const productMap = new Map(items.map(item => [item.id, item]));
  // The storefront is paginated. An assigned product on a later page still
  // has a valid store-scoped detail route even before its card has loaded.
  const publishedIds = new Set(store.ownerType === 'dropshipper' && Array.isArray(store.activeProductIds)
    ? store.activeProductIds : productMap.keys());
  const enabled = new Set(orderedEnabledSections(config));
  if (enabled.has('allProducts')) enabled.add('products');
  if (enabled.has('heroSlides')) enabled.add('hero');
  if (enabled.has('promo')) enabled.add('banners');
  const widget = store.sellerDealsWidgetConfig;
  const end = Date.parse(widget?.endsAt ?? '');
  const offers = Array.isArray(widget?.productIds) ? widget.productIds : [];
  const activeOffer = (!widget?.endsAt || end > Date.now()) &&
    (widgetProducts ?? items).some(product => offers.includes(product.id) && publishedIds.has(product.id));
  const custom = templateCustom(config);
  const discounted = items.some(item => item.discountPercent > 0 || item.specialDeal);
  const visible = {
    products: true,
    about: true,
    hero: true,
    faq: !!hasFaq,
    deals: discounted,
    timedDeals: activeOffer,
    campaign: activeOffer,
    discounted,
    categoryRail: categories.size > 0 || (store.templateId === 'tpl-fashion-1' && !!bannersOf(config).length),
    featured: items.some(item => item.featured || ((store.templateId === 'tpl-modern-1' || store.templateId === 'tpl-tech-1') && item.stock > 0 && (item.image || item.images?.length))),
    bestsellers: items.some(item => (item.salesCount ?? 0) > 0),
    topRated: items.some(item => (item.rating ?? 0) > 0),
    banners: bannersOf(config).length > 0,
    lookbook: !!(custom.lookbookImage || custom.lookbookTitle),
  };
  const sections = new Set<string>(destinationSections.filter(key => enabled.has(key) && visible[key]));
  return { store, productMap, publishedIds, categories, sections };
}

export type StorefrontScope = ReturnType<typeof storefrontScope>;
export type StorefrontTarget =
  | { kind: 'product'; href: string; product?: Product }
  | { kind: 'home'; href: string }
  | { kind: 'section'; href: string; section: string; category?: string };

export function resolveStorefrontTarget(raw: unknown, scope: StorefrontScope): StorefrontTarget | undefined {
  const value = templateDestination(raw);
  const { store, productMap, publishedIds, categories, sections } = scope;
  if (!value || !store.id || store.ownerType !== 'dropshipper' || !isStoreScopeSlug(store.slug)) return;
  const home = pathForView('seller_storefront', { storeSlug: store.slug });
  if (value === 'page:home') return { kind: 'home', href: home };
  if (value.startsWith('product:')) {
    const id = value.slice(8);
    if (!publishedIds.has(id)) return;
    const product = productMap.get(id);
    return { kind: 'product', href: buildProductUrl(product ?? { id }, store.slug), product };
  }
  if (value.startsWith('category:')) {
    const category = value.slice(9);
    if (!categories.has(category) || !sections.has('products')) return;
    return { kind: 'section', section: 'products', category, href: home + '#category:' + encodeURIComponent(category) };
  }
  const section = value.startsWith('#') ? value.slice(1) : value.slice(5);
  if (sections.has(section)) return { kind: 'section', section, href: home + '#' + section };
}
