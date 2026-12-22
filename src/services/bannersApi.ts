import { apiRequest } from './apiClient';
import { sharedPublicRead } from './sharedPublicRead';
export interface ApiBanner {
  id: string;
  title: string;
  subtitle?: string | null;
  imageUrl: string;
  linkUrl?: string | null;
  position: string;
  sortOrder: number;
  isActive: boolean;
}

// Live title cleaning (live bundle `ms`): placeholder titles such as
// "بنر تبلیغاتی ۱" or "بنر کاشی‌ای ۲" are not display titles — live
// renders them as empty and shows only the banner image.
const GENERIC_TITLE = /^\s*(بنر\s+)?(کاشی[\s\u200c-]*ای|تبلیغات(ی)?)([\s\u200c-]*[۰-۹٠-٩0-9]+)?\s*$/;

export const cleanBannerTitle = (title?: string | null): string => {
  const t = (title || '').trim();
  if (!t || GENERIC_TITLE.test(t)) return '';
  return t;
};

// Released campaign assets are bundled with the storefront. Other CMS
// images, including newer revisions, keep their original URLs.
const bundledCampaign = /^\/static\/uploads\/banners\/(selersho-editorial-(?:central-selection|digital|home|style|beauty|gifts|curated|tile-(?:digital|home|style|sport))-v1\.webp)$/;
export const centralCampaignImage = (imageUrl: string) => {
  const file = imageUrl.trim().match(bundledCampaign)?.[1];
  return file ? `/storefront/campaigns/${file}` : imageUrl.trim();
};

// Live banner validity (`md`): a banner is usable when it carries an
// image, a subtitle, or a link — not merely when its title is non-empty.
export const isUsableBanner = (b: ApiBanner): boolean =>
  !!(b.imageUrl || '').trim() || !!(b.subtitle || '').trim() || !!(b.linkUrl || '').trim();

const getActiveBanners = sharedPublicRead(async () => {
  const { banners } = await apiRequest<{ banners: ApiBanner[] }>('/banners');
  return (banners ?? []).filter(banner => banner.isActive !== false);
});

export const bannersApi = {
  getBanners: async (position: string): Promise<ApiBanner[]> =>
    (await getActiveBanners()).filter(banner => banner.position === position),
};

export const centralDestinations: Record<string, string> = {
  '': 'پیشنهاد خودکار ویترین', '/': 'صفحهٔ نخست', '/catalog': 'همهٔ کالاها', '/categories': 'فهرست دسته‌ها',
  '/?shop=1': 'فروشگاه مرکزی',
  '#products-section': 'منتخب کالاهای صفحهٔ نخست',
  '/about': 'دربارهٔ سلرشو', '/faq': 'پرسش‌های متداول', '/terms': 'قوانین', '/privacy': 'حریم خصوصی', '/license': 'مجوزها',
};

const attributionParams = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']);

export function isCentralDestination(value: string): boolean {
  if (Object.hasOwn(centralDestinations, value)) return true;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\') || value.length > 500) return false;
  try {
    const url = new URL(value, 'https://sellersho.com');
    if (url.origin !== 'https://sellersho.com' || url.hash) return false;
    const path = decodeURIComponent(url.pathname);
    const productPath = /^\/product\/[A-Za-z0-9_-]{1,128}(?:\/[\p{L}\p{N}\p{M}\u200c_-]{1,150})?\/?$/u.test(path);
    const routeParams = productPath ? ['spnc'] : ['shop', 'category'];
    for (const key of url.searchParams.keys()) {
      if ((!attributionParams.has(key) && !routeParams.includes(key)) || url.searchParams.getAll(key).length > 1) return false;
    }
    if (productPath) {
      const model = url.searchParams.get('spnc');
      return model === null || /^[A-Za-z0-9_-]{1,128}$/.test(model);
    }
    if (path === '/' && url.searchParams.get('shop') === '1' && !url.searchParams.has('category')) return true;
    if (url.searchParams.has('shop')) return false;
    const category = url.searchParams.get('category');
    return (path === '/' || path === '/catalog') && !!category && /^[\p{L}\p{N}\p{M}\u200c_-]{1,150}$/u.test(category);
  } catch {
    return false;
  }
}
