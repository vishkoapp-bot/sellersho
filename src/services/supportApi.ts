import { apiRequest } from './apiClient';

export type SupportRole = 'seller' | 'supplier';
export type SupportCategory = 'general' | 'order' | 'shipment' | 'return' | 'financial';
export type SupportStatus = 'open' | 'assigned' | 'pending' | 'resolved' | 'closed';

export interface SupportReferenceInput {
  kind: SupportCategory;
  referenceId?: string;
  referenceType?: string;
  referenceCode?: string;
  storeId?: string;
}

export interface SupportReference {
  category: SupportCategory;
  referenceId?: string;
  referenceType?: string;
  referenceLabel?: string;
}

export interface SupportTicket extends SupportReference {
  id: string;
  subject: string;
  status: SupportStatus;
  createdAt: string;
  messages: string[];
  messageTotal?: number;
}

export interface StaffSupportTicket extends Omit<SupportTicket, 'messages' | 'messageTotal'> {
  requesterRole: string;
  requesterAccountId: string;
  relatedOrderNumber: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  updatedAt?: string;
}

export interface StaffSupportMessage {
  id: string;
  body: string;
  isInternal: boolean;
  isRequester: boolean;
  createdAt: string;
}

export interface StaffTicketFilters {
  query?: string;
  status?: SupportStatus;
}

interface StaffSupportPage {
  nextCursor?: string;
  hasMore?: boolean;
}

const staffTicketPath = (id: string) => `/admin/tickets/${encodeURIComponent(id)}`;

export const supportApi = {
  preview(role: SupportRole, input: SupportReferenceInput, signal: AbortSignal) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(input)) if (value) params.set(key, value);
    return apiRequest<SupportReference>(`/${role}/tickets/context?${params}`, { auth: true, signal });
  },
  async create(role: SupportRole, input: SupportReferenceInput & { subject: string; message: string }, requestKey: string) {
    const receipt = await apiRequest<{ id: string }>(`/${role}/tickets`, { auth: true, method: 'POST', headers: { 'Idempotency-Key': requestKey }, body: JSON.stringify(input) });
    if (typeof receipt?.id !== 'string' || !receipt.id.trim()) throw new Error('ثبت تیکت تأیید نشد. با همین متن دوباره تلاش کنید.');
    return receipt;
  },
  list(role: SupportRole, cursor = '', signal?: AbortSignal) {
    const query = new URLSearchParams({ limit: '25' });
    if (cursor) query.set('cursor', cursor);
    return apiRequest<{ tickets: SupportTicket[]; nextCursor: string; hasMore: boolean }>(`/${role}/tickets?${query}`, { auth: true, signal });
  },
  staffList(filters: StaffTicketFilters = {}, cursor = '', signal?: AbortSignal) {
    const query = new URLSearchParams({ limit: '25' });
    if (filters.query) query.set('query', filters.query);
    if (filters.status) query.set('status', filters.status);
    if (cursor) query.set('cursor', cursor);
    return apiRequest<{ tickets: StaffSupportTicket[] } & StaffSupportPage>(`/admin/support/tickets?${query}`, { auth: true, signal, cache: 'no-store' });
  },
  staffThread(id: string, cursor = '', signal?: AbortSignal) {
    const query = new URLSearchParams({ limit: '25' });
    if (cursor) query.set('cursor', cursor);
    return apiRequest<{ messages: StaffSupportMessage[]; status: SupportStatus } & StaffSupportPage>(`${staffTicketPath(id)}?${query}`, { auth: true, signal, cache: 'no-store' });
  },
  async staffReply(id: string, body: string, isInternal: boolean, key: string) {
    const result = await apiRequest<{ success: boolean; ticketId: string; status: SupportStatus; message: StaffSupportMessage }>(`${staffTicketPath(id)}/reply`, { auth: true, method: 'POST', headers: { 'Idempotency-Key':key }, body: JSON.stringify({ body, isInternal }) });
    if (result?.success !== true || result.ticketId !== id || !result.message?.id || !result.status || result.message.isInternal !== isInternal) {
      throw new Error('ثبت پاسخ تأیید نشد. گفت‌وگو را دوباره بررسی کنید.');
    }
    return result;
  },
  async staffSetStatus(id: string, status: SupportStatus) {
    const result = await apiRequest<{ status: SupportStatus; updatedAt?: string; ticketId: string }>(staffTicketPath(id), { auth: true, method: 'PATCH', body: JSON.stringify({ status }) });
    if (result?.ticketId !== id || result.status !== status || !result.updatedAt) throw new Error('تغییر وضعیت تیکت تأیید نشد.');
    return result;
  },
};
