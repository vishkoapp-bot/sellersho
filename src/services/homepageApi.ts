import { apiRequest } from './apiClient';

export interface HomepageSection {
  id: string;
  sectionType: string;
  title?: string | null;
  config?: Record<string, unknown> | null;
  sortOrder: number;
  isActive: boolean;
}

export interface HomepageSectionHistory {
  id: string;
  sectionId: string;
  action: 'created' | 'updated' | 'deleted' | 'restored' | string;
  sectionType: string;
  title?: string | null;
  config?: Record<string, unknown> | null;
  sortOrder: number;
  isActive: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  changedBy?: string | null;
  changedAt?: string | null;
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

export const homepageSelectionLimit = 24;
export const homepageSelectionKey = (type: string) => {
  if (type === 'product_grid' || type === 'product_carousel') return 'productIds';
  if (type === 'store_carousel') return 'storeIds';
  return 'bannerIds';
};
export const homepageBannerPosition = (type: string) => type === 'secondary_slider' ? 'secondary' : type === 'tile_grid' ? 'tile' : 'promo';
export function homepageSelection(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return;
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && !!id.trim() && id.length <= 100))].slice(0, homepageSelectionLimit);
}
export function orderHomepageItems<T extends { id: string }>(items: T[], selection: string[] | undefined): T[] {
  if (!selection) return items;
  const byID = new Map(items.map(item => [item.id, item]));
  return selection.flatMap(id => {
    const item = byID.get(id);
    return item ? [item] : [];
  });
}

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
  getHistory: async (params: { sectionId?: string; limit?: number; offset?: number } = {}, signal?: AbortSignal): Promise<{ history: HomepageSectionHistory[]; hasMore: boolean }> => {
    const query = new URLSearchParams();
    if (params.sectionId) query.set('sectionId', params.sectionId);
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.offset !== undefined) query.set('offset', String(params.offset));
    const suffix = query.toString() ? `?${query.toString()}` : '';
    const res = await apiRequest<{ history: HomepageSectionHistory[]; hasMore?: boolean }>(`/admin/homepage-sections/history${suffix}`, { auth: true, signal });
    return { history: Array.isArray(res.history) ? res.history : [], hasMore: res.hasMore === true };
  },
  updateSection: (id: string, section: Pick<HomepageSection, 'title' | 'isActive' | 'config'>) =>
    apiRequest(`/admin/homepage-sections/${encodeURIComponent(id)}`, { method: 'PUT', auth: true, body: JSON.stringify(section) }),
  reorderSections: (order: string[]) =>
    apiRequest('/admin/homepage-sections/reorder', { method: 'PUT', auth: true, body: JSON.stringify({ order }) }),
  createSection: (section: Omit<HomepageSection, 'id'>) =>
    apiRequest<{ id: string }>('/admin/homepage-sections', { method: 'POST', auth: true, body: JSON.stringify(section) }),
};
