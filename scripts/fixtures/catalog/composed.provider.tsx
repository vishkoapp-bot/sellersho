import React from 'react';
import { OFFICIAL_NICHES } from '../../../src/data/niches';
import { createRoot } from 'react-dom/client';
import { App, AppContent } from '../../../src/App';
import { AuthProvider, useAuth } from '../../../src/context/AuthContext';
import { ProductProvider } from '../../../src/context/ProductContext';
import { CartProvider } from '../../../src/context/CartContext';
import { SellerOnboardingProvider } from '../../../src/context/SellerOnboardingContext';
import { OrderProvider, useOrders } from '../../../src/context/OrderContext';
import { FinanceProvider } from '../../../src/context/FinanceContext';
import { WarehouseProvider } from '../../../src/context/WarehouseContext';
import { StoreProvider, useStore } from '../../../src/context/StoreContext';
import { ToastProvider, useToast } from '../../../src/context/ToastContext';
import { CartOrderSuccess } from '../../../src/components/CartOrderSuccess';
import { HelpExplainer } from '../../../src/components/common/HelpExplainer';
import { OrderDetailModal } from '../../../src/components/common/OrderDetailModal';
import { shippingApi } from '../../../src/services/shippingApi';
import type { Order, Store } from '../../../src/types';
import type { ActiveView } from '../../../src/context/storeContextTypes';
import '../../../src/index.css';
import { authApi } from '../../../src/services/authApi';
import { ApiError } from '../../../src/services/apiClient';
import { bannersApi } from '../../../src/services/bannersApi';
import { catalogApi, type ProductDto } from '../../../src/services/catalogApi';
import { storeApi, type SellerProductCandidate } from '../../../src/services/storeApi';
import type { DiscountCode, DiscountCodePayload } from '../../../src/services/storeApi';

const params = new URLSearchParams(window.location.search);
history.replaceState(null, '', params.get('route') || '/');
const routeParams = new URLSearchParams(window.location.search);
const campaignSignup = routeParams.has('campaign-signup');
const matrixRole = routeParams.get('access-fixture-role');
const matrixCaps = matrixRole === null ? undefined : (routeParams.get('access-fixture-caps') ?? '').split(',').filter(Boolean);
const hasWarehouse = routeParams.has('warehouse');
const hasAdmin = routeParams.has('admin');
const staleWarehouseRole = routeParams.has('stale-warehouse-role');
const adminAccess = routeParams.get('admin');
const adminRole = adminAccess === 'finance' ? 'finance_specialist' : adminAccess === 'super' ? 'super_admin' : 'admin';
const role = matrixRole ?? (hasAdmin ? adminRole : hasWarehouse || routeParams.has('warehouse-otp') || staleWarehouseRole ? 'warehouse_staff' : 'customer');
const hasSeller = routeParams.has('seller') || matrixCaps?.includes('seller');
const hasSupplier = routeParams.has('supplier') || matrixCaps?.includes('supplier');
const fixtureImages = [
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQkE8GAAEdAKsz/POGAAAAAElFTkSuQmCC',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOIdfkBAAKbAZrQLohoAAAAAElFTkSuQmCC',
];

const capabilities: string[] = matrixCaps ?? (staleWarehouseRole ? ['customer', 'seller', 'supplier'] : [role]);
if (matrixRole && !routeParams.has('access-fixture-otp')) localStorage.setItem('seler_sho_jwt_token', 'fixture-matrix-token');
if (hasAdmin || staleWarehouseRole) localStorage.setItem('seler_sho_jwt_token', 'fixture-existing-token');
if (hasWarehouse) localStorage.setItem('seler_sho_jwt_token', 'fixture-warehouse-token');
if (hasSeller) {
  if (!routeParams.has('access-fixture-otp')) localStorage.setItem('seler_sho_jwt_token', 'fixture-seller-token');
  if (!matrixCaps) capabilities.push('seller');
}
if (hasSupplier || routeParams.has('multi-role')) {
  if (!routeParams.has('access-fixture-otp')) localStorage.setItem('seler_sho_jwt_token', 'fixture-supplier-token');
  if (!matrixCaps) capabilities.push('supplier');
  localStorage.setItem('sellersho:supplier-propose-draft:v1', JSON.stringify({
    version: 1,
    step: 4,
    images: fixtureImages,
  }));
}

const products = Array.from({ length: 24 }, (_, index) => ({
  id: `batch8-product-${index}`,
  title: index < 2 ? `کالای دیجیتال نمونه ${index}` : `کالای عمومی نمونه ${index}`,
  category: index < 2 ? 'digital' : index === 2 ? 'mobile' : 'home',
  description: 'توضیحات کالای نمونه',
  price: 100000 + index * 2000,
  originalPrice: 100000 + index * 2000,
  stock: 10,
  isOriginal: index < 3,
  isActive: true,
  image: '/templates/fashion/knitwear.webp',
} as ProductDto));
const tapinCheckout = routeParams.has('tapin-checkout');
if (tapinCheckout) {
  Object.assign(products[0], {
    id: 'p-tapin', title: 'رژ لب جامد این لی مدل Rebel Red شماره ۳۱۰',
    price: 752400, originalPrice: 752400, stock: 111, image: '',
  });
}
if (routeParams.has('product-links')) {
  Object.assign(products[0], { spnNumber: 10000001, slug: 'product-1793551139824' });
}
if (routeParams.has('modern-stock-filter')) products[1].stock = 0;
if (routeParams.has('joy-title')) {
  Object.assign(products[0], {
    id: 'jm-79536',
    title: 'دستگاه تصفیه آب 8 مرحله ای O2 press مدل OP_X8 به همراه پک 3 عددی فیلتر اضافه – آب شیرین کن',
    brand: 'O2 press',
    isOriginal: !routeParams.has('unconfirmed'),
  });
}
if (routeParams.has('storefront-catalog')) {
  Object.assign(products[10], { title: 'دوربین کمیاب ویترین', category: 'camera' });
  products[11].category = 'camera';
}
if (routeParams.has('modern-support-order')) {
  products.slice(3, 8).forEach((product, index) => {
    product.category = ['پوشاک', 'زیبایی', 'خانه', 'ورزش', 'کتاب'][index];
  });
}
if (routeParams.has('promo-badges')) {
  Object.assign(products[0], {
    campaignName: 'پیشنهاد شگفت‌انگیز پایان هفته برای کالاهای دیجیتال',
    originalPrice: 125000,
    discountPercent: 20,
    isOriginal: false,
  });
}
if (routeParams.has('pdp-flow')) {
  const stock = routeParams.has('sold-out') ? 0 : 4;
  Object.assign(products[0], {
    productType: 'variable',
    stock,
    image: fixtureImages[0],
    images: fixtureImages,
    variants: [
      { id: 'pdp-stone', name: 'سنگی', spnc: 'PDP-STONE', spncNumber: routeParams.has('variant-numbers') ? 20000001 : undefined, attributes: {}, minCartQty: 2, stock },
      { id: 'pdp-forest', name: 'سبز', spnc: 'PDP-FOREST', spncNumber: routeParams.has('variant-numbers') ? 20000002 : undefined, attributes: {}, minCartQty: 1, stock: Math.min(stock, 1) },
    ],
    variantPrices: {
      'pdp-stone': { price: 100000, originalPrice: 100000, discountPercent: 0 },
      'pdp-forest': { price: 150000, originalPrice: 180000, discountPercent: 17 },
    },
  });
}
if (routeParams.has('legacy-parent')) {
  const product = products[0];
  Object.assign(product, {
    productType: 'legacy',
    title: 'فیلتر روغن موتور',
    variants: [
      { id: 'legacy-parent', name: 'فیلتر روغن موتور', spnc: 'LEGACY-PARENT', isDefault: true, stock: 150, attributes: {} },
      { id: 'legacy-sport', name: 'اسپرت', spnc: 'LEGACY-SPORT', stock: 60, attributes: { type: 'اسپرت' } },
      { id: 'legacy-standard', name: 'استاندارد', spnc: 'LEGACY-STANDARD', stock: 90, attributes: { type: 'استاندارد' } },
    ],
    variantPrices: {
      'legacy-parent': { price: 100000, originalPrice: 100000, discountPercent: 0 },
      'legacy-sport': { price: 150000, originalPrice: 150000, discountPercent: 0 },
      'legacy-standard': { price: 120000, originalPrice: 120000, discountPercent: 0 },
    },
  });
}
const central = { id: tapinCheckout ? 'store-central' : 'fixture-central', slug: 'central', name: 'فروشگاه مرکزی', ownerType: 'central' as const };
const seller = {
  id: 'fixture-store', slug: 'batch-eight-store', name: 'فروشگاه نمونه', ownerType: 'dropshipper',
  referralCode: 'DRUP-7D309C21',
  activeProductIds: products.map(product => product.id), templateId: routeParams.has('fashion') ? 'tpl-fashion-1' : `tpl-${routeParams.get('template') || 'electronic'}-1`,
  ...(routeParams.has('fashion') ? {
    templateConfig: {
      custom: {
        heroTitle: 'لباس‌هایی برای هر روز',
        heroSubtitle: 'پوشاک و اکسسوری برای استایل روزمره',
        heroImage: '/templates/fashion/hero.webp',
        lookbookTitle: 'بافت‌های سبک برای روزهای خنک',
        lookbookImage: '/templates/fashion/knitwear.webp',
      },
    },
  } : routeParams.has('theme-customization') ? {
    templateConfig: {
      accentColor: '#31556c',
      custom: {
        heroTitle: 'عنوان سفارشی بنر',
        announcementText: 'پیام سفارشی فروشگاه',
        categoriesTitle: 'دسته‌های سفارشی',
        categoriesCount: 1,
        categoryOverrides: [{ slug: 'home', label: 'خانه و زندگی فروشگاه' }],
        productsTitle: 'کاتالوگ سفارشی',
      },
    },
  } : routeParams.has('modern-support-order') ? {
    templateConfig: {
      sections: ['trustStrip', 'featured', 'faq', 'newsletter', 'products', 'hero', 'brands', 'categoryRail'].map(key => ({ key, enabled: true })),
      custom: {
        trustItems: [{ title: 'امکان پیگیری سفارش', subtitle: 'وضعیت سفارش را در حساب خود ببینید.' }],
        faqItems: [{ q: 'ارسال چقدر طول می‌کشد؟', a: 'زمان ارسال در سبد خرید مشخص می‌شود.' }],
      },
    },
  } : {}),
  signedContractVersion: routeParams.has('renew-contract') ? 1 : 2,
  activePlanId: routeParams.has('multi-store') ? 'vip' : undefined,
} as Store & { activeProductIds: string[] };
if (routeParams.has('modern-hidden-options')) {
  seller.templateConfig = { custom: {
    showSearch:false, showMenuImage:false, showRelated:false, showCartOffers:false, showGuide:false,
  } };
}
if (routeParams.has('store-contact')) {
  const config = seller.templateConfig ?? {};
  seller.templateConfig = { ...config, custom: {
    ...(config.custom as object | undefined),
    contactPhone: '۰۲۱-۱۲۳۴۵۶۷۸',
    contactInstagram: '@sample.shop',
  } };
}
if (routeParams.has('template-links')) {
  seller.templateConfig = {
    sections: { announcement: true, hero: true, banners: true, lookbook: true, about: true, faq: true, testimonials: true, trustStrip: true },
    custom: {
      logo: '/static/uploads/stores/fixture-upload.webp',
      announcementText: 'پیام فروشگاه', announcementLink: 'category:digital',
      heroCtaText: 'دکمهٔ مستقل', heroCtaLink: '#about',
      heroSlides: [
        { title: 'اسلاید اول', image: '/templates/fashion/hero.webp', link: 'product:batch8-product-0' },
        { title: 'اسلاید دوم', image: '/templates/fashion/knitwear.webp', link: '' },
      ],
      banners: [
        { title: 'بنر دسته', image: '/templates/fashion/categories.webp', link: 'category:mobile' },
        { title: 'بنر کالای دیگر', image: '/templates/fashion/hero.webp', link: 'product:batch8-product-15' },
        { title: 'بنر قدیمی', image: '/templates/fashion/knitwear.webp', link: 'https://other.invalid' },
        { title: 'تصویر بیرونی', image: 'https://other.invalid/image.webp', link: 'page:home' },
      ],
      lookbookTitle: 'مجموعهٔ ویژه', lookbookImage: '/templates/fashion/hero.webp', lookbookLink: 'product:not-published',
      faqItems: [{ q: 'پرسش دستی', a: 'پاسخ دستی' }], testimonials: [{ name: 'مشتری', text: 'نظر دستی' }],
      trustItems: [{ title: 'نشان دستی' }], aboutText: 'معرفی دستی', contactInstagram: '@legacy',
    },
  };
}
const promoWidget = routeParams.get('promotion-widget');
const promoItem = { ...products[20], title: 'کالای اختصاصی پیشنهاد', price: 150000, originalPrice: 150000, baseCostB: 100000 };
if (promoWidget === 'active' || promoWidget === 'expired') {
  seller.sellerDealsWidgetConfig = {
    title: 'پیشنهاد محلی فروشگاه', productIds: [promoItem.id], countdownHours: 2,
    endsAt: new Date(Date.now() + (promoWidget === 'active' ? 7200000 : -7200000)).toISOString(),
    discounts: { [promoItem.id]: 15 },
  };
}
const secondStore = routeParams.has('multi-store')
  ? { ...seller, id: 'fixture-second-store', slug: 'second-store', name: 'فروشگاه دوم' }
  : null;
const drp33 = routeParams.get('drp33');
const drp3132 = routeParams.get('drp3132');
let drpAssortment: ProductDto[] | undefined;
const variantProduct: ProductDto = {
  ...products[0],
  title: 'کالای تنوع‌دار DRP-33',
  productType: 'variable',
  nicheIds: ['niche-audio'],
  baseCostB: 100000,
  variants: [{
    id: 'drp33-variant', name: 'تنوع نمونه', variantName: 'تنوع نمونه',
    spnc: 'DRP33', attributes: {}, isDefault: true, stock: 10,
    supplierBaseCost: 100000, minCartQty: 1, maxCartQty: null,
  }],
};
const plainProduct: ProductDto = {
  ...products[1], title: 'کالای ساده DRP-33', nicheIds: ['niche-audio'], baseCostB: 100000,
};
if (drp33) {
  Object.assign(seller, {
    selectedNicheIds: ['niche-audio'],
    productPriceOverrides: { [variantProduct.id]: 15, [plainProduct.id]: 15 },
  });
}
let drp33Override = ['override', 'locked', 'failure', 'missing'].includes(drp33 ?? '') ? 15 : undefined;
let drp33Visible = false;
const user = { id: 'fixture-user', mobile: '09120000000', fullName: routeParams.has('legacy-account-name')
  ? sessionStorage.getItem('fixture-account-name') ?? 'کاربر جدید' : 'کاربر نمونه', role: role, capabilities };

let release: ((outcome: 'success' | 'error') => void) | undefined;
let holdInitialProfile = routeParams.has('holdInitialProfile');
let rejectInitialProfile = routeParams.has('rejectInitialProfile');
let resolveInitialProfile: (() => void) | undefined;
const fixture = {
  get planOfferReads() { return offerReads; },
  registrations: 0,
  activeSellerContractVersion: 2,
  activeSupplierContractVersion: 2,
  sellerContractUnavailable: routeParams.has('seller-contract-unavailable'),
  sellerContractInvalid: routeParams.has('seller-contract-invalid'),
  sellerContractUnpublished: routeParams.has('seller-contract-unpublished'),
  supplierContractInvalid: routeParams.has('supplier-contract-invalid'),
  supplierContractUnavailable: routeParams.has('supplier-contract-unavailable'),
  registrationRequest: undefined as Parameters<typeof storeApi.registerStore>[0] | undefined,
  verifications: 0,
  supplierNotificationReads: 0,
  catalogReads: 0,
  publicStoreReads: 0,
  ownerReadFailureStatus: null as number | null,
  ownerReads: 0,
  ownerReadFailures: 0,
  supplierSignupRequests: 0,
  supplierSignupMessages: 0,
  initialProfilePending: () => resolveInitialProfile !== undefined,
  finishInitialProfile: () => {
    const finish = resolveInitialProfile;
    resolveInitialProfile = undefined;
    finish?.();
  },
  rejectRegistration: false as false | true | 'store_slug_taken' | 'store_plan_limit',
  failRefreshAfterRegistration: false,
  pending: false,
  shipping: 0,
  effectiveMarginReads: 0,
  variantOverrideClears: 0,
  finish: (outcome: 'success' | 'error' = 'success') => release?.(outcome),
};
if (drp3132 !== null) {
  if (campaignSignup) seller.activeProductIds = [];
  const nicheStorageKey = 'batch8:drp31:niches';
  seller.selectedNicheIds = JSON.parse(localStorage.getItem(nicheStorageKey) ?? '["niche-smartwatch"]');
  // A real persisted storefront can predate a taxonomy ID rename. Keep this
  // fixture independent from localStorage so DRP-31 exercises that exact
  // recovery path on every run.
  if (drp3132 === 'stale-saved-niche') seller.selectedNicheIds = ['niche-audio'];
  if (drp3132 === 'topics') {
    if (routeParams.has('three-saved')) seller.activeProductIds = products.slice(0, 3).map(product => product.id);
    if (routeParams.has('full-catalog')) seller.activeProductIds = products.map(product => product.id);
    Object.assign(products[0], { title: 'غذای خشک گربه', category: 'food-for-cats', baseCostB: 50000, nicheIds: [] });
    Object.assign(products[1], { title: 'ظرف آب گربه', category: 'bowl', baseCostB: 50000, nicheIds: ['niche-audio'] });
    Object.assign(products[2], { title: 'کولهٔ کوهنوردی', category: 'climbing' });
  }
  if (drp3132 === 'covered-topics') {
    Object.assign(products[0], { title: 'ساعت فروشگاه نمونه', category: 'smart-watch', nicheIds: [] });
    Object.assign(products[1], { title: 'مچ‌بند فروشگاه نمونه', category: 'smartband', nicheIds: [] });
    Object.assign(products[2], { title: 'نمایشگر فروشگاه نمونه', category: 'monitor', nicheIds: [] });
  }
  if (drp3132 === 'undo') seller.activeProductIds.push('drp32-headphone');

  const candidates: SellerProductCandidate[] = [
    { id: 'drp32-headphone', title: 'هدفون بی‌سیم تست', imageUrl: fixtureImages[0], isActive: drp3132 === 'two-ready' },
    { id: 'drp32-speaker', title: 'اسپیکر بلوتوثی تست', imageUrl: fixtureImages[0], isActive: true },
    { id: 'drp32-watch', title: 'ساعت مچی تست', imageUrl: fixtureImages[0], isActive: true },
  ];
  if (routeParams.has('choose-models')) {
    candidates[1].pricing = {
      referenceCost: 50000, suggestedPrice: 52500, estimatedMargin: 2500, isVariable: true,
      variantPrices: [{ variantId: 'm0', referenceCost: 50000, finalPrice: 52500 }],
    };
  }
  if (drp3132 === 'bulk') {
    for (let index = 1; index <= 101; index += 1) {
      const suffix = String(index).padStart(3, '0');
      candidates.push({ id: `drp32-bulk-${suffix}`, title: `کالای سری ${suffix}`, imageUrl: fixtureImages[0], isActive: true });
    }
  }
  const candidateDtos: ProductDto[] = candidates.map(({ imageUrl, ...product }) => ({
    ...products[0], ...product, baseCostB: 50000, nicheIds: [product.id === 'drp32-watch' ? 'niche-smartwatch' : 'niche-audio'],
    category: 'digital', stock: 10, image: imageUrl,
  }));
  const assortment = [...products, ...candidateDtos];
  drpAssortment = assortment;
  const drpFixture = Object.assign(fixture, {
    settingsPuts: [] as Array<{ slug: string; config: Record<string, unknown> }>,
    productsPuts: [] as Array<{ slug: string; productIds: string[] }>,
    candidateCalls: [] as Array<Parameters<typeof storeApi.getSellerProductCandidates>[0]>,
    settingsInFlight: 0,
    settingsMaxInFlight: 0,
    failNextSettingsPut: false,
    failNextProductsPut: false,
    staleCandidateIds: [] as string[],
    staleCandidateIdsOnProductsFailure: [] as string[],
    settingsDelayMs: 0,
    simulateExternalAdd: (id: string) => {
      if (!seller.activeProductIds.includes(id)) seller.activeProductIds = [...seller.activeProductIds, id];
    },
  });

  catalogApi.fetchAllProductPages = async () => drp3132 === 'pending-assortment' ? new Promise(() => {}) : ({
    items: assortment.filter((product) => seller.activeProductIds.includes(product.id)),
    complete: true,
    includeInactiveApplied: true,
  });
  storeApi.saveStoreSettings = async (slug, config) => {
    drpFixture.settingsPuts.push({ slug, config });
    drpFixture.settingsInFlight += 1;
    drpFixture.settingsMaxInFlight = Math.max(drpFixture.settingsMaxInFlight, drpFixture.settingsInFlight);
    try {
      if (drpFixture.settingsDelayMs) await new Promise((resolve) => setTimeout(resolve, drpFixture.settingsDelayMs));
      if (drpFixture.failNextSettingsPut) {
        drpFixture.failNextSettingsPut = false;
        throw new ApiError(400, '{"error":"Invalid input"}', null);
      }
      seller.selectedNicheIds = config.selectedNicheIds as string[];
      localStorage.setItem(nicheStorageKey, JSON.stringify(seller.selectedNicheIds));
      return { ...seller };
    } finally {
      drpFixture.settingsInFlight -= 1;
    }
  };
  storeApi.saveStoreProducts = async (slug, productIds, _required, selectedVariantIds) => {
    Object.assign(fixture, { selectedVariantIds });
    drpFixture.productsPuts.push({ slug, productIds: [...productIds] });
    if (drpFixture.failNextProductsPut) {
      drpFixture.failNextProductsPut = false;
      drpFixture.staleCandidateIds.push(...drpFixture.staleCandidateIdsOnProductsFailure);
      drpFixture.staleCandidateIdsOnProductsFailure = [];
      throw new ApiError(400, '{"error":"Invalid input"}', null);
    }
    seller.activeProductIds = [...productIds];
    return { ...seller };
  };
  storeApi.getSellerProductCandidates = async (params) => {
    drpFixture.candidateCalls.push(params);
    const available = candidates.filter(product => !seller.activeProductIds.includes(product.id))
      .filter(product => !params.topicIds?.length ||
        (product.id === 'drp32-speaker' && params.topicIds.includes('category:cats')) ||
        candidateDtos.find(dto => dto.id === product.id)
        ?.nicheIds?.some(id => params.topicIds?.includes(id)))
      .map(product => params.inStockOnly === undefined ? product
        : { ...product, inStock: product.isActive && (product.id !== 'drp32-watch' || drp3132 === 'topics') })
      .filter(product => !params.inStockOnly || product.inStock);
    if (params.availableFirst) available.sort((a, b) => Number(b.inStock) - Number(a.inStock));
    if (params.ids) {
      if (params.ids.length > 100) throw new ApiError(400, '{"error":"Invalid input"}', null);
      const eligible = available.filter(({ id }) => params.ids?.includes(id) && !drpFixture.staleCandidateIds.includes(id));
      return { success: true, products: eligible.slice(0, params.limit ?? 50), nextCursor: null, hasMore: eligible.length > (params.limit ?? 50) };
    }
    const query = params.q;
    const matches = query ? available.filter(({ title }) => title.includes(query)) : available;
    if (drp3132 === 'bulk') {
      const start = Number(params.cursor ?? 0);
      const end = start + (params.limit ?? 50);
      const hasMore = matches.length > end;
      return { success: true, products: matches.slice(start, end), nextCursor: hasMore ? String(end) : null, hasMore };
    }
    if (drp3132 === 'paging' && params.cursor === 'drp32-cursor-1') {
      return { success: true, products: matches.slice(2), nextCursor: null, hasMore: false };
    }
    if (drp3132 === 'paging' && matches.length > 2) {
      return { success: true, products: matches.slice(0, 2), nextCursor: 'drp32-cursor-1', hasMore: true };
    }
    return { success: true, products: matches, nextCursor: null, hasMore: false };
  };
}
Object.assign(window, { batch8Fixture: fixture });

storeApi.getAllStores = async () => {
  fixture.publicStoreReads++;
  return [central] as Awaited<ReturnType<typeof storeApi.getAllStores>>;
};
let registeredSeller = false;
storeApi.getOwnedStores = async () => {
  if (fixture.ownerReadFailureStatus !== null && registeredSeller && ++fixture.ownerReads === 2) {
    fixture.ownerReadFailures++;
    throw new ApiError(fixture.ownerReadFailureStatus, 'پاسخ فروشگاه دریافت نشد.');
  }
  return hasSeller || registeredSeller
    ? [drp3132 === null ? seller : { ...seller }, ...(secondStore ? [secondStore] : [])]
    : [];
};
storeApi.getStoreBySlug = async slug => [central, seller, secondStore]
  .find(store => store?.slug === (slug === 'retired-batch-eight-store' ? seller.slug : slug)) as Awaited<ReturnType<typeof storeApi.getStoreBySlug>>;
if (routeParams.has('appearance-fixture')) {
  storeApi.getStoreTemplates = async () => ({ templates: [
    { id: seller.templateId!, name: 'قالب آزمایشی', description: '', thumbnailUrl: '', isActive: true },
  ] });
  storeApi.getSellerStoreTemplate = async () => ({
    storeId: seller.id,
    templateId: seller.templateId!,
    templateConfig: seller.templateConfig ?? {},
  });
}
if (routeParams.has('renew-contract')) {
  storeApi.saveStoreSettings = async (_slug, config) => {
    if (config.signedContractVersion !== fixture.activeSellerContractVersion) {
      throw new ApiError(409, 'نسخهٔ قرارداد تغییر کرده است. متن جدید را بخوان و دوباره تأیید کن.', { code: 'contract_version_changed' });
    }
    seller.signedContractVersion = Number(config.signedContractVersion);
    return seller;
  };
}
const registerStore = storeApi.registerStore;
storeApi.registerStore = async (payload) => {
  if (!fixture.rejectRegistration) return registerStore(payload);
  fixture.registrations += 1;
  fixture.registrationRequest = payload;
  if (typeof fixture.rejectRegistration === 'string') {
    throw new ApiError(409, 'Registration conflict', { code: fixture.rejectRegistration });
  }
  throw new ApiError(401, '{"error":"Unauthorized"}', null);
};
if (!routeParams.has('fixture-otp-wire')) authApi.sendOTP = async () => ({ message: 'Fixture OTP' }) as Awaited<ReturnType<typeof authApi.sendOTP>>;
authApi.verifyOTP = async (mobile, code) => {
  if (routeParams.has('multi-role')) user.mobile = mobile;
  fixture.verifications += 1;
  if (campaignSignup && (code !== '1234' || !/^09[0-9]{9}$/.test(mobile))) {
    throw new ApiError(400, 'Invalid code');
  }
  return { token: 'fixture-token', user } as Awaited<ReturnType<typeof authApi.verifyOTP>>;
};
authApi.getMe = async () => {
  if (holdInitialProfile) {
    holdInitialProfile = false;
    await new Promise<void>(resolve => { resolveInitialProfile = resolve; });
  } else {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (fixture.failRefreshAfterRegistration && fixture.registrations > 0) {
    fixture.failRefreshAfterRegistration = false;
    throw new ApiError(0, 'Fixture session unavailable after store creation');
  }
  if (rejectInitialProfile) {
    rejectInitialProfile = false;
    throw new ApiError(0, 'Fixture session unavailable');
  }
  const updated = registeredSeller ? [...capabilities, 'seller'] : capabilities;
  return { ...user, userId: user.id, capabilities: updated } as Awaited<ReturnType<typeof authApi.getMe>>;
};
authApi.updateProfileName = async fullName => {
  sessionStorage.setItem('fixture-account-name', fullName);
  user.fullName = fullName;
  return { ...user, userId: user.id };
};
if (hasSupplier) {
  authApi.getSupplierProfile = async () => ({
    id: 'fixture-supplier',
    company_name: 'شرکت نمونه',
    warehouse_city: 'تهران',
    warehouse_city_confirmed: true,
    permissions: routeParams.has('orders-only') ? ['orders.manage'] : ['supplier.manage'],
    signedContractVersion: routeParams.has('current-supplier-contract') || routeParams.has('multi-role') ? 2 : 1,
  });
}
bannersApi.getBanners = async position => {
  if (!['hero', 'secondary', 'promo', 'tile'].includes(position)) return [];
  if (position === 'hero' && routeParams.has('editorial')) return [{
    id: 'editorial-digital', title: 'دیجیتال برای هر روز', subtitle: 'موبایل، هدفون و لوازم جانبی',
    imageUrl: '/static/uploads/banners/selersho-editorial-digital-v1.webp',
    linkUrl: '/?category=digital', position, sortOrder: 0, isActive: true,
  }, {
    id: 'editorial-home', title: 'خانه و زندگی', subtitle: 'لوازم کاربردی خانه',
    imageUrl: '/static/uploads/banners/selersho-editorial-digital-v1.webp',
    linkUrl: '/?category=home', position, sortOrder: 1, isActive: true,
  }];
  return [{
    id: `fixture-banner-${position}`,
    title: position === 'hero'
      ? 'تازه‌ترین کالاهای دیجیتال و لوازم هوشمند برای خانه و محل کار را در فروشگاه نمونه پیدا کنید'
      : 'پیشنهادهای ویژه فروشگاه نمونه برای خرید لوازم خانه و وسایل دیجیتال مورد نیاز هر روز شما',
    subtitle: 'مجموعه‌ای از محصولات منتخب را مرور کنید، ویژگی‌ها و قیمت‌ها را کنار هم ببینید و کالای مناسب خانه یا محل کارتان را پیدا کنید.',
    imageUrl: fixtureImages[0],
    linkUrl: '#products-section',
    position,
    sortOrder: 0,
    isActive: true,
  }];
};
catalogApi.getCategories = async () => [
  { id: 'digital', title: 'کالای دیجیتال', slug: 'digital', iconName: 'Smartphone' },
  { id: 'home', title: 'خانه', slug: 'home', iconName: 'Home' },
  { id: 'mobile', title: 'موبایل', slug: 'mobile', parentId: 'digital' },
];
// The live database taxonomy is authoritative.  Keep one fixture whose
// persisted ID intentionally differs from the historical frontend alias so
// seller settings tests catch a stale-ID save before it reaches production.
let failTopicLoad = routeParams.has('fail-topics');
catalogApi.getTopicCategories = async () => {
  if (failTopicLoad) {
    failTopicLoad = false;
    throw new Error('topic list unavailable');
  }
  return [
    { id: 'food', title: 'غذای گربه', slug: 'food-for-cats', parentId: 'cats' },
    { id: 'pet', title: 'حیوانات خانگی', slug: 'pet' },
    { id: 'cats', title: 'لوازم گربه', slug: 'cat-accessories', parentId: 'pet' },
    { id: 'bowl', title: 'ظرف آب', slug: 'bowl', parentId: 'cats' },
    { id: 'sport', title: 'ورزش و سفر', slug: 'sport' },
    { id: 'bottle', title: 'ظرف آب', slug: 'sports-bottle', parentId: 'sport' },
    ...(drp3132 === 'covered-topics' ? [
      { id: 'cat-digital', title: 'کالای دیجیتال', slug: 'digital' },
      { id: 'cat-dk-6890', title: 'ساعت و مچ بند هوشمند', slug: 'wearable-gadget', parentId: 'cat-digital' },
      { id: 'cat-dk-5848', title: 'ساعت هوشمند', slug: 'smart-watch', parentId: 'cat-dk-6890' },
      { id: 'cat-dk-6727', title: 'مچ بند هوشمند', slug: 'smartband', parentId: 'cat-dk-6890' },
      { id: 'monitor', title: 'نمایشگر', slug: 'monitor', parentId: 'cat-digital' },
    ] : []),
  ];
};
let failNicheLoad = routeParams.has('fail-niches');
catalogApi.getNiches = async () => {
  if (failNicheLoad) {
    failNicheLoad = false;
    throw new Error('niche list unavailable');
  }
  if (drp3132 === 'covered-topics') return OFFICIAL_NICHES.map(niche => niche.id === 'niche-smartwatch'
    ? { ...niche, topicRootCategoryIds: ['cat-dk-6890'] } : niche);
  return ['live-taxonomy', 'stale-saved-niche'].includes(drp3132 ?? '') ? [
  { id: 'niche-smartwatch', title: 'ساعت هوشمند و گجت‌های پوشیدنی', slug: 'smartwatch', categorySlug: 'digital' },
  { id: 'niche-headphone', title: 'هدفون، هندزفری و اسپیکر بلوتوثی', slug: 'headphone', categorySlug: 'digital' },
] : (drp3132 || drp33) ? OFFICIAL_NICHES : [];
};
catalogApi.getStoreCategorySlugs = async () => [...new Set(products.slice(0, 16).map(product => product.category))];
catalogApi.getPriceBounds = async () => ({ minPrice: 100000, maxPrice: 600000, count: 41 });
catalogApi.getProductById = async () => products[0];
if (routeParams.has('inspect-product')) {
  const calls: { id: string; store?: string }[] = [];
  Object.assign(fixture, { detailCalls: calls });
  catalogApi.getProductById = async (id, store) => {
    calls.push({ id, store });
    if (routeParams.has('fail-first') && calls.length === 1) throw new Error('offline');
    const product = drpAssortment?.find(item => item.id === id);
    if (!product) throw new Error('missing fixture product');
    return { ...product, image: fixtureImages[0], images: fixtureImages.slice(0, 3), brand: 'آوا',
      description: 'مدل آزمایشی با دو رنگ و امکان تعویض تا 7 روز', specs: { جنس: 'پارچه', توان: '20 وات' },
      supplierWarranty: '12 ماه ضمانت', weightGrams: 320, lengthMm: 250, widthMm: 90, heightMm: 80,
      platformFeeF: 638598, variants: ['سبز', 'مشکی'].map((name, i) => ({
        id: 'm'+i, name, variantName: name, spnc: 'model-'+i, attributes: {}, stock: i ? 0 : 7,
        weightGrams: i ? 410 : 350, imageUrl: fixtureImages[i+1], minCartQty: 1, maxCartQty: null, isDefault: !i,
      })),
    };
  };
}
catalogApi.getProductsPage = async (filter = {}, options = {}) => {
  fixture.catalogReads++;
  if (filter.storeSlug) {
    if (promoWidget && filter.widgetProductsOnly) {
      const items = promoWidget === 'active' ? [{ ...promoItem, price: 135000, discountPercent: 10 }] : [];
      return { items, nextCursor: null, total: items.length, hasMore: false };
    }
    if (promoWidget === 'seller') {
      return { items: [promoItem], nextCursor: null, total: 1, hasMore: false };
    }
    if (routeParams.has('promotion-catalog')) {
      const items = options.cursor ? [{ ...products[20], title: 'کتاب فارسی ویژه' }] : [{ ...products[19], title: 'کالای منتشرشدهٔ نمونه' }];
      return { items, nextCursor: options.cursor ? null : 'promotions-2', total: 2, hasMore: !options.cursor };
    }
    const catalogue = filter.storeSlug === seller.slug && drpAssortment
      ? drpAssortment.filter(product => product.isActive !== false && seller.activeProductIds.includes(product.id))
      : products.slice(0, 16);
    if (filter.search || filter.category || filter.inStockOnly || filter.brands?.length || (filter.sort && filter.sort !== 'featured')) {
      const search = filter.search?.replaceAll('ي', 'ی').replaceAll('ك', 'ک');
      const matches = catalogue.filter(product =>
        (!search || [product.title, product.description, product.brand].some(text => text?.includes(search)))
        && (!filter.category || product.category === filter.category)
        && (!filter.inStockOnly || product.stock > 0)
        && (!filter.brands?.length || filter.brands.includes(product.brand ?? '')));
      if (filter.sort === 'cheapest') matches.sort((a, b) => a.price - b.price);
      if (filter.sort === 'expensive') matches.sort((a, b) => b.price - a.price);
      return { items: matches, nextCursor: null, total: matches.length, hasMore: false };
    }
    if (routeParams.has('fashion') || routeParams.has('template')) {
      const items = options.cursor ? products.slice(8, 16) : products.slice(0, 8);
      return { items, nextCursor: options.cursor ? null : 'fashion-page-2', total: 16, hasMore: !options.cursor };
    }
    const items = catalogue.slice(0, 8);
    return { items, nextCursor: null, total: items.length, hasMore: false };
  }
  if (filter.suggest) return { items: products.slice(0, 2), nextCursor: null, total: 2, hasMore: false };
  if (filter.category === 'mobile') {
    return { items: products.filter((p) => p.category === 'mobile'), nextCursor: null, total: 1, hasMore: false };
  }
  if (filter.category === 'digital' || filter.search) {
    fixture.pending = true;
    await new Promise<void>((resolve, reject) => {
      release = (outcome) => {
        fixture.pending = false;
        if (outcome === 'error') reject(new ApiError(503, 'Fixture catalog unavailable', null));
        else if (filter.search === 'range-error') reject(new ApiError(400, 'Fixture inverted price range', null));
        else resolve();
      };
      options.signal?.addEventListener('abort', () => {
        fixture.pending = false;
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    });
    const items = filter.search === 'missing' ? [] : products.slice(0, 2);
    return { items, nextCursor: null, total: items.length, hasMore: false };
  }
  const total = Number(routeParams.get('total') || 41);
  return { items: products, nextCursor: total > 24 ? 'page-two' : null, total, hasMore: total > 24 };
};

if (drp33) {
  const scopedVariantProduct: ProductDto = drp33 === 'hidden'
    ? { ...variantProduct, productType: 'legacy', hasVariants: true, variants: [] }
    : variantProduct;
  catalogApi.fetchAllProductPages = async () => ({
    items: [scopedVariantProduct, plainProduct], complete: true, includeInactiveApplied: true,
  });
  catalogApi.getProductById = async (id, storeSlug) =>
    id === plainProduct.id ? plainProduct : storeSlug ? scopedVariantProduct : variantProduct;
}

import { membershipResponses } from '../membership';
const membership = routeParams.has('membership') ? membershipResponses() : undefined;
const nativeFetch = window.fetch.bind(window);
const viewEvents: Array<{ kind: string; storeSlug: string; productId?: string; token: string }> = [];
Object.assign(window, { fixtureViewEvents: viewEvents });
let fixtureCodes: DiscountCode[] = [];
let offerReads = 0;
let storeResultReady = false;
window.fetch = async (input, init) => {
  const url = String(input);
  if (!url.includes('/api/')) return nativeFetch(input, init);
  if (tapinCheckout && (/^\/api\/v1\/(geo\/|customer\/addresses|shipping\/quote)/.test(url) ||
      (url === '/api/v1/orders' && init?.method === 'POST'))) {
    const result = await (window as any).checkoutTestRequest(url, init?.method ?? 'GET', init?.body);
    return new Response(result.body, { status: result.status, headers: { 'content-type': result.type } });
  }
  if (routeParams.has('live-store-result') && new URL(url, location.href).pathname === '/api/v1/seller/notifications') {
    if (new URL(url, location.href).searchParams.has('after')) storeResultReady = true;
    return Response.json({ unreadCount: Number(storeResultReady), notifications: storeResultReady ? [{
      id: 'store-result', kind: 'approval_rejected', title: 'درخواست فروشگاه رد شد',
      body: 'دلیل رد: نشانی تکراری', status: 'pending', createdAt: '2026-11-22T12:00:00Z',
      payload: { approval_id: 'address', entity_type: 'store_slug' },
    }] : [] });
  }
  const response = membership?.(url, init);
  if (response) return response;
  if (url.startsWith('/api/v1/seller/reviews?')) return Response.json({ reviews: [], hasMore: false });
  if (url.startsWith('/api/v1/customer/reviews?')) return Response.json({ reviews: [],
    eligibleOrderItemIds: routeParams.has('customer-return-flow') ? ['return-line-fixture'] : [] });
  if (url.startsWith('/api/v1/store-reviews?')) return Response.json({ items: [], total: 0, rating: 0 });
  if (routeParams.has('modern-support-order') && url.endsWith('/public/store-trust?storeId=fixture-store')) {
    return Response.json({ platformVerified: true, status: 'none' });
  }
  if (routeParams.has('appearance-fixture') && url.endsWith('/seller/store/upload-image?slug=batch-eight-store') && init?.method === 'POST') {
    if (!(init.body instanceof FormData) || !(init.body.get('image') instanceof File)) return Response.json({}, { status: 400 });
    return Response.json({ success: true, imageUrl: '/static/uploads/stores/fixture-upload.webp' });
  }
  if (routeParams.has('appearance-fixture') && url.endsWith('/seller/store/template/publish?storeId=fixture-store') && init?.method === 'POST') {
    const payload = JSON.parse(String(init.body));
    Object.assign(fixture, { publishedAppearance: payload });
    return Response.json({ success: true, published: true, storeId: seller.id, templateId: payload.templateId });
  }
  if (routeParams.has('views-only') && url.includes('/seller/analytics')) return Response.json({ views: 145, orderCount: 0, totalRevenue: 0, avgOrderValue: 0, sellerProfit: 0 });
  if (hasSeller && !campaignSignup && url.endsWith('/work-queue')) return Response.json({ orderFollowUp: routeParams.has('multi-store') ? 2 : 0 });
  if (hasSeller && url.includes('/seller/tickets?')) return Response.json({ tickets: [], hasMore: false });
  if (hasSeller && url.endsWith('/campaigns')) return Response.json([]);
  if (url.includes('/setup-signals')) {
    // Established fixture seller: link already shared and orders exist.
    return Response.json({ linkShared: true, hasOrders: true });
  }
  if (url === '/api/v1/seller/profile') {
    const full = routeParams.has('full-plan');
    const bulk = drp3132 === 'bulk';
    return Response.json({ profile: {
      planId: bulk ? 'bronze' : 'base', planName: bulk ? 'برنز' : 'پایه', rank: bulk ? 10 : 0, expiresAt: null, expired: false, trialActive: false, trialUsed: bulk,
      revision: 0, legacy: false, productCount: full ? 100 : seller.activeProductIds.length,
      storeCount: 1, domainCount: 0, nicheIds: seller.selectedNicheIds ?? [],
      productLimit: bulk ? 200 : 100, maxStores: 1, nicheLimit: full ? 1 : bulk ? 6 : 4, allowedCustomDomains: bulk ? 1 : 0,
    }, edgeHost: 'example.org' });
  }
  if (routeParams.has('campaign-offers')) {
    if (url === '/api/v1/marketing-settings') {
      return Response.json({ success: true, settings: { trialCatalogQuota: 37, referralIsEnabled: false } });
    }
    if (url === '/api/v1/subscription-plans') {
      offerReads++;
      if (routeParams.get('campaign-offers') === 'empty') return Response.json([]);
      if (routeParams.get('campaign-offers') === 'retry' && offerReads === 1) return Response.json({ error: 'Unavailable' }, { status: 503 });
      return Response.json([
        { id: 'public', name: 'اشتراک منتشرشده', isActive: true, price: 250000, durationLabel: 'یک ماه', productLimit: 80 },
        { id: 'hidden', name: 'اشتراک خصوصی', isActive: false, price: 500000, durationLabel: 'دو ماه', productLimit: 100 },
      ]);
    }
  }
  if (campaignSignup && url === `/api/v1/stores/${seller.slug}/work-queue`) return Response.json({ orderFollowUp: 0 });
  if (campaignSignup && url.startsWith('/api/v1/seller/variant-effective-margins?')) {
    return Response.json({ attentionCount: 0, workItems: [] });
  }
  if (url === '/api/v1/platform/contracts') {
    if (fixture.sellerContractUnavailable) return Response.json({ error: 'Contract unavailable' }, { status: 503 });
    const copy = 'روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود.';
    return Response.json({
      sellerContractVersion: fixture.sellerContractInvalid || fixture.sellerContractUnpublished ? 3 : fixture.activeSellerContractVersion,
      sellerContractAvailable: !fixture.sellerContractUnpublished,
      sellerContractText: fixture.sellerContractUnpublished ? '' : fixture.sellerContractInvalid ? 'test'
        : (fixture.activeSellerContractVersion === 2 ? 'متن اولیه قرارداد ویترین' : 'متن تازه قرارداد ویترین') + '\n' + copy,
      supplierContractVersion: fixture.supplierContractInvalid || fixture.supplierContractUnavailable ? 3 : fixture.activeSupplierContractVersion,
      supplierContractAvailable: !fixture.supplierContractUnavailable,
      supplierContractText: fixture.supplierContractUnavailable ? '' : fixture.supplierContractInvalid ? 'test'
        : (fixture.activeSupplierContractVersion === 2 ? 'متن اولیه قرارداد تأمین‌کننده' : 'متن تازه قرارداد تأمین‌کننده') + '\n' + copy,
    });
  }
  if (routeParams.has('multi-role') && init?.method === 'POST' &&
      ['/api/v1/auth/supplier/activate', '/api/v1/auth/customer/activate'].includes(url)) {
    if (!new Headers(init.headers).has('Authorization')) return Response.json({}, { status: 401 });
    const role = url.includes('/supplier/') ? 'supplier' : 'customer';
    if (role === 'supplier' && JSON.parse(String(init.body)).accepted_contract_version !== fixture.activeSupplierContractVersion) {
      return Response.json({ code: 'contract_version_changed' }, { status: 409 });
    }
    if (!capabilities.includes(role)) capabilities.push(role);
    return Response.json({ success: true, supplierId: 'fixture-supplier' });
  }
  if (routeParams.has('supplier-signup')) {
    if (url === '/api/v1/auth/supplier/register' && init?.method === 'POST') {
      fixture.supplierSignupRequests++;
      if (fixture.supplierContractUnavailable || fixture.supplierContractInvalid) {
        return Response.json({ error: 'Contract unavailable', code: 'contract_unavailable' }, { status: 409 });
      }
      const { phone, accepted_contract_version } = JSON.parse(String(init.body));
      if (phone !== '09123456789') return Response.json({ error: 'Unexpected mobile' }, { status: 400 });
      if (routeParams.get('supplier-signup') === 'stale' && accepted_contract_version !== fixture.activeSupplierContractVersion) {
        return Response.json({ error: 'Contract changed', code: 'contract_version_changed' }, { status: 409 });
      }
      if (routeParams.get('supplier-signup') === 'duplicate') return Response.json({ error: 'Duplicate mobile' }, { status: 409 });
      return Response.json({ success: true, supplierId: 'fixture-supplier' }, { status: 201 });
    }
    if (url === '/api/v1/auth/otp/send' && init?.method === 'POST') {
      fixture.supplierSignupMessages++;
      if (routeParams.get('supplier-signup') === 'sms-retry' && fixture.supplierSignupMessages === 1) {
        return Response.json({ error: 'SMS unavailable' }, { status: 503 });
      }
      const { mobile } = JSON.parse(String(init.body));
      if (mobile !== '09123456789') return Response.json({ error: 'Unexpected mobile' }, { status: 400 });
      return Response.json({ success: true, mobile, expiresIn: 120 });
    }
  }
  if (url === '/api/v1/orders/track/') return Response.json({ error: 'Order not found' }, { status: 404 });
  if (url === '/api/v1/views/events' && init?.method === 'POST') {
    viewEvents.push(JSON.parse(String(init.body)));
    return Response.json({ success: true, counted: true });
  }
  if (routeParams.has('promotion-codes') && url.includes('/discount-codes')) {
    if (init?.method === 'POST') {
      const payload: DiscountCodePayload = JSON.parse(String(init.body));
      if (payload.mode !== 'percent') return Response.json({ error: 'invalid code' }, { status: 400 });
      const code: DiscountCode = { ...payload, id: 'fixture-coupon', storeId: seller.id, isActive: true, usedCount: 0, createdAt: new Date().toISOString() };
      fixtureCodes = [code];
      return Response.json(code, { status: 201 });
    }
    if (init?.method === 'PATCH' && url.endsWith('/fixture-coupon')) {
      const { maxUses, maxUsesPerUser } = JSON.parse(String(init.body));
      fixtureCodes = fixtureCodes.map(code => ({ ...code, maxUses: maxUses ?? undefined, maxUsesPerUser }));
      return Response.json({ success: true });
    }
    return Response.json(fixtureCodes);
  }
  if (promoWidget === 'seller' && url.endsWith('/ad-widget') && init?.method === 'PUT') {
    const body = JSON.parse(String(init.body));
    const saved = { ...body, endsAt: new Date(Date.now() + body.countdownHours * 3600000).toISOString() };
    seller.sellerDealsWidgetConfig = saved;
    return Response.json(saved);
  }
  if (promoWidget && (url.endsWith('/campaigns') || url.endsWith('/public-campaigns'))) return Response.json([]);
  if (routeParams.has('promotion-checkout') && url.endsWith('/discount-quote')) {
    const body = JSON.parse(String(init?.body));
    const valid = body.discountCode === 'SAVE10';
    return Response.json({ payableAmount: valid ? 90000 : 100000, originalPayable: 100000, sellerDiscount: valid ? 10000 : 0,
      discountCodeValid: valid, couponDiscount: valid ? 10000 : 0, discountCodeError: valid ? '' : 'coupon_user_limit_reached' });
  }
  if (url.endsWith('/stores/register') && init?.method === 'POST') {
    fixture.registrations += 1;
    fixture.registrationRequest = JSON.parse(String(init.body));
    if (fixture.sellerContractUnpublished || fixture.sellerContractInvalid) {
      return Response.json({ error: 'Contract unavailable', code: 'contract_unavailable' }, { status: 409 });
    }
    if (routeParams.has('seller-contract-change')) {
      if (fixture.registrationRequest?.acceptedContractVersion !== fixture.activeSellerContractVersion) {
        return Response.json({ code: 'contract_version_changed', error: 'متن جدید قرارداد را بخوانید و دوباره تأیید کنید.' }, { status: 409 });
      }
      seller.signedContractVersion = fixture.activeSellerContractVersion;
    }
    registeredSeller = true;
    seller.activeProductIds = [];
    return Response.json(seller, { status: 201 });
  }
  if (drp33 === 'workspace' && url.includes('/seller/variant-effective-margins?') && url.includes('workspace=1')) {
    const variant = variantProduct.variants![0];
    const margin = drp33Override ?? 5;
    return Response.json({ workItems: [{
      productId: variantProduct.id, title: variantProduct.title, needsAttention: !drp33Visible,
      variants: [{
        id: variant.id, name: variant.name, spnc: variant.spnc, active: true, visible: drp33Visible, available: true,
        price: 100000 + margin * 1000, effectiveMargin: margin, margin: drp33Override ?? null,
        minimumMargin: 5, maximumMargin: 35, marginLocked: false,
      }],
    }] });
  }
  if (drp33 === 'workspace' && url.includes('/seller/stores/') && url.endsWith('/visibility')) {
    drp33Visible = JSON.parse(String(init?.body)).isVisible;
    return Response.json({ isVisible: drp33Visible });
  }
  if (drp33 && url.includes('/seller/variant-effective-margins?')) {
    fixture.effectiveMarginReads += 1;
    if (drp33 === 'failure') return Response.json({ error: 'Fixture pricing unavailable' }, { status: 503 });
    const ceilingPct = drp33 === 'ceiling-high' ? 40 : drp33 === 'ceiling' ? 25 : 35;
    const locked = drp33 === 'locked';
    const marginPct = locked ? 18 : drp33Override ?? 5;
    return Response.json({
      items: drp33 === 'missing' || drp33 === 'hidden' ? [] : [{
        productId: variantProduct.id, variantId: variantProduct.variants![0].id,
        ceilingPct, locked, marginPct, tier: locked || drp33Override != null ? 'variant' : 'default',
        referenceCost: 100000, finalPrice: 100000 + marginPct * 1000,
      }],
    });
  }
  if (drp33 && url.includes('/seller/variant-overrides')) {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      drp33Override = url.includes('workspace=1') ? body.margin ?? undefined : body.value;
    } else if (init?.method === 'DELETE') {
      drp33Override = undefined;
      fixture.variantOverrideClears += 1;
    }
    return Response.json({ overrides: drp33Override == null ? [] : [{
      storeId: seller.id, productId: variantProduct.id, variantId: variantProduct.variants![0].id,
      value: drp33Override, mode: 'percent',
    }] });
  }
  if (drp33 && url.endsWith('/seller/pricing-settings')) {
    return Response.json({ platformPct: 0, minProfitMargin: 5, maxProfitMargin: 35 });
  }
  if (url.includes('/seller/variant-effective-margins?')) return Response.json({ items: [] });
  if (url.includes('/seller/variant-overrides')) return Response.json({ overrides: [] });
  const body = url.endsWith('/homepage-sections')
    ? { sections: [
        { id: 'grid', sectionType: 'product_grid', config: {}, sortOrder: 0, isActive: true },
        { id: 'secondary', sectionType: 'secondary_slider', config: {}, sortOrder: 1, isActive: true },
        { id: 'trust', sectionType: 'trust_features', config: {}, sortOrder: 2, isActive: true },
      ] }
    : url.endsWith('/static-pages')
    ? { pages: ['about', 'terms', 'privacy', 'faq', 'license'].map((key, sortOrder) => ({
        key, sortOrder, isActive: true, title: key,
        content: key === 'faq' && (routeParams.has('modern-support-order') || routeParams.has('template-links'))
          ? JSON.stringify([{ q: 'پرسش سراسری', a: 'پاسخ سراسری' }]) : 'متن نمونه',
      })) }
    : {};
  return Response.json(body);
};

if (!tapinCheckout) shippingApi.quote = async () => ({
  success: true,
  quoteId: 'fixture-quote',
  totalShipping: fixture.shipping,
  legs: [{ legIndex: 0, originId: 'fixture-origin', originLabel: 'انبار نمونه', fare: fixture.shipping, weightGrams: 500, boxLabel: 'جعبه' }],
  allocations: [{ productId: products[0].id, quantity: 1, legIndex: 0 }],
});

type FixtureOrderItems = 'flat' | 'missing' | 'both';

function fixtureOrder(shippingCost: number, items?: FixtureOrderItems): Order {
  const flatItem = { productId: 'product-bracelet', productTitle: 'دستبند طلا ۱۸ عیار', quantity: 1, variantName: 'ساده' };
  const deletedItem = { productId: 'deleted-product', quantity: 1 };
  const rawItems = items === 'both' ? [flatItem, deletedItem]
    : items === 'flat' ? [flatItem] : items === 'missing' ? [deletedItem] : [];
  return {
    id: 'fixture-order', orderNumber: 'FIXTURE', items: rawItems as unknown as Order['items'], totalAmount: 100000,
    discountAmount: 0, payableAmount: 100000 + shippingCost, paymentMethod: 'cash', status: 'pending',
    trackingCode: '', createdAt: '2026-01-01', shippingCost, storeId: central.id, storeName: central.name,
    dropshipperProfit: 0, platformProfit: 0,
    customerInfo: { fullName: user.fullName, phone: user.mobile, province: 'تهران', city: 'تهران', address: 'نشانی نمونه', postalCode: '1234567890' },
  };
}

if (routeParams.has('customer-return-flow')) {
  const previousFetch = window.fetch.bind(window);
  const orderID = 'fixture-order';
  const storeOrder = { ...fixtureOrder(0), status: 'delivered_confirmed', paymentStatus: 'paid',
    items: [{ id: 'return-line-fixture', productId: 'product-bracelet', productTitle: 'دستبند آزمایشی', quantity: 3 }] };
  const records = [{ id: 'approved-return', orderId: orderID, orderNumber: storeOrder.orderNumber,
    status: 'approved', reason: 'درخواست تأییدشده', destinationName: 'انبار نمونه',
    destinationAddress: 'خیابان آزمایشی، پلاک ۱۴', destinationPostalCode: '1234567890', trackingNumber: '' }];
  const oldReturn = {
    id: 'older-return', orderId: 'old-order', orderNumber: 'ORD-OLD-212', status: 'approved', reason: 'درخواست قدیمی',
    destinationName: 'انبار نمونه', destinationAddress: 'خیابان آزمایشی، پلاک ۱۴', destinationPostalCode: '1234567890',
  };
  const pagedReturns = routeParams.has('customer-return-pages');
  const loseSubmissionResponse = routeParams.has('customer-return-retry');
  const savedSubmissions = loseSubmissionResponse
    ? JSON.parse(sessionStorage.getItem('fixture.customer-return-submissions') ?? 'null')
    : null;
  const quoteQuantities: number[] = [];
  const filedQuantities: number[] = savedSubmissions?.filedQuantities ?? [];
  const submissionKeys: string[] = savedSubmissions?.submissionKeys ?? [];
  const submittedRecords: typeof records = savedSubmissions?.records ?? [];
  records.push(...submittedRecords);
  const saveSubmissions = () => {
    if (loseSubmissionResponse) {
      sessionStorage.setItem('fixture.customer-return-submissions', JSON.stringify({
        filedQuantities, submissionKeys, records: submittedRecords,
      }));
    }
  };
  const shipments: unknown[] = [];
  Object.assign(fixture, { quoteQuantities, filedQuantities, submissionKeys, shipments });
  window.fetch = async (input, options) => {
    const url = new URL(String(input), window.location.href);
    const { pathname: path, searchParams } = url;
    if (path === '/api/v1/orders') return Response.json([storeOrder]);
    if (path === '/api/v1/returns' && (!options?.method || options.method === 'GET')) {
      if (searchParams.get('storeId') !== central.id) return Response.json({ error: 'wrong store scope' }, { status: 400 });
      if (searchParams.get('summary') === '1') return Response.json({ total: records.length + Number(pagedReturns) });
      if (searchParams.get('cursor') === 'older') return Response.json({ returns: [oldReturn] });
      return Response.json({ returns: records, nextCursor: pagedReturns ? 'older' : '' });
    }
    if (path === '/api/v1/orders/fixture-order/return-quote') {
      const qty = JSON.parse(String(options?.body)).items[0].qty;
      quoteQuantities.push(qty);
      return Response.json(qty === 3
        ? { shippingQuoteUnavailable: true, totalFareToman: 0 }
        : { totalFareToman: qty * 21000, groups: [] });
    }
    if (path === '/api/v1/orders/fixture-order/return') {
      const body = JSON.parse(String(options?.body));
      const key = new Headers(options?.headers).get('Idempotency-Key') ?? '';
      submissionKeys.push(key);
      if (loseSubmissionResponse && key && submissionKeys.length > 1 && key === submissionKeys[0]) {
        saveSubmissions();
        return Response.json({ return: records[1] }, { status: 201 });
      }
      filedQuantities.push(body.items[0].qty);
      const returnID = filedQuantities.length === 1 ? 'new-return' : `new-return-${filedQuantities.length}`;
      const record = { id: returnID, orderId: orderID, orderNumber: storeOrder.orderNumber, status: 'requested',
        reason: body.reason, destinationName: '', destinationAddress: '', destinationPostalCode: '', trackingNumber: '' };
      submittedRecords.push(record);
      records.push(record);
      saveSubmissions();
      if (loseSubmissionResponse && submissionKeys.length === 1) {
        return new Response('{"return":', { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return Response.json({ return: record }, { status: 201 });
    }
    if (path === '/api/v1/returns/approved-return/ship') {
      const body = JSON.parse(String(options?.body));
      shipments.push(body);
      Object.assign(records[0], { status: 'shipped', trackingNumber: body.tracking_number });
      return Response.json({ return: records[0] });
    }
    if (path === '/api/v1/returns/new-return/cancel') {
      records[1].status = 'cancelled';
      return Response.json({ return: records[1] });
    }
    return previousFetch(input, options);
  };
}

if (routeParams.has('tracking-orders')) {
  const previousFetch = window.fetch.bind(window);
  window.fetch = async (input, options) => {
    const path = new URL(String(input), window.location.href).pathname;
    if (path === '/api/v1/orders/track/' && options?.method === 'POST') {
      const lookup = JSON.parse(String(options.body));
      const code = String(lookup.trackingCode).toUpperCase();
      if (!lookup.mine && code === 'PUBLIC-123' && lookup.storeSlug === 'central') {
        return Response.json({ trackingCode: code, status: 'shipped' });
      }
      if (lookup.mine && lookup.storeSlug === 'central' && ['DEMO-125', 'OLDER-212'].includes(code)) {
        return Response.json({
          ...fixtureOrder(0), id: code === 'DEMO-125' ? 'central-tracking' : 'older-tracking', trackingCode: code,
          status: code === 'DEMO-125' ? 'pending' : 'shipped',
          customerFullName: 'خریدار آزمایشی', customerProvince: 'تهران', customerCity: 'تهران',
        });
      }
      return Response.json({ error: 'Order not found' }, { status: 404 });
    }
    if (path === '/api/v1/orders') {
      const base = { ...fixtureOrder(0), customerFullName: 'خریدار آزمایشی', customerProvince: 'تهران', customerCity: 'تهران' };
      return Response.json([
        { ...base, id: 'seller-tracking', storeId: seller.id, storeName: seller.name, trackingCode: 'OTHER-900', status: 'shipped' },
        { ...base, id: 'central-tracking', trackingCode: 'DEMO-125', status: 'pending' },
      ]);
    }
    if (path === '/api/v1/orders/central-tracking/shipping') return Response.json({ carrier: 'شرکت حمل نمونه' });
    return previousFetch(input, options);
  };
}

if (routeParams.has('fixture-orders')) {
  const fetchCatalogFixture = window.fetch.bind(window);
  window.fetch = async (input, options) => {
    const url = new URL(String(input), window.location.href);
    if (url.pathname === `/api/v1/stores/${seller.slug}/orders`) {
      return Response.json({ orders: [{ ...fixtureOrder(0, 'both'), storeId: seller.id, storeName: seller.name }], hasMore: false });
    }
    return fetchCatalogFixture(input, options);
  };
}

if (hasWarehouse) {
  const originalFetch = window.fetch.bind(window);
  let received = false;
  const inboundId = 'fixture-inbound-carton';
  const lineId = 'fixture-line-from-carton';
  const warehouseReceipts: unknown[] = [];
  let qualityPassed = false;
  let reserved = false;
  let placed = false;
  Object.assign(fixture, { warehouseReceipts });
  const queue = () => [
    { id: 'fixture-other-line', receiptLineId: 'fixture-other-line', variantId: 'other-sku',
      productId: 'other-product', productTitle: 'کالای محمولهٔ دیگر', inboundId: 'other-inbound' },
    ...(received && !qualityPassed ? [{ id: lineId, receiptLineId: lineId, variantId: 'carton-sku',
      productId: 'carton-product', productTitle: 'کالای همان کارتن', inboundId }] : []),
  ].map(item => ({ ...item, supplierName: 'تأمین‌کننده نمونه', expectedQuantity: 1, receivedQuantity: 1,
    passedQuantity: 0, failedQuantity: 0, shortageQuantity: 0, remainingQuantity: 1, createdAt: '2026-11-20T00:00:00Z' }));
  const putaway = () => [
    { id: 'other-task', productId: 'other-product', title: 'ردیف دیگر همان محموله', inboundId, receiptLineId: 'fixture-sibling-line', status: 'pending', binLocation: '' },
    ...(qualityPassed && !placed ? [{ id: 'carton-task', productId: 'carton-product', title: 'کالای همان کارتن',
      inboundId, receiptLineId: lineId, status: reserved ? 'assigned' : 'pending', binLocation: reserved ? 'BIN-57' : '' }] : []),
  ].map(task => ({ ...task, quantity: 1, measurementStatus: 'verified', lengthMm: 100, widthMm: 100, heightMm: 100, weightGrams: 500 }));
  window.fetch = async (input, options) => {
    const { pathname } = new URL(String(input), window.location.href);
    if (pathname === '/api/v1/warehouse/overview') {
      return Response.json({ warehouseName: 'انبار شهر نمونه', capacityVolumeCm3: 100000, occupiedVolumeCm3: 15000,
        reservedVolumeCm3: 10000, capacityPercent: 25, inboundPending: 7, verifiedMovements: 11 });
    }
    if (pathname === '/api/v1/warehouse/shipments/CARTON-57') {
      return Response.json({ shipment: { shipment_code: 'CARTON-57', supplier_name: 'تأمین‌کننده نمونه',
        status: received ? 'received' : 'sent', items: [{ variant_id: 'carton-sku', variant_name: 'بسته نمونه',
          product_title: 'کالای همان کارتن', spnc: 'SPNC-57', expected_qty: 1, received_qty: received ? 1 : 0 }] } });
    }
    if (pathname === '/api/v1/warehouse/shipments/CARTON-57/receive') {
      warehouseReceipts.push(JSON.parse(String(options?.body)));
      received = true;
      return Response.json({ success: true, status: 'received', shipment_code: 'CARTON-57',
        items: [{ line_id: lineId, quantity: 1, unit_codes: [], mismatched: [] }] });
    }
    if (pathname === '/api/v1/warehouse/qc/queue') return Response.json({ success: true, queue: queue() });
    if (pathname === '/api/v1/warehouse/qc/carton-product/complete') {
      const payload = JSON.parse(String(options?.body));
      if (payload.receiptLineId !== lineId || payload.inboundId !== inboundId || payload.passedQuantity !== 1) {
        return Response.json({ error: 'wrong receipt line' }, { status: 400 });
      }
      qualityPassed = true;
      return Response.json({ success: true, status: 'completed', unit_codes: [] });
    }
    if (pathname === '/api/v1/warehouse/putaway/queue') return Response.json({ success: true, queue: putaway() });
    if (pathname === '/api/v1/warehouse/putaway/tasks/carton-task/assign') {
      reserved = JSON.parse(String(options?.body)).binLocation === 'BIN-57';
      return Response.json({ success: reserved, taskId: 'carton-task', binLocation: 'BIN-57' }, { status: reserved ? 200 : 400 });
    }
    if (pathname === '/api/v1/warehouse/putaway/carton-task/confirm') {
      placed = reserved && JSON.parse(String(options?.body)).binLocation === 'BIN-57';
      return Response.json({ success: placed, taskId: 'carton-task', binLocation: 'BIN-57', status: 'completed' }, { status: placed ? 200 : 400 });
    }
    if (pathname === '/api/v1/warehouse/bins') return Response.json([
      { binCode: 'BIN-57', warehouseName: 'انبار شهر نمونه', hallName: 'سالن نمونه', aisle: '۱', shelf: '۱',
        quantity: placed ? 1 : 0, capacityStatus: 'verified', capacityVolumeCm3: 25000, remainingVolumeCm3: 20000,
        ...(placed ? { productId: 'carton-product', productTitle: 'کالای همان کارتن' } : {}) },
      { binCode: 'BIN-OTHER', warehouseName: 'انبار شهر نمونه', quantity: 0, capacityStatus: 'verified', remainingVolumeCm3: 20000 },
    ]);
    if (pathname.startsWith('/api/v1/warehouse/orders/ready-to-')) return Response.json({ success: true, orders: [] });
    if (pathname === '/api/v1/warehouse/notifications') return Response.json({ notifications: [], unreadCount: 0 });
    if (pathname === '/api/v1/warehouse/return-backs' || pathname === '/api/v1/warehouses/returns' ||
      pathname === '/api/v1/warehouse/returns' ||
      pathname === '/api/v1/warehouse/inbounds') return Response.json([]);
    return originalFetch(input, options);
  };
}

if (hasAdmin || matrixCaps || routeParams.has('current-supplier-contract')) {
  const originalFetch = window.fetch.bind(window);
  const adminReads: string[] = [];
  const sellerPricingStatuses: number[] = [];
  Object.assign(fixture, { adminReads, sellerPricingStatuses });
  window.fetch = async (input, options) => {
    const { pathname, searchParams: query } = new URL(String(input), window.location.href);
    if (matrixCaps && pathname === '/api/v1/seller/pricing-settings') {
      const authorized = new Headers(options?.headers).has('Authorization');
      const status = !authorized ? 401 : capabilities.includes('seller') || registeredSeller ? 200 : 403;
      sellerPricingStatuses.push(status);
      return Response.json(status === 200 ? { maxProfitMargin: 27 } : { error: 'Access denied' }, { status });
    }
    if (matrixCaps && ['/api/v1/supplier/products', '/api/v1/supplier/products/proposals'].includes(pathname)) return Response.json([]);
    if (campaignSignup && pathname === '/api/v1/supplier/work-queue') {
      return Response.json({ ready: 0, overdue: 0, openCartons: 0, discrepancies: 0 });
    }
    if (campaignSignup && pathname === '/api/v1/supplier/notifications') {
      fixture.supplierNotificationReads++;
      return Response.json({ unreadCount: 0, notifications: [] });
    }
    if (routeParams.has('current-supplier-contract') && [
      '/api/v1/supplier/products', '/api/v1/supplier/products/proposals',
      '/api/v1/supplier/products/origin-warehouses',
      '/api/v1/supplier/shipping-methods', '/api/v1/supplier/price-increases',
    ].includes(pathname)) {
      return Response.json([]);
    }
    if (!pathname.startsWith('/api/v1/admin/')) return originalFetch(input, options);
    adminReads.push(pathname);
    const planResponse = membership?.(String(input), options);
    if (planResponse) return planResponse;
    if (pathname === '/api/v1/admin/reviews') return Response.json({ reviews: [], hasMore: false });
    if (pathname === '/api/v1/admin/notifications') return Response.json({ notifications: [], unreadCount: 0 });
    if (pathname === '/api/v1/admin/banners') return Response.json({ banners: [] });
    if (pathname === '/api/v1/admin/site-content') return Response.json({ content: {} });
    if (pathname === '/api/v1/admin/static-pages') return Response.json({ pages: [] });
    if (pathname === '/api/v1/admin/stores') {
      const query = new URL(String(input), location.href).searchParams;
      const records = [
        { id: 'directory-active', ownerType: 'dropshipper', name: 'ویترین نمونه', slug: 'sample-shop', ownerName: 'مالک نمونه', status: 'active', createdAt: '2026-11-22T12:00:00Z' },
        { id: 'directory-pending', ownerType: 'dropshipper', name: 'ویترین در انتظار', slug: 'pending-shop', ownerName: 'مالک دوم', status: 'pending', createdAt: '2026-11-20T12:00:00Z' },
        { id: central.id, ownerType: 'central', name: central.name, slug: central.slug, ownerName: central.ownerName ?? '', status: 'active', createdAt: '2026-10-01T12:00:00Z' },
      ];
      const items = records.filter(record => (!query.get('ownerType') || record.ownerType === query.get('ownerType')) &&
        (!query.get('status') || record.status === query.get('status')) &&
        [record.name, record.slug, record.ownerName].some(value => value.includes(query.get('q') ?? '')));
      return Response.json({ items, hasMore: false, limit: 30 });
    }
    if (pathname === '/api/v1/admin/stores/directory-active/profile') {
      const query = new URL(String(input), location.href).searchParams;
      if (query.get('section') === 'orders') {
        return query.has('cursor')
          ? Response.json({ items: [{ id: 'older', title: 'ORD-OLDER', status: 'cancelled', amount: 2500, paymentStatus: 'pending', createdAt: '2026-11-23T12:00:00Z' }] })
          : Response.json({ items: [{ id: 'latest', title: 'ORD-LATEST', status: 'shipped', amount: 5320, paymentStatus: 'paid', createdAt: '2026-11-25T12:00:00Z' }], nextCursor: 'older' });
      }
      if (query.get('section') === 'products') return Response.json({ items: [{ id: 'product-one', title: 'کالای ویژه ویترین', status: 'active' }] });
      return Response.json({ id: 'directory-active', slug: 'sample-shop', ownerName: 'مالک نمونه', accountName: 'حساب نمونه', accountMobile: '09000000000', accountEmail: 'owner@example.invalid',
        accountActive: true, status: 'active', contractVersion: 2, margin: 12, marginOverride: 0, marginLocked: true, plan: 'standard', productCount: 1, orderCount: 2,
        createdAt: '2026-11-22T12:00:00Z', customDomain: membership ? 'shop.example.com' : '',
        domains: membership ? [{ name: 'shop.example.com', status: 'active' }] : [{ name: 'sample.example.invalid', status: 'pending_dns' }] });
    }
    if (pathname === '/api/v1/admin/overview/leaders') return Response.json({ data: { suppliers: [], stores: [] } });
    if (pathname === '/api/v1/admin/jobs') return Response.json({ jobs: [] });
    if (pathname === '/api/v1/admin/overview/trends' || pathname === '/api/v1/admin/overview/alerts') return Response.json({ data: [] });
    if (pathname === '/api/v1/admin/orders') {
      if (!routeParams.has('fixture-admin-orders')) return Response.json({ items: [], hasMore: false });
      if (new Headers(options?.headers).get('Authorization') !== 'Bearer fixture-existing-token') {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const order = {
        id: '123', orderNumber: 'ORD-123', storeName: 'فروشگاه آزمایشی', province: 'تهران', city: 'تهران',
        status: 'packed', fulfillmentMethod: 'mixed', createdAt: '2026-11-10T12:00:00Z', trackingCode: 'TRK-123',
        trackingNumber: '59999999', supplierShipments: [{ id: 'leg-a', status: 'shipped', carrier: 'پست', trackingNumber: '712345' }],
      };
      if (query.get('search')) {
        const matches = query.get('search') === '۷۱۲۳۴۵' && query.get('status') === 'preparing';
        return Response.json({ items: matches ? [{ ...order, id: '712', orderNumber: 'ORD-712' }] : [] });
      }
      if (query.get('status') === 'tapin_review') {
        return Response.json({ items: [{ ...order, id: 'tapin', orderNumber: 'ORD-TAPIN', trackingCode: '', trackingNumber: '',
          supplierShipments: [{ id: 'leg-tapin', status: 'processing', carrier: '', trackingNumber: '', tapinReview: true, tapinReference: 'REF-TAPIN-FIXTURE' }] }] });
      }
      return Response.json(query.get('cursor') === 'next-page'
        ? { items: [{ ...order, id: '456', orderNumber: 'ORD-456' }] }
        : { items: [order], nextCursor: 'next-page' });
    }
    return Response.json({});
  };
}

function FixtureControls() {
  const store = useStore();
  const { recoverCheckout } = useOrders();
  const { currentUser, isSessionReady } = useAuth();
  const toast = useToast();
  const [order, setOrder] = React.useState<Order | null>(null);
  const [showDetails, setShowDetails] = React.useState(false);
  const [helpText, showHelp] = React.useState('');
  Object.assign(fixture, {
    sellerPricingCeiling: () => store.platformSettings.maxProfitMargin,
    toast: toast.showToast,
    showHelp,
    openWorkspace: (view: ActiveView, storeSlug?: string) => store.setActiveView(view, storeSlug ? { storeSlug } : undefined),
    addCartProduct: (index: number, quantity: number) => store.addToCart(store.products[index], quantity),
    cartLines: () => store.cart.map(item => [item.product.id, item.quantity]),
    placeCartOrder: () => store.placeOrder(fixtureOrder(0).customerInfo, 'cash', undefined, 'fixture-quote'),
    recoverCartOrder: (settleCart: boolean) => recoverCheckout({ settleCart }),
    state: () => ({ view: store.activeView, catalogTotal: store.catalogTotal, productCount: store.products.length,
      userId: currentUser?.id, isSessionReady, storeSlug: store.currentStore.slug,
      stores: store.stores.map(entry => entry.id) }),
    openCheckout: (shipping: number) => {
      fixture.shipping = shipping;
      store.startDirectBuy({ product: store.products[0], qty: 1, addonIds: [], addonSnapshot: [], store: central });
      store.setDirectBuyAddress({ id: 'fixture-address', receiverFullName: 'کاربر نمونه', receiverPhone: user.mobile,
        postalCode: '1234567890', provinceName: 'تهران', cityName: 'تهران', addressDetail: 'نشانی نمونه' });
      store.setIsCartOpen(true);
    },
    showOrder: (shippingCost: number, detail: boolean, items?: FixtureOrderItems) => {
      setShowDetails(detail);
      setOrder(fixtureOrder(shippingCost, items));
    },
    showCheckoutError: () => toast.error('خطای آزمایشی ثبت سفارش'),
  });
  return <>
    {helpText && <section id="fixture-help" className="fixed start-12 top-40 z-[9999]">
      <HelpExplainer text={helpText} />
    </section>}
    {order && <section id="fixture-order">
      {showDetails ? <OrderDetailModal order={order} isOpen onClose={() => setOrder(null)} />
        : <CartOrderSuccess modern={store.currentStore.templateId === 'tpl-modern-1' && store.currentStore.id === seller.id} order={order} onClose={() => setOrder(null)} />}
    </section>}
  </>;
}

createRoot(document.getElementById('root')!).render(
  campaignSignup ? <App campaignHome={routeParams.has('campaign-home')} /> :
  <AuthProvider><ProductProvider><CartProvider><SellerOnboardingProvider><OrderProvider><FinanceProvider><WarehouseProvider>
    <StoreProvider><ToastProvider><AppContent /><FixtureControls /></ToastProvider></StoreProvider>
  </WarehouseProvider></FinanceProvider></OrderProvider></SellerOnboardingProvider></CartProvider></ProductProvider></AuthProvider>,
);
