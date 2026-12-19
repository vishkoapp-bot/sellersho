import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAdBannerLink, buildStoreReferralLink } from './attributionTokens';
import { buildProductUrl, canonicalProductAddress, canonicalRouteAddress, parsePathname, pathForStoreDomain, pathForView, productVariantAddress, resolvedStoreAddress, shouldLookupStoreDomain, storePublicUrl } from './routing';

test('store domain resolution is only needed for a DNS hostname', () => {
  for (const host of ['46.249.98.190', '[2001:db8::1]', 'localhost']) assert.equal(shouldLookupStoreDomain(host), false);
  for (const host of ['shop.example.com', 'xn--mgbh0fb.example']) assert.equal(shouldLookupStoreDomain(host), true);
});

test('campaign entry on the primary site skips tenant lookup without bypassing other hosts', () => {
  for (const host of ['sellersho.com', 'SELLERSHO.COM', 'sellersho.com.']) {
    assert.equal(shouldLookupStoreDomain(host), false, host);
  }
  for (const host of ['shop.sellersho.com', 'other-sellersho.com', 'sellersho.com.example', 'seller.example']) {
    assert.equal(shouldLookupStoreDomain(host), true, host);
  }
});

test('panel routes resolve to their guarded views and preserve seller tab deep links', () => {
  const overview = { view: 'seller_dashboard', sellerTab: 'overview' };
  assert.deepEqual(parsePathname('/seller'), overview);
  assert.deepEqual(parsePathname('/seller/'), overview);
  assert.deepEqual(parsePathname('/supplier'), { view: 'supplier_dashboard' });
  assert.deepEqual(parsePathname('/warehouse/', '?section=qc'), { view: 'warehouse_panel' });
  assert.equal(pathForView('seller_dashboard'), '/seller');
  assert.equal(pathForView('seller_dashboard', { sellerTab: 'overview' }), '/seller');
  assert.equal(pathForView('supplier_dashboard'), '/supplier');
  assert.equal(pathForView('warehouse_panel'), '/warehouse');
  const orders = pathForView('seller_dashboard', { sellerTab: 'orders' });
  assert.equal(orders, '/seller?tab=orders');
  assert.deepEqual(parsePathname('/', '?panel=seller&tab=orders'), { view: 'seller_dashboard', sellerTab: 'orders' });
  assert.deepEqual(parsePathname('/seller/', '?tab=orders'), { view: 'seller_dashboard', sellerTab: 'orders' });
  assert.deepEqual(parsePathname('/admin'), { view: 'admin_panel' });
  assert.deepEqual(parsePathname('/unknown'), { view: 'not_found' });
  assert.deepEqual(parsePathname('/dashboard'), { view: 'dashboard' });
  assert.deepEqual(parsePathname('/dashboard/'), { view: 'dashboard' });
  assert.equal(pathForView('dashboard'), '/dashboard');
});

test('catalog links preserve both the category and search and distinguish browse-all from home', () => {
  const url = new URL(pathForView('catalog', { searchQuery: '  تلفن همراه  ', categorySlug: 'digital' }), 'http://fixture.test');
  assert.deepEqual(parsePathname(url.pathname, url.search), { view: 'catalog', query: 'تلفن همراه', category: 'digital' });
  assert.equal(pathForView('catalog'), '/?category=all');
  assert.deepEqual(parsePathname('/', '?category=all'), { view: 'catalog', category: 'all' });
  assert.deepEqual(parsePathname('/'), { view: 'customer' });
  assert.deepEqual(parsePathname(pathForView('categories_tree')), { view: 'categories_tree' });
});

test('public account and information routes stay within their URL scope', () => {
  const wishlist = pathForView('customer_wishlist', { storeSlug: 'mone' });
  assert.equal(wishlist, '/store/mone/account/wishlist');
  assert.deepEqual(parsePathname(wishlist), { view: 'customer_wishlist', storeSlug: 'mone' });
  assert.equal(pathForView('customer_wishlist'), '/account/wishlist');
  assert.equal(pathForView('static_page', { storeSlug: 'mone', staticPageKey: 'terms' }), '/store/mone/terms');
  assert.deepEqual(parsePathname('/store/mone/terms'), { view: 'static_page', staticPageKey: 'terms', storeSlug: 'mone' });
  assert.deepEqual(parsePathname('/terms'), { view: 'static_page', staticPageKey: 'terms' });
  assert.equal(pathForStoreDomain('/', 'mone'), '/store/mone');
  assert.equal(pathForStoreDomain('/account/orders', 'mone'), '/store/mone/account/orders');
  assert.equal(pathForStoreDomain('/terms', 'mone'), '/store/mone/terms');
  assert.equal(pathForStoreDomain('/store/other/account', 'mone'), '/store/mone');
  assert.equal(pathForStoreDomain('/product/item/', 'mone'), '/store/mone/product/item/');
  assert.equal(pathForStoreDomain('/store/mone/product/item/', 'mone'), '/store/mone/product/item/');
  assert.equal(pathForStoreDomain('/store/MonE/product/item/', 'mone'), '/store/mone/product/item/');
  assert.equal(pathForStoreDomain('/seller', 'mone'), '/seller');
});

test('collaboration landing pages have addresses that survive reload', () => {
  assert.equal(pathForView('join'), '/join');
  assert.deepEqual(parsePathname('/join'), { view: 'join' });
  assert.equal(pathForView('supplier_landing'), '/become-supplier');
  assert.equal(pathForView('dropshipper_landing'), '/become-seller');
  assert.deepEqual(parsePathname('/become-supplier'), { view: 'supplier_landing' });
  assert.deepEqual(parsePathname('/become-seller'), { view: 'dropshipper_landing' });
});

test('previously issued seller invitations lead to onboarding and storefront attribution stays scoped', () => {
  assert.deepEqual(parsePathname('/', '?ref=DRUP-7D309C21'), { view: 'dropshipper_landing' });
  assert.deepEqual(parsePathname('/', '?ref=batch-eight-store'), { view: 'customer' });
  assert.deepEqual(parsePathname('/store/batch-eight-store', '?ref=batch-eight-store'), {
    view: 'seller_storefront', slug: 'batch-eight-store', unsubscribe: false,
  });
});

test('the central shop alias resolves to the central route and never a reseller storefront', () => {
  assert.deepEqual(parsePathname('/store/central'), { view: 'customer' });
  assert.deepEqual(parsePathname('/store/central', '?category=gold'), { view: 'catalog', category: 'gold' });
  assert.equal(pathForView('seller_storefront', { storeSlug: 'central' }), '/');
  assert.deepEqual(parsePathname('/store/Central', '?panel=seller&category=gold'), { view: 'catalog', category: 'gold' });
});

test('product links retain their stable identity, localized variant code and named storefront', () => {
  const href = buildProductUrl({ id: 'product-1', slug: 'كيف ۱۲ / مدل؟ #الف', spnNumber: 123 }, 'summer-shop');
  const url = new URL(href, 'https://fixture.test');
  assert.equal(decodeURI(url.pathname), '/store/summer-shop/product/spn-123/کیف-12-مدل-الف/');
  assert.equal(url.search + url.hash, '');
  assert.deepEqual(parsePathname('/store/Summer-Shop/product/' + encodeURIComponent('spn-۱۲۳') + '/عنوان/', '?spnc=۴۵&storeSlug=other'), {
    view: 'product_detail', spnNumber: 123, spnc: '45', storeSlug: 'summer-shop',
  });
  assert.deepEqual(parsePathname('/product/legacy-item', '?spnc=۴۵&storeSlug=Summer-Shop'), {
    view: 'product_detail', id: 'legacy-item', spnc: '45', storeSlug: 'summer-shop',
  });
  assert.equal(buildProductUrl({ id: 'item #۱' }), '/product/item%20%23%DB%B1');
  const product = { id: 'prod-example', title: 'ست آچار ۹۴ تکه', slug: 'product-1793552719587', spnNumber: 456 };
  assert.equal(decodeURI(buildProductUrl(product)), '/product/spn-456/ست-آچار-94-تکه/');
  assert.equal(buildProductUrl({ ...product, slug: 'socket-set' }), '/product/spn-456/socket-set/');
});

test('invalid URL segments fail gracefully and seller query parameters cannot switch public routes', () => {
  for (const path of ['/store/%zz', '/store/a%2Fb/account', '/store/a%5Cb/terms', '/store/%zz/product/item', '/product/%A',
    '/product/spn-123/%FF', '/product/spn-123/name/other', '/store/mone/product/spn-123/name/other', '/constructor']) {
    assert.deepEqual(parsePathname(path), { view: 'not_found' }, path);
  }
  assert.deepEqual(parsePathname('/product/sample', '?storeSlug=a%2Fb'), { view: 'not_found' });
  assert.deepEqual(parsePathname('/store/Mone', '?panel=seller&tab=orders'), {
    view: 'seller_storefront', slug: 'mone', unsubscribe: false,
  });
  assert.deepEqual(parsePathname('/product/sample', '?panel=seller'), { view: 'product_detail', id: 'sample', storeSlug: undefined });
  assert.deepEqual(parsePathname('/unknown', '?panel=seller'), { view: 'not_found' });
});

test('known public and panel aliases point to stable URLs and preserve deep-link parameters', () => {
  const at = (pathname: string) => new URL(pathname, 'https://fixture.test');
  assert.deepEqual(parsePathname('/catalog', '?category=digital'), { view: 'catalog', category: 'digital' });
  assert.equal(canonicalRouteAddress(at('/catalog/')), '/?category=all');
  assert.equal(canonicalRouteAddress(at('/catalog/?q=phone&ref=partner#listing')), '/?q=phone&ref=partner#listing');
  assert.equal(canonicalRouteAddress(at('/?panel=seller&tab=builder&work=queued#editor')), '/seller?tab=template&work=queued#editor');
  assert.equal(canonicalRouteAddress(at('/store/Mone/account/orders/?lang=fa#returns')), '/store/mone/account/orders?lang=fa#returns');
  assert.equal(canonicalRouteAddress(at('/store/CENTRAL/product/item?storeSlug=mone&ref=partner')), '/product/item?ref=partner');
  assert.equal(canonicalRouteAddress(at('/store/CENTRAL?panel=seller')), '/');
  assert.equal(canonicalRouteAddress(at('/store/missing/other')), '/store/missing/other');
});

test('legacy product URLs keep variants and attribution when the same resolved product is canonicalized', () => {
  const product = { id: 'legacy-id', slug: 'کیف ۱۲', spnNumber: 123 };
  const input = new URL('https://fixture.test/product/legacy-id?spnc=SKU2&utm_source=QR&storeSlug=Mone#details');
  const canonical = canonicalProductAddress(input, product, 'mone');
  assert.equal(decodeURI(canonical), '/store/mone/product/spn-123/کیف-12/?spnc=SKU2&utm_source=QR#details');
  assert.equal(canonicalProductAddress(new URL(canonical, input), product, 'mone'), canonical);
  assert.equal(canonicalProductAddress(input, { ...product, id: 'other' }, 'mone'), input.pathname + input.search + input.hash);
  assert.equal(canonicalProductAddress(input, product, 'other'), input.pathname + input.search + input.hash);
});

test('store and referral links share the platform route and preserve campaign parameters', () => {
  const origin = 'https://shop.example.test';
  assert.equal(storePublicUrl(' Summer-Shop ', origin), origin + '/store/summer-shop');
  const url = new URL(buildStoreReferralLink('Summer-Shop', 'mobile & QR'), origin);
  assert.equal(url.pathname, '/store/summer-shop');
  assert.equal(url.searchParams.get('ref'), 'summer-shop');
  assert.equal(url.searchParams.get('utm_source'), 'mobile & QR');
  const adTarget = buildProductUrl({ id: 'item', title: 'کالای ویژه', spnNumber: 123 }, 'summer-shop');
  const ad = new URL(buildAdBannerLink(adTarget + '?spnc=OPTION2#details', 'summer-shop', 'display & QR'), origin);
  assert.equal(decodeURI(ad.pathname), '/store/summer-shop/product/spn-123/کالای-ویژه/');
  assert.equal(ad.searchParams.get('spnc'), 'OPTION2');
  assert.match(ad.searchParams.get('ad_token') ?? '', /^ad_summer-shop_/);
  assert.equal(ad.searchParams.get('utm_source'), 'display & QR');
  assert.equal(ad.hash, '#details');
});

test('store renames and variant changes preserve the exact scoped destination', () => {
  const input = new URL('https://fixture.test/store/old-shop/product/spn-123/watch/?spnc=OLD&ref=old-shop#specs');
  const renamed = resolvedStoreAddress(input, 'old-shop', 'new-shop');
  assert.equal(renamed, '/store/new-shop/product/spn-123/watch/?spnc=OLD&ref=old-shop#specs');
  assert.equal(productVariantAddress(new URL(renamed, input), 'NEW'), '/store/new-shop/product/spn-123/watch/?spnc=NEW&ref=old-shop#specs');
  assert.equal(productVariantAddress(new URL(renamed, input), null), '/store/new-shop/product/spn-123/watch/?ref=old-shop#specs');
  assert.equal(resolvedStoreAddress(input, 'different-shop', 'new-shop'), input.pathname + input.search + input.hash);
});
