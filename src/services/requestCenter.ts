import { apiRequest } from './apiClient';

export interface RequestSummary {
  kind: string; id: string; name: string | null; role: string; title: string | null;
  owner: string | null; status: string; target: string | null; waiting: boolean;
  created: string; reviewed: string | null; reviewer: string | null; reason: string | null;
  history?: {action:string;at:string;role:string;field?:string;reason?:string}[] | null;
  detail: Record<string, string | number | null> | null;
}
export interface RequestPage {
  total: number; pending: number; items: RequestSummary[];
  kinds: string[] | null; roles: string[] | null; statuses: string[] | null;
}
export const initialFilters = { kind: '', status: 'waiting', role: '', q: '', from: '', until: '', offset: 0 };

export function centerQuery(filters: typeof initialFilters) {
  const params = new URLSearchParams({ scope: 'center' });
  for (const [key, value] of Object.entries(filters)) {
    if (!value) continue;
    if (key === 'from' || key === 'until') {
      const date = new Date(String(value) + 'T00:00:00');
      if (key === 'until') date.setDate(date.getDate() + 1);
      params.set(key, date.toISOString());
    } else if (key === 'q') {
      params.set(key, String(value).trim().replace(/[۰-۹٠-٩]/g, c => String(c.charCodeAt(0) & 15)));
    } else params.set(key, String(value));
  }
  return params;
}

export async function readCenter(filters: typeof initialFilters, signal: AbortSignal) {
  const result = await apiRequest<RequestPage>('/admin/approvals?' + centerQuery(filters), { auth: true, cache: 'no-store', signal });
  if (!Number.isSafeInteger(result?.total) || !Number.isSafeInteger(result.pending) || !Array.isArray(result.items)
    || result.items.some(item => !item?.id || !item.kind || !item.status)) throw new Error('پاسخ مرکز درخواست‌ها کامل نیست.');
  return result;
}

const paths = {
  store: '/admin/stores/',
  settlement: '/finance/settlements/',
  challenge: '/admin/exclusivity-challenges/',
  early: '/finance/early-withdrawals/',
  withdrawal: '/admin/customer-withdrawals/',
};
export function canReviewInCenter(kind: string): kind is keyof typeof paths {
  return Object.prototype.hasOwnProperty.call(paths, kind);
}

export async function decideRequest(item: RequestSummary, status: 'approved' | 'rejected', reason: string) {
  if (!canReviewInCenter(item.kind) || item.status !== 'pending' || !item.id.trim()) throw new Error('وضعیت درخواست را دوباره بررسی کنید.');
  if (status === 'rejected' && !reason.trim()) throw new Error('دلیل رد را وارد کنید.');
  if (item.kind === 'settlement') {
    const result = await apiRequest<{success:boolean;requestId:string;status:string}>(
      paths.settlement + encodeURIComponent(item.id) + (status === 'approved' ? '/approve' : '/reject'),
      {method:'POST',auth:true,body:JSON.stringify({reason:status === 'rejected' ? reason.trim() : ''})});
    if (result?.success !== true || result.requestId !== item.id || result.status !== status) {
      throw new Error('ثبت تصمیم تسویه تأیید نشد. وضعیت را دوباره بررسی کنید.');
    }
    return;
  }
  if (item.kind === 'store') {
    const result = await apiRequest<{success:boolean;storeId:string;status:string}>(
      paths.store + encodeURIComponent(item.id) + (status === 'approved' ? '/approve' : '/reject'),
      {method:'POST',auth:true,body:JSON.stringify({reason:status === 'rejected' ? reason.trim() : ''})});
    if (result?.success !== true || result.storeId !== item.id || result.status !== (status === 'approved' ? 'active' : 'rejected')) {
      throw new Error('ثبت تصمیم فروشگاه تأیید نشد.');
    }
    return;
  }
  const body = { [item.kind === 'challenge' ? 'decision' : 'status']: status, reason: status === 'rejected' ? reason.trim() : '' };
  const result = await apiRequest<{id: string; success: boolean; status: string}>(paths[item.kind] + encodeURIComponent(item.id) + '/review', {
    method: 'POST', auth: true, body: JSON.stringify(body),
  });
  if (result?.success !== true || result.id !== item.id || result.status !== status) {
    throw new Error('ثبت تصمیم تأیید نشد. وضعیت درخواست را دوباره بررسی کنید.');
  }
}
