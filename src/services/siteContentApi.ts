import { apiRequest } from './apiClient';
import { sharedPublicRead } from './sharedPublicRead';

export interface StaticPageContent {
  key: string;
  title: string;
  content: string;
  sortOrder: number;
  isActive: boolean;
}

export interface FaqItem {
  q: string;
  a: string;
}

export function parseFaqItems(content: string): FaqItem[] | null {
  try {
    const items: unknown = JSON.parse(content);
    if (Array.isArray(items) && items.every(item => typeof item?.q === 'string' && typeof item?.a === 'string')) {
      return items as FaqItem[];
    }
  } catch {
    // An invalid stored value can still be shown to the editor for repair.
  }
  return null;
}

function publicReads() {
  return {
    getContent: sharedPublicRead(async () => {
      const data = await apiRequest<{ content?: Record<string, unknown> }>('/site-content');
      return data?.content ?? {};
    }),
    getStaticPages: sharedPublicRead(async () => {
      const data = await apiRequest<{ pages: StaticPageContent[] }>('/static-pages');
      if (!Array.isArray(data?.pages)) throw new Error('پاسخ صفحات عمومی کامل دریافت نشد.');
      return data.pages.filter(page => page.isActive);
    }),
  };
}

let reads = publicReads();
export const siteContentApi = {
  getContent: () => reads.getContent(),
  getStaticPages: () => reads.getStaticPages(),
  clearCache: () => { reads = publicReads(); },
};
