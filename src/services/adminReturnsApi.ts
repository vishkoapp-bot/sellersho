import { apiRequest } from './apiClient';
import type { CustomerReturnDto } from './orderApi';

export interface AdminReturnCase extends CustomerReturnDto {
  orderNumber?: string;
  returnCode?: string;
  adminNote?: string;
  shippedAt?: string;
  updatedAt?: string;
  returnShippingAmount?: number;
  returnShippingBearer?: string;
  items?: Array<NonNullable<CustomerReturnDto['items']>[number] & { title?: string; variantName?: string; receivedAt?: string }>;
}

export type AdminReturnDecision = 'approve' | 'reject';

export const adminReturnsApi = {
  async getPage(cursor: string, signal: AbortSignal) {
    const query = new URLSearchParams({ limit: '25' });
    if (cursor) query.set('cursor', cursor);
    const data = await apiRequest<{ returns: AdminReturnCase[]; nextCursor?: string }>(`/returns?${query}`, { auth: true, signal });
    if (!Array.isArray(data?.returns)) throw new Error('پاسخ فهرست مرجوعی‌ها کامل نیست.');
    return { items: data.returns, nextCursor: data.nextCursor ?? '' };
  },
  async getDetail(id: string, signal: AbortSignal) {
    const data = await apiRequest<{ return: AdminReturnCase }>(`/returns/${encodeURIComponent(id)}`, { auth: true, signal });
    if (!data?.return || data.return.id !== id) throw new Error('شناسهٔ مرجوعی مطابقت ندارد.');
    return data.return;
  },
  async decide(id: string, action: AdminReturnDecision, adminNote: string) {
    const data = await apiRequest<{ return: AdminReturnCase }>(`/returns/${encodeURIComponent(id)}/${action}`, {
      auth: true, method: 'POST', body: JSON.stringify({ adminNote }),
    });
    if (!data?.return || data.return.id !== id || data.return.status !== (action === 'approve' ? 'approved' : 'rejected')) {
      throw new Error('ثبت تصمیم مرجوعی تأیید نشد. وضعیت را دوباره دریافت کنید.');
    }
    return data.return;
  },
};
