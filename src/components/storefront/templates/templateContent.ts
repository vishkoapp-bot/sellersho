import { isContentTextValid, isUploadPath, type ContentLimits } from '../../../services/contentPolicy';
import type { Category, Product, Store } from '../../../types';
import { filterStoreProducts } from '../../../utils/storeAssortment';
import type { TemplateCustom } from './templateTypes';

export const MAX_TEMPLATE_ITEMS = 12;
export const SLIDE_INTERVALS = [1, 2, 3, 5] as const;
export type SlideInterval = typeof SLIDE_INTERVALS[number];

export function slideInterval(value: unknown): SlideInterval {
  return SLIDE_INTERVALS.find(seconds => seconds === value) ?? 3;
}

export const destinationSections = [
  'products', 'about', 'faq', 'deals', 'timedDeals', 'campaign', 'categoryRail',
  'featured', 'bestsellers', 'topRated', 'discounted', 'hero', 'banners', 'lookbook',
] as const;

const isString = (value: unknown): value is string => typeof value === 'string';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function isCategorySlug(value: unknown): value is string {
  return isString(value) && value !== 'all' && /^[\p{L}\p{N}\p{M}\u200c_-]{1,150}$/u.test(value);
}

// Only symbolic destinations are stored. No supplied string becomes an href.
export function templateDestination(value: unknown): string {
  if (!isString(value)) return '';
  if (['page:home', 'page:products', 'page:about'].includes(value)) return value;
  if (destinationSections.some(section => value === '#' + section)) return value;
  if (/^product:[A-Za-z0-9_-]{1,128}$/.test(value)) return value;
  return value.startsWith('category:') && isCategorySlug(value.slice(9)) ? value : '';
}

export function templateImage(value: unknown): string {
  if (!isString(value)) return '';
  if (/^\/templates\/fashion\/(?:hero|categories|knitwear)\.webp$/.test(value)) return value;
  if (/^\/templates\/modern\/(?:hero|mobile|look|travel|glasses|about)\.webp$/.test(value)) return value;
  if (/^\/templates\/tech\/(?:hero|mobile|headset|keyboard|about|login)\.webp$/.test(value)) return value;
  return isUploadPath(value, 'stores') ? value : '';
}

export function storeLogo(store: Pick<Store, 'templateConfig' | 'logo'>, custom: unknown = store.templateConfig?.custom): string {
  // An explicit empty value removes even a legacy shop logo. Legacy product
  // uploads were accepted by the public store API before store media existed.
  if (isRecord(custom) && Object.hasOwn(custom, 'logo')) {
    return isString(custom.logo) && isUploadPath(custom.logo, 'stores') ? custom.logo : '';
  }
  const previous = store.logo;
  return previous && (isUploadPath(previous, 'stores') || isUploadPath(previous, 'products')) ? previous : '';
}

export function publicStoreText(value: unknown, limit = 1000): string {
  return isString(value) && isContentTextValid(value, limit) ? value.trim() : '';
}

export function storeDisplayName(store: Pick<Store, 'name'>): string {
  return publicStoreText(store.name, 100) || 'فروشگاه';
}

export function automaticStoreAbout(store: Store, products: Product[], categories: Category[] = []): string {
  const name = storeDisplayName(store);
  const scoped = filterStoreProducts(store, products);
  const available = new Set(scoped.map(product => product.category));
  const titles = [...new Set(categories.filter(category => available.has(category.slug))
    .map(category => publicStoreText(category.title, 100)).filter(Boolean))].slice(0, 3);
  if (titles.length) {
    const list = new Intl.ListFormat('fa-IR', { type: 'conjunction' }).format(titles.map(title => '«' + title + '»'));
    return 'در ویترین «' + name + '» کالاهایی از دسته‌های ' + list + ' عرضه می‌شود. برای بررسی مشخصات و قیمت، صفحهٔ هر کالا را باز کنید.';
  }
  return 'این صفحه ویترین «' + name + '» است. با انتخاب هر کالا می‌توانید مشخصات، قیمت و وضعیت موجودی آن را ببینید.';
}

// Each editable text key has a live policy limit and a block in the editor.
const textFields = {
  storyHeading: ['bannerTitle','about'], storyCaption: ['bannerSubtitle','about'],
  faqTitle: ['bannerTitle','faq'], reviewsTitle: ['bannerTitle','testimonials'],
  timedTitle: ['bannerTitle','timedDeals'], footerTitle: ['bannerTitle','footer'],
  announcementText: ['announcement', 'announcement'],
  heroTitle: ['bannerTitle', 'hero'], heroSubtitle: ['bannerSubtitle', 'hero'], heroCtaText: ['button', 'hero'],
  lookbookTitle: ['bannerTitle', 'lookbook'], lookbookSubtitle: ['bannerSubtitle', 'lookbook'],
  categoriesTitle: ['bannerTitle', 'categoryRail'], collectionsTitle: ['bannerTitle', 'collections'],
  brandsTitle: ['bannerTitle', 'brands'], productsTitle: ['bannerTitle', 'products'], dealsTitle: ['bannerTitle', 'deals'],
  discountedTitle: ['bannerTitle', 'discounted'], featuredTitle: ['bannerTitle', 'featured'],
  bestSellersTitle: ['bannerTitle', 'bestsellers'], topRatedTitle: ['bannerTitle', 'topRated'],
} as const satisfies Partial<Record<keyof TemplateCustom, readonly [keyof ContentLimits, string]>>;
const textKeys = Object.keys(textFields) as Array<keyof typeof textFields>;

const counts = ['categoriesCount', 'dealsCount', 'discountedCount', 'featuredCount', 'bestsellersCount', 'topRatedCount'] as const;
const entries = (value: unknown) => Array.isArray(value) ? value.filter(isRecord).slice(0, MAX_TEMPLATE_ITEMS) : [];

// Use a positive field list even for previously saved profiles and local drafts.
// In particular, never reflect old HTML, contact details, reviews or FAQ entries.
export function cleanTemplateCustom(
  value: unknown,
  limits?: ContentLimits,
  isAvailable: (destination: string) => boolean = () => true,
): TemplateCustom {
  if (!isRecord(value)) return {};
  const text = (raw: unknown, kind: keyof ContentLimits) => publicStoreText(raw, limits?.[kind] ?? 1000);
  const link = (raw: unknown) => {
    const target = templateDestination(raw);
    return target && isAvailable(target) ? target : '';
  };
  const custom: TemplateCustom = {};
  for (const key of textKeys) {
    if (isString(value[key])) custom[key] = text(value[key], textFields[key][0]);
  }
  if (Object.hasOwn(value, 'logo')) custom.logo = storeLogo({}, value);
  for (const key of ['heroImage', 'heroMobileImage', 'storyPhoto', 'loginPhoto', 'lookbookImage'] as const) {
    if (key in value) custom[key] = templateImage(value[key]);
  }
  for (const key of ['heroCtaLink', 'announcementLink', 'lookbookLink'] as const) {
    if (key in value) custom[key] = link(value[key]);
  }
  for (const key of counts) {
    const count = value[key];
    if (typeof count === 'number' && Number.isInteger(count) && count > 0) {
      custom[key] = Math.min(count, key === 'categoriesCount' ? MAX_TEMPLATE_ITEMS : 50);
    }
  }
  for (const key of ['showSearch','showRelated','showCartOffers','showMenuImage','showGuide'] as const) {
    if (typeof value[key] === 'boolean') custom[key] = value[key];
  }
  if (typeof value.heroAutoplay === 'boolean') custom.heroAutoplay = value.heroAutoplay;
  if (value.heroIntervalSeconds != null) custom.heroIntervalSeconds = slideInterval(value.heroIntervalSeconds);
  if (Array.isArray(value.heroSlides)) {
    custom.heroSlides = entries(value.heroSlides).map(slide => ({
      ...(slide.mobileImage === undefined ? {} : { mobileImage: templateImage(slide.mobileImage) }),
      image: templateImage(slide.image), title: text(slide.title, 'bannerTitle'),
      subtitle: text(slide.subtitle, 'bannerSubtitle'), link: link(slide.link),
    }));
  }
  if (Array.isArray(value.banners)) {
    custom.banners = entries(value.banners).map(banner => ({
      image: templateImage(banner.image), title: text(banner.title, 'bannerTitle'), link: link(banner.link),
    }));
  }
  if (Array.isArray(value.categoryOverrides)) {
    custom.categoryOverrides = entries(value.categoryOverrides).flatMap(entry => {
      if (!isCategorySlug(entry.slug)) return [];
      return [{
        slug: entry.slug, label: text(entry.label ?? entry.name, 'bannerTitle'), image: templateImage(entry.image),
        ...(entry.collectionLink === undefined ? {} : { collectionLink: link(entry.collectionLink) }),
      }];
    });
  }
  const productLink = (raw: unknown) => {
    const dest = link(raw);
    return dest.startsWith('product:') ? dest : '';
  };
  const coordinate = (raw: unknown) => typeof raw === 'string' && /^(100|[1-9]?\d)$/.test(raw) ? raw : '50';
  if (Array.isArray(value.pins)) custom.pins = entries(value.pins).map(pin => ({
    link: productLink(pin.link), x: coordinate(pin.x), y: coordinate(pin.y),
  })).filter(pin => pin.link);
  if (Array.isArray(value.picks)) custom.picks = entries(value.picks).map(item => ({ link: productLink(item.link) })).filter(item => item.link);
  return custom;
}

export function invalidTemplateSection(custom: TemplateCustom, limits: ContentLimits): string | undefined {
  const invalid = (value: string | undefined, kind: keyof ContentLimits) =>
    Boolean(value && !isContentTextValid(value, limits[kind]));
  const key = textKeys.find(field => invalid(custom[field], textFields[field][0]));
  if (key) return textFields[key][1];
  if (custom.heroSlides?.some(slide => invalid(slide.title, 'bannerTitle') || invalid(slide.subtitle, 'bannerSubtitle'))) return 'hero';
  if (custom.banners?.some(banner => invalid(banner.title, 'bannerTitle'))) return 'banners';
  if (custom.categoryOverrides?.some(entry => invalid(entry.label ?? entry.name, 'bannerTitle'))) return 'categoryRail';
}
