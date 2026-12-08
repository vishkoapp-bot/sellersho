import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStoreReferralLink } from './attributionTokens';
import { buildProductUrl, parsePathname, pathForStoreDomain, pathForView, shouldLookupStoreDomain, storePublicUrl } from './routing';

test('store domain resolution is only needed for a DNS hostname', () => {
  for (const host of ['46.249.98.190', '[2001:db8::1]', 'localhost']) assert.equal(shouldLookupStoreDomain(host), false);
  for (const host of ['shop.example.com', 'xn--mgbh0fb.example']) assert.equal(shouldLookupStoreDomain(host), true);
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
  assert.equal(orders, '/?panel=seller&tab=orders');
  assert.deepEqual(parsePathname('/', orders.slice(1)), { view: 'seller_dashboard', sellerTab: 'orders' });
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
  assert.equal(pathForStoreDomain('/seller', 'mone'), '/seller');
});

test('collaboration landing pages have addresses that survive reload', () => {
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
  for (const path of ['/store/%zz', '/store/a%2Fb/account', '/store/a%5Cb/terms', '/store/%zz/product/item', '/product/%A', '/constructor']) {
    assert.deepEqual(parsePathname(path), { view: 'not_found' }, path);
  }
  assert.deepEqual(parsePathname('/product/sample', '?storeSlug=a%2Fb'), { view: 'not_found' });
  assert.deepEqual(parsePathname('/store/Mone', '?panel=seller&tab=orders'), {
    view: 'seller_storefront', slug: 'mone', unsubscribe: false,
  });
  assert.deepEqual(parsePathname('/product/sample', '?panel=seller'), { view: 'product_detail', id: 'sample', storeSlug: undefined });
  assert.deepEqual(parsePathname('/unknown', '?panel=seller'), { view: 'not_found' });
});

test('store and referral links share the platform route and preserve campaign parameters', () => {
  const origin = 'https://shop.example.test';
  assert.equal(storePublicUrl(' Summer-Shop ', origin), origin + '/store/summer-shop');
  const url = new URL(buildStoreReferralLink('Summer-Shop', 'mobile & QR'), origin);
  assert.equal(url.pathname, '/store/summer-shop');
  assert.equal(url.searchParams.get('ref'), 'summer-shop');
  assert.equal(url.searchParams.get('utm_source'), 'mobile & QR');
});
