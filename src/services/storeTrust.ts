import { apiRequest } from './apiClient';

export type TrustStatus = 'none' | 'pending' | 'approved' | 'rejected';
export type StoreTrust = {
  platformVerified: boolean;
  status: TrustStatus;
  domain: string;
  enamadId: string;
  code: string;
  revision: number;
};
export function trustSealLinks(trust: Pick<StoreTrust, 'enamadId' | 'code'>) {
  if (!/^[1-9][0-9]{0,11}$/.test(trust.enamadId) || !/^[a-zA-Z0-9_-]{8,128}$/.test(trust.code)) return null;
  const query = new URLSearchParams({ id: trust.enamadId, Code: trust.code }).toString();
  return { href: 'https://trustseal.enamad.ir/?' + query, logo: 'https://trustseal.enamad.ir/logo.aspx?' + query };
}
export const trustStatusText: Record<TrustStatus, string> = {
  none: 'ثبت نشده', pending: 'در انتظار بررسی', approved: 'تأییدشده', rejected: 'نیاز به اصلاح',
};
export type TrustRole = 'admin' | 'seller' | 'public';
export function storeTrustRequest(storeId: string, role: TrustRole, body?: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<StoreTrust>(`/${role}/store-trust?storeId=${encodeURIComponent(storeId)}`, {
    auth: role !== 'public', method: body ? 'PUT' : 'GET', body: body && JSON.stringify(body), signal, timeout: 8000,
  });
}
