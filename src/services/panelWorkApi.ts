import { apiRequest } from './apiClient';

export interface SupplierWorkCounts {
  ready: number;
  overdue: number;
  openCartons: number;
  discrepancies: number;
}

export const getSupplierWorkCounts = (signal?: AbortSignal) =>
  apiRequest<SupplierWorkCounts>('/supplier/work-queue', { auth: true, signal });

export const getSellerWorkCounts = (slug: string, signal?: AbortSignal) =>
  apiRequest<{ orderFollowUp: number }>(`/stores/${encodeURIComponent(slug)}/work-queue`, { auth: true, signal });

export interface SellerHistoryPage {
  items: unknown[];
  nextCursor: string;
}

interface SellerHistoryOptions {
  work?: 'follow-up';
  search?: string;
  cursor?: string;
  signal?: AbortSignal;
}

async function getSellerHistoryPage(slug: string, resource: 'orders' | 'returns', { work, search, cursor, signal }: SellerHistoryOptions): Promise<SellerHistoryPage> {
  const params = new URLSearchParams();
  if (work) params.set('work', work);
  if (search) params.set('q', search);
  if (cursor) params.set('cursor', cursor);
  const query = params.size ? `?${params}` : '';
  const page = await apiRequest<Partial<Record<'orders' | 'returns' | 'data', unknown[]>> & { hasMore?: boolean; nextCursor?: string } | unknown[]>(
    `/stores/${encodeURIComponent(slug)}/${resource}${query}`, { auth: true, signal },
  );
  if (Array.isArray(page)) return { items: page, nextCursor: '' };
  const items = page?.[resource] ?? (resource === 'returns' ? page?.data : undefined);
  if (!Array.isArray(items) || (page?.hasMore && !page.nextCursor)) {
    throw new Error(resource === 'orders' ? 'دریافت سفارش‌های فروشگاه انجام نشد.' : 'دریافت مرجوعی‌های فروشگاه انجام نشد.');
  }
  return { items, nextCursor: page?.hasMore ? page.nextCursor ?? '' : '' };
}

export const getSellerOrderPage = (slug: string, options: SellerHistoryOptions = {}) => getSellerHistoryPage(slug, 'orders', options);
export const getSellerReturnPage = (slug: string, options: SellerHistoryOptions = {}) => getSellerHistoryPage(slug, 'returns', options);
