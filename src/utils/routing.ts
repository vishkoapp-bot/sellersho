// Team 08 live parity (D45/D46): pathname router for the public SPA.
// Live evidence (Phase-1 Team 08 report, dist index-MERGED.js): functions
// Tr (route parse), Fw (/store/<slug> match), Cy (canonical product URL),
// LS (Persian/Arabic + Persian-digit normalisation), US (spn parse),
// Wf/IS (seller dashboard ?panel=seller&tab=<tab>).
// The source had only state-based ActiveView (15 values) and a single
// /panels pathname route; this module replaces that with the live
// pathname router while keeping every existing view working.
// TODO(U43): the real DOM render of a resolved storefront could not be
// verified from this role (no live browser); the supervisor must check
// it in a browser before claiming live DOM parity.

import { RESERVED_SLUGS } from './validators';
import { PLATFORM_HOSTNAME } from './platformHost';
import type { StaticPageKey } from '../context/storeContextTypes';

export { RESERVED_SLUGS };

export const SELLER_DASHBOARD_TABS = [
  'overview',
  'goals',
  'orders',
  'returns',
  'reviews',
  'catalog',
  'template',
  'pricing',
  'wallet',
  'store-setup',
  'links',
  'analytics',
  'search-insight',
  'discount-campaigns',
  'discount-codes',
  'referral',
  'subscription',
  'ads',
  'support',
] as const;

export type SellerDashboardTab = (typeof SELLER_DASHBOARD_TABS)[number];

export function isSellerDashboardTab(value: string | null): value is SellerDashboardTab {
  return !!value && (SELLER_DASHBOARD_TABS as readonly string[]).includes(value);
}

export function getSellerInvitationCode(pathname: string, search: string): string {
  const path = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  if (path === '/become-seller') {
    const invite = params.get('invite')?.trim();
    if (invite) return invite.toUpperCase();
  }
  // Previously shared links used a DRUP code in the shopper referral parameter.
  const legacyCode = params.get('ref')?.trim() ?? '';
  return (path === '/' || path === '/become-seller') && /^DRUP-[A-Z0-9]{4,}$/i.test(legacyCode)
    ? legacyCode.toUpperCase()
    : '';
}

export const STATIC_PAGE_PATHS: Record<StaticPageKey, string> = {
  about: '/about',
  terms: '/terms',
  privacy: '/privacy',
  faq: '/faq',
  license: '/license',
};

const STATIC_PAGE_KEYS: Record<string, StaticPageKey> = {
  about: 'about',
  terms: 'terms',
  privacy: 'privacy',
  faq: 'faq',
  license: 'license',
};

// The central store's slug (backend store row, also a RESERVED_SLUG so
// no dropshipper can claim it). A store slug equal to this is NOT a
// store scope: scoped product URLs are only built for real stores.
export const CENTRAL_STORE_SLUG = 'central';

export function isStoreScopeSlug(slug: string | null | undefined): slug is string {
  return !!slug && isPathSegment(slug) && slug.toLowerCase() !== CENTRAL_STORE_SLUG;
}

export function storePublicUrlPrefix() {
  return (globalThis.location?.host ?? '') + '/store/';
}

export function storePublicUrl(slug: string, origin = globalThis.location?.origin ?? ''): string {
  return origin + pathForView('seller_storefront', { storeSlug: slug.trim().toLowerCase() });
}

// customDomain on owned shops is projected exclusively from verified,
 // admin-approved domain records. Never treat a free-form URL as a hostname.
export function sellerShareUrl(store: { slug: string; customDomain?: string }, origin = globalThis.location?.origin ?? ''): string {
  const host = store.customDomain?.toLowerCase();
  if (host && host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)
    && !/\.(?:localhost|local|internal)$/.test(host)) return 'https://' + host;
  return storePublicUrl(store.slug, origin);
}

function isPathSegment(value: string): boolean {
  return !!value && value !== '.' && value !== '..' && !/[\\/\u0000-\u001f\u007f]/u.test(value);
}

function readPathSegment(segment: string): string | null {
  try {
    const value = decodeURIComponent(segment);
    return isPathSegment(value) ? value : null;
  } catch {
    return null;
  }
}

// Normalise Persian/Arabic letters and Persian/Arabic digits to a single
// form (live LS behaviour): Arabic yeh/kaf -> Persian yeh/kaf, all
// Arabic-Indic and Persian digits -> Latin digits.
export function normalizePersianText(value: string): string {
  return value
    .replace(/[ي]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

export function normalizeProductSlug(value: string): string {
  const normalized = normalizePersianText(value.trim());
  return normalized
    .replace(/[^\p{L}\p{N}\p{M}_\u200c]+/gu, '-')
    .replace(/^-|-$/g, '');
}

// Canonical product URL (live Cy): /product/spn-<n>/<slug>/ when the
// product has a numeric spnNumber, otherwise /product/<id>. The ?spnc=
// variant query is preserved by the caller, not added here.
// Server lookup for spn- is Team 04's: GET /api/v1/products/spn-<n>
// (catalogApi.getProductBySpn). No second lookup is built here.
export function buildProductUrl(
  product: {
    id: string;
    title?: string;
    slug?: string;
    spnNumber?: number | null;
  },
  storeSlug?: string,
): string {
  let base: string;
  if (product.spnNumber != null && Number.isSafeInteger(product.spnNumber) && product.spnNumber > 0) {
    const storedSlug = product.slug ?? '';
    const generatedSlug = /^product-(?:\d{10,}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.test(storedSlug);
    const slug = normalizeProductSlug(generatedSlug ? '' : storedSlug)
      || normalizeProductSlug(product.title ?? '')
      || normalizeProductSlug(product.id)
      || 'کالا';
    base = `/product/spn-${product.spnNumber}/${encodeURIComponent(slug)}/`;
  } else {
    base = `/product/${encodeURIComponent(product.id)}`;
  }
  // Store-carrying form: /store/<slug>/product/... — the only URL
  // shape that names a store AND a product, so a copied/shared link
  // lands on that store's PDP at that store's prices. The central
  // store (and no scope) keep the bare product path forever.
  if (isStoreScopeSlug(storeSlug)) {
    return `/store/${encodeURIComponent(storeSlug)}${base}`;
  }
  return base;
}

export function parseSpnSegment(segment: string): number | null {
  const match = /^spn-(\d+)$/.exec(normalizePersianText(segment));
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export type ParsedRoute =
  | { view: 'admin_panel' }
  | { view: 'catalog'; query?: string; category?: string }
  | { view: 'categories_tree' }
  | { view: 'supplier_landing' | 'dropshipper_landing' | 'join' }
  | { view: 'customer' }
  | { view: 'customer_profile' | 'customer_orders' | 'customer_wishlist'; storeSlug?: string }
  | { view: 'supplier_dashboard' }
  | { view: 'warehouse_panel' }
  | { view: 'dashboard' }
  | { view: 'seller_dashboard'; sellerTab: SellerDashboardTab }
  | { view: 'seller_storefront'; slug: string; unsubscribe: boolean }
  | { view: 'product_detail'; id?: string; spnNumber?: number; spnc?: string; storeSlug?: string }
  | { view: 'static_page'; staticPageKey: StaticPageKey; storeSlug?: string }
  | { view: 'not_found' };

// Shared tail parser for product paths: the segment(s) after
// /product/ (or after /store/<slug>/product/). Returns null when
// there is no product segment at all.
function parseProductRemainder(
  rest: string,
  params: URLSearchParams,
): { id?: string; spnNumber?: number; spnc?: string } | null {
  const parts = rest.replace(/\/+$/, '').split('/');
  const id = readPathSegment(parts[0]);
  if (id === null) return null;
  const spnc = normalizePersianText(params.get('spnc')?.trim() ?? '') || undefined;
  const spn = parseSpnSegment(id);
  if (spn !== null) {
    if (parts.length > 2 || (parts.length === 2 && readPathSegment(parts[1]) === null)) return null;
    return { spnNumber: spn, spnc };
  }
  if (parts.length > 1) return null;
  return { id, ...(spnc ? { spnc } : {}) };
}

export function parsePathname(pathname: string, search = ''): ParsedRoute {
  const path = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);

  if (path === '/admin' || path.startsWith('/admin/')) {
    return { view: 'admin_panel' };
  }

  if (path === '/supplier') return { view: 'supplier_dashboard' };
  if (path === '/warehouse') return { view: 'warehouse_panel' };
  const account = /^(?:\/store\/([^/]+))?\/account(\/orders|\/wishlist)?$/.exec(path);
  if (account) {
    const slug = account[1] && readPathSegment(account[1])?.toLowerCase();
    if (account[1] && !slug) return { view: 'not_found' };
    const view = account[2] === '/orders' ? 'customer_orders' : account[2] === '/wishlist' ? 'customer_wishlist' : 'customer_profile';
    return { view, storeSlug: isStoreScopeSlug(slug) ? slug : undefined };
  }

  // Seller dashboard tab URLs (live Wf): ?panel=seller&tab=<tab>.
  if (path === '/seller' || (path === '/' && params.get('panel') === 'seller')) {
    const tab = params.get('tab');
    return {
      view: 'seller_dashboard',
      sellerTab: tab === 'builder' ? 'template' : isSellerDashboardTab(tab) ? tab : 'overview',
    };
  }

  // Store-scoped product URL: /store/<slug>/product/<id|spn-n/...>.
  // Matched BEFORE the plain store route: the link names both the
  // store and the product, and must land on that store's PDP. The
  // central slug is not a scope (bare product route, as always).
  const storeProductMatch = /^\/store\/([^/?#]+)\/product\/(.+)$/.exec(path);
  if (storeProductMatch) {
    const slug = readPathSegment(storeProductMatch[1])?.toLowerCase();
    if (!slug) return { view: 'not_found' };
    const product = parseProductRemainder(storeProductMatch[2], params);
    if (product) {
      return {
        view: 'product_detail',
        ...product,
        storeSlug: isStoreScopeSlug(slug) ? slug : undefined,
      };
    }
  }

  const storeMatch = /^\/store\/([^/?#]+)(\/unsubscribe)?$/.exec(path);
  if (storeMatch) {
    const slug = readPathSegment(storeMatch[1])?.toLowerCase();
    if (!slug) return { view: 'not_found' };
    if (slug === CENTRAL_STORE_SLUG && !storeMatch[2]) {
      params.delete('panel');
      params.delete('tab');
      return parsePathname('/', params.toString());
    }
    return {
      view: 'seller_storefront',
      slug,
      unsubscribe: !!storeMatch[2],
    };
  }

  const productMatch = /^\/product\/(.+)$/.exec(path);
  if (productMatch) {
    const product = parseProductRemainder(productMatch[1], params);
    if (product) {
      // Legacy seed: /product/<id>?storeSlug=<slug> scopes the PDP
      // to that store, exactly like the /store/<slug>/product/ path
      // form. The bare path itself stays the central PDP forever.
      const seed = params.get('storeSlug')?.trim().toLowerCase();
      if (seed && !isPathSegment(seed)) return { view: 'not_found' };
      return {
        view: 'product_detail',
        ...product,
        storeSlug: isStoreScopeSlug(seed) ? seed : undefined,
      };
    }
  }

  const staticMatch = /^(?:\/store\/([^/]+))?\/([^/]+)$/.exec(path);
  const staticKey = staticMatch && Object.hasOwn(STATIC_PAGE_KEYS, staticMatch[2])
    ? STATIC_PAGE_KEYS[staticMatch[2]]
    : undefined;
  if (staticKey) {
    const slug = staticMatch?.[1] && readPathSegment(staticMatch[1])?.toLowerCase();
    if (staticMatch?.[1] && !slug) return { view: 'not_found' };
    return { view: 'static_page', staticPageKey: staticKey, ...(isStoreScopeSlug(slug) ? { storeSlug: slug } : {}) };
  }

  // Live search/catalog URLs live on the root path: /?q=<query> shows
  // the search page and /?category=<slug> the category catalogue. The
  // previous router ignored the query entirely and always returned the
  // homepage, so a direct /?q=... link showed the homepage.
  if (path === '/' || path === '/catalog') {
    const q = params.get('q');
    const category = params.get('category');
    if (q || category || path === '/catalog') return { view: 'catalog', ...(q ? { query: q } : {}), ...(category ? { category } : {}) };
    if (getSellerInvitationCode(path, search)) return { view: 'dropshipper_landing' };
    return { view: 'customer' };
  }

  if (path === '/categories') return { view: 'categories_tree' };
  if (path === '/join') return { view: 'join' };
  if (path === '/become-supplier') return { view: 'supplier_landing' };
  if (path === '/become-seller') return { view: 'dropshipper_landing' };
  if (path === '/dashboard') return { view: 'dashboard' };

  // Live behaviour: unknown URLs render the NEW not_found view (it did
  // not exist in the source, where unknown URLs fell back to home).
  return { view: 'not_found' };
}

export function shouldLookupStoreDomain(hostname: string): boolean {
  // Avoid blocking first paint on a tenant request on the primary site.
  if (hostname.toLowerCase().replace(/\.$/, '') === PLATFORM_HOSTNAME) return false;
  // The domain registry cannot bind a store to an IP literal or a bare hostname.
  return hostname.includes('.') && !hostname.startsWith('[') && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

export function pathForStoreDomain(pathname: string, slug: string): string {
  if (!isStoreScopeSlug(slug)) return pathname;
  const path = pathname.replace(/\/+$/, '') || '/';
  const base = `/store/${encodeURIComponent(slug)}`;
  if (path === '/' || path === '/categories' || path === '/catalog') return base;
  const scoped = /^\/store\/([^/]+)(.*)$/.exec(pathname);
  if (scoped && readPathSegment(scoped[1])?.toLowerCase() === slug.toLowerCase()) return base + scoped[2];
  if (path.startsWith('/store/')) return base;
  if (path.startsWith('/product/') || /^\/account(?:\/orders|\/wishlist)?$/.test(path) || Object.hasOwn(STATIC_PAGE_KEYS, path.slice(1))) {
    return `${base}${pathname}`;
  }
  return pathname;
}

/** Replace recognized aliases without changing the route, attribution or browser history. */
export function canonicalRouteAddress(location: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
  const { pathname, search, hash } = location;
  const path = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  const parsed = parsePathname(pathname, search);

  if (parsed.view === 'seller_dashboard') {
    params.delete('panel');
    if (parsed.sellerTab === 'overview') params.delete('tab');
    else params.set('tab', parsed.sellerTab);
    return withRouteParams('/seller', params, hash);
  }
  if (path === '/catalog') {
    if (!params.get('q') && !params.get('category')) params.set('category', 'all');
    // The catalog alias never reads panel as a role switch.
    params.delete('panel');
    return withRouteParams('/', params, hash);
  }

  const scoped = /^\/store\/([^/]+)(.*)$/.exec(path);
  if (scoped && parsed.view !== 'not_found') {
    const slug = readPathSegment(scoped[1])?.toLowerCase();
    if (slug === CENTRAL_STORE_SLUG && !(parsed.view === 'seller_storefront' && parsed.unsubscribe)) {
      params.delete('panel');
      params.delete('tab');
      // The explicit central scope takes precedence over any legacy store query.
      params.delete('storeSlug');
      return withRouteParams(pathname.slice(('/store/' + scoped[1]).length) || '/', params, hash);
    }
    if (slug && parsed.view !== 'product_detail') {
      return `/store/${encodeURIComponent(slug)}${scoped[2]}${search}${hash}`;
    }
  }
  return pathname + search + hash;
}

function withRouteParams(path: string, params: URLSearchParams, hash: string): string {
  const query = params.toString();
  return path + (query ? `?${query}` : '') + hash;
}

export function resolvedStoreAddress(
  location: Pick<Location, 'pathname' | 'search' | 'hash'>,
  requestedSlug: string,
  canonicalSlug: string,
): string {
  const { pathname, search, hash } = location;
  const original = pathname + search + hash;
  if (!isStoreScopeSlug(canonicalSlug) || requestedSlug === canonicalSlug) return original;
  const parsed = parsePathname(pathname, search);
  const scope = parsed.view === 'seller_storefront' ? parsed.slug : 'storeSlug' in parsed ? parsed.storeSlug : undefined;
  if (scope !== requestedSlug) return original;
  const tail = pathname.replace(/^\/store\/[^/]+/, '');
  const params = new URLSearchParams(search);
  params.delete('storeSlug');
  return withRouteParams(`/store/${encodeURIComponent(canonicalSlug)}${tail}`, params, hash);
}

export function productVariantAddress(location: Pick<Location, 'pathname' | 'search' | 'hash'>, spnc: string | null): string {
  const params = new URLSearchParams(location.search);
  if (spnc) params.set('spnc', spnc);
  else params.delete('spnc');
  return withRouteParams(location.pathname, params, location.hash);
}

export function canonicalProductAddress(
  location: Pick<Location, 'pathname' | 'search' | 'hash'>,
  product: Parameters<typeof buildProductUrl>[0],
  storeSlug?: string,
): string {
  const { pathname, search, hash } = location;
  const route = parsePathname(pathname, search);
  if (route.view !== 'product_detail' || route.storeSlug !== storeSlug ||
      (route.spnNumber !== undefined ? route.spnNumber !== product.spnNumber : route.id !== product.id && route.id !== product.slug)) {
    return pathname + search + hash;
  }
  const path = buildProductUrl(product, storeSlug);
  const params = new URLSearchParams(search);
  if (!params.has('storeSlug')) return path + search + hash;
  // Keep the remaining query values, including the selected variant and attribution.
  params.delete('storeSlug');
  return withRouteParams(path, params, hash);
}

export function pathForView(
  view: string,
  options: {
    storeSlug?: string;
    sellerTab?: string;
    sellerFlow?: string;
    productUrl?: string;
    staticPageKey?: StaticPageKey;
    searchQuery?: string;
    categorySlug?: string;
  } = {},
): string {
  switch (view) {
    case 'catalog': {
      const query = options.searchQuery?.trim();
      const category = options.categorySlug || 'all';
      const parts = [];
      if (query) parts.push(`q=${encodeURIComponent(query)}`);
      if (!query || category !== 'all') parts.push(`category=${encodeURIComponent(category)}`);
      return `/?${parts.join('&')}`;
    }
    case 'categories_tree':
      return '/categories';
    case 'join': return '/join';
    case 'supplier_landing':
      return '/become-supplier';
    case 'dropshipper_landing':
      return '/become-seller';
    case 'admin_panel':
      return '/admin';
    case 'seller_storefront':
      return isStoreScopeSlug(options.storeSlug) ? `/store/${encodeURIComponent(options.storeSlug)}` : '/';
    case 'customer_profile':
    case 'customer_orders':
    case 'customer_wishlist': {
      const prefix = isStoreScopeSlug(options.storeSlug) ? `/store/${encodeURIComponent(options.storeSlug)}` : '';
      const suffix = view === 'customer_orders' ? '/orders' : view === 'customer_wishlist' ? '/wishlist' : '';
      return `${prefix}/account${suffix}`;
    }
    case 'product_detail': {
      const productPath = options.productUrl || '/';
      // A store-scoped product view keeps its store prefix, so a
      // caller building the path from a bare product URL stays
      // inside the store.
      if (isStoreScopeSlug(options.storeSlug) && productPath.startsWith('/product/')) {
        return `/store/${encodeURIComponent(options.storeSlug)}${productPath}`;
      }
      return productPath;
    }
    case 'static_page': {
      const path = options.staticPageKey ? STATIC_PAGE_PATHS[options.staticPageKey] : '/';
      return isStoreScopeSlug(options.storeSlug) ? `/store/${encodeURIComponent(options.storeSlug)}${path}` : path;
    }
    case 'dashboard':
      return '/dashboard';
    case 'seller_dashboard': {
      const params = new URLSearchParams();
      if (options.sellerTab && options.sellerTab !== 'overview') params.set('tab', options.sellerTab);
      if (options.sellerFlow) params.set('flow', options.sellerFlow);
      const query = params.toString();
      return query ? `/seller?${query}` : '/seller';
    }
    case 'supplier_dashboard':
      return '/supplier';
    case 'warehouse_panel':
      return '/warehouse';
    case 'not_found':
      return '/';
    default:
      return '/';
  }
}
