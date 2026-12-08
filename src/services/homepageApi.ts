import { apiRequest } from './apiClient';

export interface HomepageSection {
  id: string;
  sectionType: string;
  title?: string | null;
  config?: Record<string, unknown> | null;
  sortOrder: number;
  isActive: boolean;
}

export const homepageSectionTypes = {
  secondary_slider: { label: 'اسلایدر پیشنهادها', description: 'بنرهای جایگاه اسلایدر دوم' },
  product_carousel: { label: 'ردیف کالاها', description: 'نمایش افقی کالاها' },
  tile_grid: { label: 'کاشی‌های تبلیغاتی', description: 'بنرهای جایگاه کاشی' },
  promo_banner: { label: 'بنر تبلیغاتی', description: 'بنرهای جایگاه تبلیغاتی' },
  store_carousel: { label: 'ویترین فروشندگان', description: 'فروشگاه‌های فعال فروشندگان' },
  product_grid: { label: 'شبکهٔ کالاها', description: 'نمایش چندستونهٔ کالاها' },
} as const;

type HomepageSectionType = keyof typeof homepageSectionTypes;

export const isEditableHomepageSection = (type: string): type is HomepageSectionType =>
  Object.hasOwn(homepageSectionTypes, type);

export const homepageSectionLabel = (type: string): string => {
  if (isEditableHomepageSection(type)) return homepageSectionTypes[type].label;
  if (type === 'trust_features') return 'نشان‌های اعتماد';
  if (type === 'suppliers_showcase') return 'ویترین تخصصی قدیمی';
  return 'بخش قدیمی';
};

export const sortHomepageSections = (sections: HomepageSection[]): HomepageSection[] =>
  [...sections].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));

export const homepageNumber = (value: unknown, min: number, max: number): number | undefined => {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isInteger(number) && number >= min && number <= max ? number : undefined;
};

export const tileLayouts = { double: 2, triple: 3, quad: 4 } as const;
export const homepageTileLayout = (value: unknown): keyof typeof tileLayouts | undefined =>
  typeof value === 'string' && Object.hasOwn(tileLayouts, value) ? value as keyof typeof tileLayouts : undefined;

export const homepageApi = {
  getSections: async (signal?: AbortSignal): Promise<HomepageSection[]> => {
    const res = await apiRequest<{ sections: HomepageSection[] }>('/homepage-sections', { signal });
    return res.sections || [];
  },
  getAdminSections: async (signal?: AbortSignal): Promise<HomepageSection[]> => {
    const res = await apiRequest<{ sections: HomepageSection[] }>('/admin/homepage-sections', { auth: true, signal });
    return res.sections || [];
  },
  updateSection: (id: string, section: Pick<HomepageSection, 'title' | 'isActive' | 'config'>) =>
    apiRequest(`/admin/homepage-sections/${encodeURIComponent(id)}`, { method: 'PUT', auth: true, body: JSON.stringify(section) }),
  reorderSections: (order: string[]) =>
    apiRequest('/admin/homepage-sections/reorder', { method: 'PUT', auth: true, body: JSON.stringify({ order }) }),
};
