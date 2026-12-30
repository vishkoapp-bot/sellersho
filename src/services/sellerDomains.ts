import { apiRequest } from './apiClient';
export interface Domain { requestId?: string; rejectionReason?: string; domain: string; storeId: string; verificationToken: string; status: string; approved: boolean; rejected?: boolean; }

// Batch 1 (C6, H1): the live /seller/domains endpoint returns a bare
// array, but the panel fed the response straight into setDomains and
// then called domains.filter(...) on render. A single non-array payload
// (envelope change, null body, error page parsed as JSON) would throw
// on first mount and — with no error boundary — blank the whole app.
// Normalise defensively: bare array wins, {domains: [...]} is accepted,
// anything else becomes [] (empty state, never a throw).
export const normalizeDomainRows = (data: unknown): Domain[] => {
  const rows: unknown = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && 'domains' in data ? data.domains : undefined;
  if (!Array.isArray(rows)) return [];
  const domains: Domain[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const { domain, storeId, verificationToken, status, approved, rejected, requestId, rejectionReason } = row as Partial<Record<keyof Domain, unknown>>;
    if (typeof domain !== 'string' || domain.trim() === '') continue;
    domains.push({
      domain,
      storeId: typeof storeId === 'string' ? storeId : '',
      verificationToken: typeof verificationToken === 'string' ? verificationToken : '',
      status: typeof status === 'string' ? status : '',
      approved: approved === true,
      ...(rejected === true ? { rejected: true } : {}),
      ...(typeof requestId === 'string' && requestId.trim() && {requestId}),
      ...(rejected === true && typeof rejectionReason === 'string' && rejectionReason.trim() && {rejectionReason}),
    });
  }
  return domains;
};

export async function fetchSellerDomains(signal: AbortSignal) {
  const rows = await apiRequest<unknown>('/seller/domains', { auth: true, signal, cache: 'no-store' });
  if (!Array.isArray(rows) && !(rows && typeof rows === 'object' && 'domains' in rows && Array.isArray(rows.domains))) {
    throw new Error('فهرست دامنه‌ها کامل نیست.');
  }
  return normalizeDomainRows(rows);
}

export const activeStoreDomains = (rows: Domain[], storeId: string) => rows
  .filter(row => row.storeId === storeId && row.approved && !row.rejected && row.status === 'active')
  .map(row => row.domain);
