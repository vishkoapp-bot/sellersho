import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Category, Product, Store } from '../../../types';
import { DEFAULT_CONTENT_LIMITS } from '../../../services/contentPolicy';
import { automaticStoreAbout, cleanTemplateCustom, invalidTemplateSection, slideInterval, storeLogo, templateDestination, templateImage } from './templateContent';
import { resolveStorefrontTarget, storefrontScope } from './templateDestinations';
import { resolveTemplateConfig, templateCustom, TEMPLATE_BLUEPRINTS } from './templateTypes';

const store = {
  id: 'my-store', name: 'خانه و زندگی', slug: 'my-shop', ownerType: 'dropshipper', activeProductIds: ['p1', 'p2'],
  ownerName: 'نام خصوصی', ownerPhone: 'شماره خصوصی', description: 'متن قدیمی', shortDescription: 'متن کوتاه', tagline: 'شعار',
} as Store;
const products = [
  { id: 'p1', title: 'دوربین', category: 'دوربین', discountPercent: 10, stock: 1 },
  { id: 'unpublished', title: 'نامرتبط', category: 'foreign' },
] as Product[];
const upload = '/static/uploads/stores/my-banner.webp';
const config = resolveTemplateConfig('tpl-modern-1', { sections: { campaign: true, deals: true, banners: false } });

test('all storefronts discard legacy contact details, unapproved badges, manually authored about, reviews, FAQ and code', () => {
  const legacy = {
    contactPhone: '+۹۸ (۲۱) ۱۲۳۴-۵۶۷۸', contactInstagram: 'https://instagram.com/sample.shop',
    aboutText: 'قدیمی', aboutTitle: 'عنوان دستی', aboutImage: upload, testimonials: [{ text: 'جعلی' }],
    faqItems: [{ q: 'فروشنده', a: 'پاسخ' }], trustItems: [{ title: 'بی‌اعتبار' }],
    javascript: 'alert(1)', css: 'background:red', html: '<a href="#">test</a>',
  };
  for (const id of Object.keys(TEMPLATE_BLUEPRINTS)) {
    const resolved = resolveTemplateConfig(id, {
      ...legacy, accentColor: 'url(https://other.invalid)', custom: { ...legacy, heroTitle: 'فروش ویژه' },
    });
    const custom = templateCustom(resolved);
    for (const key of Object.keys(legacy)) assert.ok(!Object.hasOwn(custom, key) && !Object.hasOwn(resolved, key), id + ' ' + key);
    assert.equal(custom.heroTitle, 'فروش ویژه');
    assert.equal(resolved.accentColor, '');
  }
});

test('only an uploaded store logo overrides the legacy public logo and deletion is explicit', () => {
  const legacy = { logo: '/static/uploads/products/old.webp' };
  assert.equal(storeLogo(legacy), legacy.logo);
  assert.equal(storeLogo({ logo: 'https://other.invalid/example.webp' }), '');
  for (const id of Object.keys(TEMPLATE_BLUEPRINTS)) {
    const resolved = resolveTemplateConfig(id, { custom: { logo: upload } });
    assert.equal(storeLogo(legacy, resolved.custom), upload);
    for (const logo of ['', legacy.logo, '/templates/fashion/hero.webp', '/static/uploads/stores/evil.svg', 'https://other.invalid/example.webp']) {
      const config = resolveTemplateConfig(id, { custom: { logo } });
      assert.equal(storeLogo(legacy, config.custom), '');
    }
  }
});

test('media is restricted to local WebP uploads and bundled fashion images, even in nested overrides', () => {
  assert.equal(templateImage(upload), upload);
  assert.equal(templateImage('/templates/fashion/hero.webp'), '/templates/fashion/hero.webp');
  for (const image of ['//example.org/file.webp', 'data:image/png;base64,abc', 'https://example.org/a.webp',
    '/other.webp', '/static/uploads/stores/../b.webp', upload + '?redirect', '/static/uploads/stores/example.jpg']) {
    const custom = cleanTemplateCustom({
      heroImage: image, lookbookImage: image, categoryOverrides: [{ slug: 'home', image }],
      heroSlides: [{ image, link: image }], banners: [{ image, link: image }],
    });
    assert.equal(custom.heroImage, '');
    assert.equal(custom.lookbookImage, '');
    assert.equal(custom.categoryOverrides?.[0].image, '');
    assert.equal(custom.heroSlides?.[0].image, '');
    assert.equal(custom.banners?.[0].image, '');
    assert.equal(custom.banners?.[0].link, '');
  }
});

test('plain text checks cover each editor level and respect the current admin limits', () => {
  for (const payload of ['<script>', 'https://example.com', 'sample.ir', '۰۹۱۲۱۲۳۴۵۶۷', '@seller', 'javascript:alert(1)', 'body { color:red }']) {
    for (const custom of [
      { announcementText: payload }, { heroTitle: payload }, { heroCtaText: payload },
      { heroSlides: [{ subtitle: payload }] }, { banners: [{ title: payload }] },
      { categoryOverrides: [{ slug: 'home', label: payload }] }, { lookbookSubtitle: payload },
    ]) {
      assert.ok(invalidTemplateSection(custom, DEFAULT_CONTENT_LIMITS), payload);
      assert.ok(!JSON.stringify(cleanTemplateCustom(custom)).includes(payload));
    }
  }
  assert.equal(invalidTemplateSection({ heroCtaText: 'کالا' }, { ...DEFAULT_CONTENT_LIMITS, button: 3 }), 'hero');
  assert.equal(invalidTemplateSection({ heroCtaText: 'کالا' }, { ...DEFAULT_CONTENT_LIMITS, button: 4 }), undefined);
  assert.deepEqual([1, 2, 3, 5, 6, '1'].map(slideInterval), [1, 2, 3, 5, 3, 3]);
});

test('same-store destinations cannot point to an offsite or cross-store URL and do not require page-one products', () => {
  const scope = storefrontScope({ store, config, products, categorySlugs: ['extra'] });
  for (const value of ['javascript:alert(1)', '//elsewhere.test', 'https://example.org', '/store/other',
    '/product/p1', '#unknown', 'category://another', 'product:..', 'category:../../x', 'product:p1?x', 'page:contact']) {
    assert.equal(templateDestination(value), '');
    assert.equal(resolveStorefrontTarget(value, scope), undefined);
  }
  for (const value of ['', '#campaign', '#banners', '#timedDeals', '#faq', 'product:unpublished', 'category:foreign']) {
    assert.equal(resolveStorefrontTarget(value, scope), undefined, value);
  }
  for (const [value, expected] of [['page:home', ''], ['#products', '#products'], ['#about', '#about'],
    ['#deals', '#deals'], ['product:p1', '/product/p1'], ['product:p2', '/product/p2'],
    ['category:دوربین', '#category:' + encodeURIComponent('دوربین')], ['category:extra', '#category:extra']]) {
    const target = resolveStorefrontTarget(value, scope);
    assert.equal(target?.href, '/store/my-shop' + expected);
    assert.equal(new URL(target!.href, 'https://custom.example').origin, 'https://custom.example');
  }
  for (const slug of ['', 'central', '..', 'a/b']) {
    assert.equal(resolveStorefrontTarget('product:p1', { ...scope, store: { ...store, slug } }), undefined);
  }
});

test('disabled catalogue suppresses category links, timed offers require an active matching product', () => {
  const hidden = storefrontScope({ store, config: resolveTemplateConfig('tpl-modern-1', { sections: { products: false } }), products });
  assert.equal(resolveStorefrontTarget('category:دوربین', hidden), undefined);
  assert.equal(resolveStorefrontTarget('page:products', hidden), undefined);
  for (const [id, seconds, active] of [['p1', 60, true], ['p1', -60, false], ['unpublished', 60, false]] as const) {
    const sellerDealsWidgetConfig = {
      productIds: [id], endsAt: new Date(Date.now() + seconds * 1000).toISOString(), title: 'جشنواره', countdownHours: 1,
    };
    const scope = storefrontScope({ store: { ...store, sellerDealsWidgetConfig }, config, products });
    assert.equal(!!resolveStorefrontTarget('#timedDeals', scope), active);
    assert.equal(!!resolveStorefrontTarget('#campaign', scope), active);
  }
});

test('automatic introductions use only public store identity and categories in the published assortment', () => {
  const text = automaticStoreAbout(store, products, [
    { slug: 'دوربین', title: 'عکاسی' }, { slug: 'foreign', title: 'غیرمجاز' },
  ] as Category[]);
  assert.match(text, /خانه و زندگی/);
  assert.match(text, /عکاسی/);
  assert.doesNotMatch(text, /غیرمجاز|متن|خصوصی|شعار/);
  assert.doesNotMatch(automaticStoreAbout({ ...store, name: '@seller' }, []), /@seller/);
});
