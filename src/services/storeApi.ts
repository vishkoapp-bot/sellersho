import { apiRequest } from './apiClient';
import { contractApi } from './contractApi';
import { Store, Order } from '../types';
import { recordVerifiedAdEvent } from './adProof';
import { financeOperation } from './financeOperation';

export interface SellerVariantEffectiveMargin {
  productId: string;
  variantId: string;
  marginPct: number;
  tier: string;
  locked: boolean;
  ceilingPct: number;
  referenceCost: number;
  finalPrice: number;
}

export interface RegisterStorePayload {
  storeName: string;
  slug: string;
  ownerName: string;
  profitMarginPercent?: number;
  referralCode?: string;
  acceptedContractVersion: number;
}

export interface StorePricingPayload {
  type?: 'product' | 'niche' | 'store_margin' | 'niche_zero';
  action?: 'set' | 'clear';
  targetId?: string;
  value?: number;
  mode?: 'percent';
  profitMarginPercent?: number;
  productOverrides?: Record<string, { value: number; mode: 'percent' }>;
  nicheOverrides?: Record<string, { value: number; mode: 'percent' }>;
}

export interface ReferralBonusNotice {
  id: string;
  referredStoreId: string;
  referredStoreName: string;
  amount: number;
  releasedAt: string;
  message: string;
}

export interface StoreReferralItem {
  id: string;
  name: string;
  slug: string;
  ownerName: string;
  totalSales: number;
  isActivated?: boolean;
  bonusStatus?: 'locked' | 'released' | 'none';
  bonusAmount?: number;
  earnedCommission?: number;
  totalPlatformFee?: number;
}

export interface StoreBalanceResponse {
  storeId: string;
  balance: number;
  unsettledAmount: number;
  availableAmount: number;
  bonusLocked: number;
  bonusAvailable: number;
  bonusTotal: number;
  referralCommissionEarned: number;
  lastReleasedAt?: string;
}

export interface WalletBreakdownResponse {
  storeId: string;
  pendingProfit: number;
  releasedProfit: number;
  availableAmount: number;
  pendingEarlyGross: number;
  settlementSettings?: { settlementDay?: number; earlyWithdrawalFeePct?: number; earlyWithdrawalMinimumToman?: number };
}

export interface EarlyWithdrawalResponse {
  id: string;
  storeId: string;
  grossAmount: number;
  feePct: number;
  feeAmount: number;
  netAmount: number;
  shaba: string;
  bankName: string;
  status: string;
  rejectionReason?: string;
  payoutRequestId?: string;
  createdAt: string;
  processedAt?: string;
  deadlineAt?: string;
}

export interface SellerPayoutResponse {
  id: string;
  storeId: string;
  amount: number;
  status: string;
  createdAt?: string;
  requestDate?: string;
}

interface SellerServicePurchaseResponse {
  trial?: boolean;
  revision?: number;
  id: string;
  activePlanId: string;
  planExpiresAt: string;
  amount: number;
  durationDays: number;
}

export interface SellerReportResponse { revenue: number; profit: number; orders: number; units: number; pendingProfit?: number; }
export interface SellerTicket { id: string; subject: string; status: string; createdAt: string; messages: string[]; }
export interface SellerCampaign { id: string; storeId: string; name: string; type: 'widget'|'banner'|'link'; status: 'draft'|'active'|'paused'|'archived'; productIds: string[]; configuration: Record<string, unknown>; }
export interface SellerCampaignAnalytics { campaignId: string; impressions: number; clicks: number; ctr: number; }

export interface StoreTemplate {
  id: string;
  name: string;
  description: string;
  thumbnailUrl: string;
  isActive: boolean;
}

export interface SellerStoreTemplate {
  storeId: string;
  templateId: string;
  templateConfig: Record<string, unknown>;
}

// Merge-phase backend: live shape the rebuilt SellerAnalyticsTab reads
// (its own LiveSellerAnalytics interface); the old shape is retired
// with the handler reshape.
export interface SellerAnalytics {
  totalRevenue: number;
  orderCount: number;
  avgOrderValue: number;
  sellerProfit: number;
  views?: number;
  conversionRate?: number;
  periodComparison?: { current: { revenue: number; orders: number; avgOrderValue: number; profit: number }; previous: { revenue: number; orders: number; avgOrderValue: number; profit: number } };
  statusBreakdown?: Array<{ status: string; count: number }>;
  daily?: Array<{ date: string; revenue: number; orders: number }>;
  topProducts?: Array<{ productId: string; name: string; quantity: number; revenue: number }>;
  productRows?: Array<{ productId: string; name: string; quantity: number; revenue: number; profit: number; returnRate: number; returnedQty: number; views?: number; conversionRate?: number; reviewsCount: number; rating: number; stock: number; daysLeft: number | null }>;
}

// Merge-phase backend: live bare shape the rebuilt
// SellerSearchInsightTab reads (no wrapper).
export interface SearchInsightTerm {
  term: string;
  searches: number;
  zeroResultSearches: number;
}

export interface SearchInsightCatalogMatch {
  inStock?: boolean;
  productId: string;
  title: string;
  imageUrl?: string;
}

export interface SearchInsightUnmetTerm extends SearchInsightTerm {
  catalogMatches: SearchInsightCatalogMatch[];
}

export interface SellerSearchInsight {
  topSearches: SearchInsightTerm[];
  unmetInStore: SearchInsightUnmetTerm[];
  unmetCatalog: SearchInsightTerm[];
}

export interface DiscountCampaign {
  id: string;
  storeId?: string;
  name: string;
  scope: 'product' | 'variant' | 'niche' | 'store';
  targetId: string;
  mode: 'percent' | 'fixed';
  value: number;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

export interface DiscountCampaignPayload {
  name: string;
  scope: 'product' | 'variant' | 'niche' | 'store';
  targetId: string;
  /** فقط برای scope='variant': محصولِ واریانت (برای نمایش) */
  productId?: string;
  mode: 'percent' | 'fixed';
  value: number;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

export interface DiscountCode {
  id: string;
  storeId: string;
  code: string;
  mode: 'percent' | 'fixed';
  value: number;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  maxUses?: number;
  maxUsesPerUser: number;
  usedCount: number;
  createdAt: string;
}

export interface DiscountCodePayload {
  code: string;
  mode: 'percent';
  value: number;
  startsAt: string;
  endsAt: string;
  maxUses?: number;
  maxUsesPerUser: number;
}

export interface SellerProductCandidate {
  id: string;
  title: string;
  imageUrl: string;
  isActive: boolean;
  inStock?: boolean;
  pricing?: {
    referenceCost: number; suggestedPrice: number; estimatedMargin: number;
    variantPrices?: { variantId: string; referenceCost: number; finalPrice: number }[];
    isVariable?: boolean; variantCount?: number;
    marginPercentMin?: number; marginPercentMax?: number;
    profitMin?: number; profitMax?: number; marginIsAutomatic?: boolean;
  };
}

export interface SellerProductCandidatesResponse {
  success: boolean;
  products: SellerProductCandidate[];
  nextCursor: string | null;
  hasMore: boolean;
}

interface SellerProductCandidatesParams {
  storeSlug: string;
  inStockOnly?: boolean;
  availableFirst?: boolean;
  includePricing?: boolean;
  q?: string;
  cursor?: string;
  limit?: number;
  ids?: string[];
  topicIds?: string[];
}

export function buildProductCandidatesQuery({ storeSlug, q, cursor, limit, ids, topicIds, inStockOnly, availableFirst, includePricing }: SellerProductCandidatesParams): string {
  const query = new URLSearchParams({ storeSlug });
  if (q !== undefined) query.set('q', q);
  if (cursor !== undefined) query.set('cursor', cursor);
  if (limit !== undefined) query.set('limit', String(limit));
  if (ids?.length) query.set('ids', ids.join(','));
  topicIds?.forEach(id => query.append('topic', id));
  if (inStockOnly !== undefined) query.set('inStockOnly', String(inStockOnly));
  if (availableFirst && inStockOnly === false) query.set('availableFirst', '1');
  if (includePricing) query.set('includePricing', '1');
  return query.toString();
}

export interface StoreIdentityChange {
  id: string;
  kind: 'store_name' | 'store_slug';
  value: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
}

export const storeApi = {
  saveAdWidget: (slug: string, config: NonNullable<Store['sellerDealsWidgetConfig']>) => apiRequest<NonNullable<Store['sellerDealsWidgetConfig']>>(`/stores/${encodeURIComponent(slug)}/ad-widget`, { method: 'PUT', auth: true, body: JSON.stringify(config) }),
  getSellerCampaigns: async (slug: string): Promise<SellerCampaign[]> => {
    const rows = await apiRequest<SellerCampaign[]>(`/stores/${encodeURIComponent(slug)}/campaigns`, { auth: true });
    if (!Array.isArray(rows) || rows.some(row => !row?.id)) throw new Error("فهرست تبلیغات معتبر نیست.");
    return rows;
  },
  /**
   * Keep campaign creation on the common authenticated client.  Besides
   * attaching the current token, this gives the seller panel the same
   * timeout, Persian error mapping and session-expiry handling as every
   * other mutation in the product.
   */
  createSellerCampaign: (slug: string, payload: Pick<SellerCampaign, 'name' | 'type' | 'productIds' | 'status'> & { configuration?: Record<string, unknown> }) =>
    apiRequest<SellerCampaign>(`/stores/${encodeURIComponent(slug)}/campaigns`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ ...payload, configuration: payload.configuration ?? {} }),
    }),
  getSellerCampaignAnalytics: async (slug: string, id: string): Promise<SellerCampaignAnalytics> => apiRequest<SellerCampaignAnalytics>(`/stores/${encodeURIComponent(slug)}/campaigns/${id}/analytics`, { auth: true }),
  setSellerCampaignStatus: async (slug: string, id: string, status: SellerCampaign['status']): Promise<void> => apiRequest<void>(`/stores/${encodeURIComponent(slug)}/campaigns/${id}`, { method: 'PATCH', auth: true, body: JSON.stringify({ status }) }),
  updateSellerCampaign: async (slug: string, id: string, payload: { name: string; productIds: string[] }): Promise<void> => apiRequest<void>(`/stores/${encodeURIComponent(slug)}/campaigns/${id}`, { method: 'PATCH', auth: true, body: JSON.stringify(payload) }),
  getSellerCampaignHistory: async (slug: string, id: string): Promise<Array<{ action: string; createdAt: string }>> => apiRequest(`/stores/${encodeURIComponent(slug)}/campaigns/${id}/history`, { auth: true }),
  getPublicSellerCampaigns: async (slug: string): Promise<SellerCampaign[]> => apiRequest<SellerCampaign[]>(`/stores/${encodeURIComponent(slug)}/public-campaigns`),
  recordSellerAdEvent: recordVerifiedAdEvent,
  getAllStores: async (): Promise<Store[]> => {
    return apiRequest<Store[]>('/stores', { method: 'GET' });
  },

  getOwnedStores: async (): Promise<Store[]> => {
    return apiRequest<Store[]>('/stores/mine', { method: 'GET', auth: true });
  },

  getStoreBySlug: async (slug: string): Promise<Store> => {
    return apiRequest<Store>(`/stores/${encodeURIComponent(slug)}`, { method: 'GET' });
  },

  getAddressAvailability: async (slug: string, signal: AbortSignal): Promise<boolean> => {
    const query = new URLSearchParams({ slug });
    const result = await apiRequest<{ available?: boolean }>('/stores/register/availability?' + query, { auth: true, signal });
    if (typeof result?.available !== 'boolean') throw new Error('پاسخ بررسی نشانی کامل نیست.');
    return result.available;
  },

  getSellerContract: contractApi.sellerContract,

  registerStore: async (payload: RegisterStorePayload): Promise<Store> => {
    return apiRequest<Store>('/stores/register', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  updateStorePricing: async (slug: string, payload: StorePricingPayload) => {
    return apiRequest<{ success: boolean; storeId: string }>(`/stores/${encodeURIComponent(slug)}/pricing`, {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  getSellerVariantEffectiveMargins: async (storeId: string, signal?: AbortSignal): Promise<SellerVariantEffectiveMargin[]> => {
    const rows: SellerVariantEffectiveMargin[] = [];
    const query = new URLSearchParams({ storeId });
    let cursor: string | undefined;
    do {
      if (cursor) query.set('cursor', cursor);
      const page: { items: SellerVariantEffectiveMargin[]; nextCursor?: string } = await apiRequest(
        '/seller/variant-effective-margins?' + query, { auth: true, signal },
      );
      rows.push(...page.items);
      if (page.nextCursor && page.nextCursor === cursor) throw new Error('Unchanged variant pricing cursor');
      cursor = page.nextCursor;
    } while (cursor);
    return rows;
  },

  // Seller variant margins (percent-only, D28).
  getSellerVariantOverrides: async (storeId: string): Promise<Array<{ storeId: string; productId: string; variantId: string; value: number; mode: string }>> => {
    // The backend wraps the list ({ overrides: [...] }) — unwrap it here so
    // callers always receive the bare array. A wrapped object is not
    // iterable, which silently restored nothing in the pricing modal.
    const data: any = await apiRequest('/seller/variant-overrides?storeId=' + encodeURIComponent(storeId), {
      method: 'GET',
      auth: true,
    });
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.overrides)) return data.overrides;
    return [];
  },

  setSellerVariantOverride: async (payload: { storeId: string; productId: string; variantId: string; value: number; mode: 'percent' }): Promise<any> => {
    return apiRequest<any>('/seller/variant-overrides', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  deleteSellerVariantOverride: async (storeId: string, productId: string, variantId: string): Promise<any> => {
    return apiRequest<any>('/seller/variant-overrides?storeId=' + encodeURIComponent(storeId) + '&productId=' + encodeURIComponent(productId) + '&variantId=' + encodeURIComponent(variantId), {
      method: 'DELETE',
      auth: true,
    });
  },

  // P2(a): per-store variant visibility. Absence of a row = visible;
  // isVisible=false hides the variant in this store only (the global
  // isActive and stock are untouched). Central store: 403 server-side.
  setSellerVariantVisibility: async (storeSlug: string, productId: string, variantId: string, isVisible: boolean): Promise<any> => {
    return apiRequest<any>(`/seller/stores/${encodeURIComponent(storeSlug)}/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}/visibility`, {
      method: 'PUT',
      auth: true,
      body: JSON.stringify({ isVisible }),
    });
  },

  // P2(c): per-store default variant (one row per store-product).
  // PUT replaces the previous default; DELETE falls back to the
  // product-level isDefault. Central store: 403 server-side.
  setSellerStoreDefaultVariant: async (storeSlug: string, productId: string, variantId: string): Promise<any> => {
    return apiRequest<any>(`/seller/stores/${encodeURIComponent(storeSlug)}/products/${encodeURIComponent(productId)}/default-variant`, {
      method: 'PUT',
      auth: true,
      body: JSON.stringify({ variantId }),
    });
  },

  deleteSellerStoreDefaultVariant: async (storeSlug: string, productId: string): Promise<any> => {
    return apiRequest<any>(`/seller/stores/${encodeURIComponent(storeSlug)}/products/${encodeURIComponent(productId)}/default-variant`, {
      method: 'DELETE',
      auth: true,
    });
  },

  // PERF-02: GET /stores/{slug}/orders returns a paginated envelope
  // {orders, nextCursor, hasMore, limit}, not a bare array. Unwrap it
  // here (exactly like getPayouts) so callers always receive an array.
  // The bare envelope object has no .filter, which crashed the wallet
  // tab on every mount (C1) and emptied the orders tab (C4).
  getStoreOrders: async (slug: string, { signal }: { signal?: AbortSignal } = {}): Promise<Order[]> => {
    const data: any = await apiRequest(`/stores/${encodeURIComponent(slug)}/orders`, {
      method: 'GET',
      auth: true,
      signal,
    });
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.orders)) return data.orders;
    return [];
  },

  saveStoreSettings: async (slug: string, config: Record<string, unknown>): Promise<Store> => apiRequest<Store>(`/stores/${encodeURIComponent(slug)}/settings`, { method: 'PUT', auth: true, body: JSON.stringify(config) }),
  saveStoreProducts: async (slug: string, productIds: string[], requireAvailableIds?: string[], selectedVariantIds?: Record<string, string[]>): Promise<Store> => apiRequest<Store>(`/stores/${encodeURIComponent(slug)}/products`, { method: 'PUT', auth: true, body: JSON.stringify({ productIds, requireAvailableIds, selectedVariantIds }) }),
  getSellerProductCandidates: async (params: SellerProductCandidatesParams): Promise<SellerProductCandidatesResponse> =>
    apiRequest<SellerProductCandidatesResponse>(`/seller/product-candidates?${buildProductCandidatesQuery(params)}`, { method: 'GET', auth: true }),
  purchaseService: (slug: string, service: string, storeId: string, quote?: import('./sellerMembership').PlanQuote) => financeOperation<SellerServicePurchaseResponse>(
    `/stores/${encodeURIComponent(slug)}/services`, { service, quote }, `seller:${storeId}:service`,
    value => value.id === storeId && value.activePlanId === service
      && Number.isSafeInteger(value.amount)
      && (quote ? value.amount === quote.amount && value.revision === quote.revision + 1
        && (quote.amount === 0 ? value.trial === true : quote.amount > 0 && !value.trial) : value.amount > 0)
      && Number.isSafeInteger(value.durationDays) && value.durationDays > 0
      && typeof value.planExpiresAt === 'string' && Number.isFinite(Date.parse(value.planExpiresAt)),
  ),
  getOwnedBalance: async (slug: string, { signal }: { signal?: AbortSignal } = {}): Promise<StoreBalanceResponse> => apiRequest<StoreBalanceResponse>(`/stores/${encodeURIComponent(slug)}/balance`, { auth: true, signal }),
  // PERF-02 Step 9: payouts now page (envelope with `payouts`).
  getPayouts: async (slug: string, { signal }: { signal?: AbortSignal } = {}): Promise<SellerPayoutResponse[]> => {
    const res = await apiRequest<SellerPayoutResponse[] | { payouts?: SellerPayoutResponse[] }>(`/stores/${encodeURIComponent(slug)}/payouts`, { auth: true, signal });
    const payouts = Array.isArray(res) ? res : res?.payouts;
    if (!Array.isArray(payouts) || payouts.some(payout => typeof payout?.id !== 'string' || !payout.id
      || typeof payout.storeId !== 'string' || !Number.isSafeInteger(payout.amount) || typeof payout.status !== 'string')) {
      throw new Error('دریافت وضعیت واریزها انجام نشد.');
    }
    return payouts;
  },
  requestPayout: async (slug: string, amount: number, shaba: string, storeId: string): Promise<unknown> => financeOperation(`/stores/${encodeURIComponent(slug)}/payouts`, { amount, shaba }, `seller:${storeId}:payout`, value => typeof value.id === 'string' && !!value.id && typeof value.storeId === 'string' && value.storeId === storeId && value.amount === amount && value.status === 'pending'),
  getWalletBreakdown: async (slug: string, { signal }: { signal?: AbortSignal } = {}): Promise<WalletBreakdownResponse> => apiRequest<WalletBreakdownResponse>(`/stores/${encodeURIComponent(slug)}/wallet`, { auth: true, signal }),
  getEarlyWithdrawals: async (slug: string, { signal }: { signal?: AbortSignal } = {}): Promise<EarlyWithdrawalResponse[]> => {
    const withdrawals = await apiRequest<EarlyWithdrawalResponse[]>(`/stores/${encodeURIComponent(slug)}/early-withdrawals`, { auth: true, signal });
    if (!Array.isArray(withdrawals) || withdrawals.some(withdrawal => typeof withdrawal?.id !== 'string' || !withdrawal.id
      || typeof withdrawal.storeId !== 'string' || typeof withdrawal.status !== 'string'
      || !Number.isSafeInteger(withdrawal.grossAmount) || !Number.isSafeInteger(withdrawal.netAmount) || !Number.isSafeInteger(withdrawal.feeAmount))) {
      throw new Error('دریافت سوابق برداشت زودهنگام انجام نشد.');
    }
    return withdrawals;
  },
  requestEarlyWithdrawal: (slug: string, amount: number, shaba: string, storeId: string) => financeOperation<EarlyWithdrawalResponse>(
    `/stores/${encodeURIComponent(slug)}/early-withdrawals`,
    { amount, shaba: shaba.replace(/[\s-]/g, '').toUpperCase() }, `seller:${storeId}:early-withdrawal`,
    value => typeof value.id === 'string' && !!value.id && value.storeId === storeId && value.grossAmount === amount
      && Number.isSafeInteger(value.netAmount) && Number.isSafeInteger(value.feeAmount)
      && value.netAmount + value.feeAmount === amount && value.status === 'pending',
  ),
  // FIX 17: seller returns tab. Backend serves GET
  // /stores/{slug}/returns for authorised store reads; no client
  // function existed yet. Read-only list for the tab.
  getStoreReturns: async (slug: string): Promise<any[]> => {
    const data = await apiRequest<any>(`/stores/${encodeURIComponent(slug)}/returns`, { auth: true });
    return Array.isArray(data) ? data : (data?.returns ?? data?.data ?? []);
  },
  getSellerReport: async (slug: string, start?: string, end?: string, { signal }: { signal?: AbortSignal } = {}): Promise<SellerReportResponse> => {
    const params = new URLSearchParams(); if (start) params.set('start', start); if (end) params.set('end', end);
    return apiRequest<SellerReportResponse>(`/stores/${encodeURIComponent(slug)}/report?${params}`, { method: 'GET', auth: true, signal });
  },
  // PERF-02 Step 9: tickets now page (envelope with `tickets`).
  getSellerTickets: async (): Promise<SellerTicket[]> => {
    const res = await apiRequest<any>('/seller/tickets', { method: 'GET', auth: true });
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.tickets)) return res.tickets;
    return [];
  },
  createSellerTicket: async (subject: string, message: string): Promise<SellerTicket[]> => apiRequest<SellerTicket[]>('/seller/tickets', { method: 'POST', auth: true, body: JSON.stringify({ subject, message }) }),

  getStoreReferrals: async (slug: string): Promise<StoreReferralItem[]> => {
    return apiRequest<StoreReferralItem[]>(`/stores/${encodeURIComponent(slug)}/referrals`, {
      method: 'GET',
      auth: true,
    });
  },

  getStoreChanges: (slug: string, signal: AbortSignal) =>
    apiRequest<Pick<Store, 'id' | 'name' | 'slug'> & { changes: StoreIdentityChange[] }>(
      `/stores/${encodeURIComponent(slug)}/change-requests`, { auth: true, cache: 'no-store', signal }),

  requestStoreChange: (slug: string, payload: { kind: StoreIdentityChange['kind'] | 'custom_domain'; value: string }) =>
    apiRequest<Store & { change?: StoreIdentityChange }>(`/stores/${encodeURIComponent(slug)}/change-requests`, {
      method: 'POST', auth: true, body: JSON.stringify(payload),
    }),

  updateSupplyOption: async (productId: string, supplyOption: '3hour_local' | '1day' | '3day'): Promise<{ success: boolean; supply_option: string }> => {
    return apiRequest<{ success: boolean; supply_option: string }>(`/supplier/products/${productId}/supply-option`, {
      method: 'PUT',
      auth: true,
      body: JSON.stringify({ supply_option: supplyOption }),
    });
  },

  getStoreBalance: async (storeId: string): Promise<StoreBalanceResponse> => {
    return apiRequest<StoreBalanceResponse>(`/finance/stores/${encodeURIComponent(storeId)}/balance`, {
      method: 'GET',
      auth: true,
    });
  },

  getReferralNotifications: async (slug: string): Promise<ReferralBonusNotice[]> => {
    return apiRequest<ReferralBonusNotice[]>(`/stores/${encodeURIComponent(slug)}/referral-notifications`, {
      method: 'GET',
      auth: true,
    });
  },
  // ============ BEGIN TEAM 08 (live parity) ============
  // Team 08 owns the discount-campaigns + template calls in this file.
  // Team 05 adds requestStoreChange to the same file; the supervisor
  // resolves that file at integration, so all Team 08 additions stay
  // inside this one clearly-delimited block. Nothing outside it is
  // Team 08's.
  // Template API (D04, Team 01 backend): GET /store-templates,
  // GET/PUT /seller/store/template, POST /seller/store/template/publish.
  getStoreTemplates: async (signal?: AbortSignal): Promise<{ templates: StoreTemplate[] }> => {
    const data = await apiRequest<{ templates: StoreTemplate[] } | StoreTemplate[]>('/store-templates', { method: 'GET', signal });
    return Array.isArray(data) ? { templates: data } : data;
  },
  getSellerStoreTemplate: async (slug?: string, signal?: AbortSignal): Promise<SellerStoreTemplate> => {
    const qs = slug ? `?slug=${encodeURIComponent(slug)}` : '';
    return apiRequest<SellerStoreTemplate>(`/seller/store/template${qs}`, { method: 'GET', auth: true, signal });
  },
  updateSellerStoreTemplate: async (storeId: string, payload: { templateId: string; templateConfig: Record<string, unknown> }): Promise<SellerStoreTemplate> => {
    return apiRequest<SellerStoreTemplate>(`/seller/store/template?storeId=${encodeURIComponent(storeId)}`, { method: 'PUT', auth: true, body: JSON.stringify(payload) });
  },
  publishSellerStoreTemplate: async (storeId: string, payload: { templateId: string; templateConfig: Record<string, unknown> }): Promise<{ success: boolean; published: boolean; storeId: string; templateId: string }> => {
    return apiRequest(`/seller/store/template/publish?storeId=${encodeURIComponent(storeId)}`, { method: 'POST', auth: true, body: JSON.stringify(payload) });
  },
  // Seller analytics + search insight (D47, Team 01 backend).
  getSellerAnalytics: async (storeId?: string, { signal }: { signal?: AbortSignal } = {}): Promise<SellerAnalytics> => {
    const qs = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
    return apiRequest<SellerAnalytics>(`/seller/analytics${qs}`, { method: 'GET', auth: true, signal });
  },
  getSellerSearchInsight: async (): Promise<SellerSearchInsight> => {
    return apiRequest<SellerSearchInsight>('/seller/search-insight', { method: 'GET', auth: true });
  },
  // Discount campaigns (D48, MANAGEMENT ONLY): GET/POST/PATCH/DELETE
  // /stores/<slug>/discount-campaigns. No price application, no
  // discount-code calls, no checkout input. NOTE: this backend CRUD
  // route is not present in the base tree (Team 05 owns it); until it
  // lands these calls fail and the tab shows the error, not fake data.
  getDiscountCampaigns: async (slug: string): Promise<DiscountCampaign[]> => {
    const data = await apiRequest<DiscountCampaign[] | { campaigns: DiscountCampaign[] }>(`/stores/${encodeURIComponent(slug)}/discount-campaigns`, { method: 'GET', auth: true });
    return Array.isArray(data) ? data : (data.campaigns || []);
  },
  createDiscountCampaign: async (slug: string, payload: DiscountCampaignPayload): Promise<DiscountCampaign> => {
    return apiRequest<DiscountCampaign>(`/stores/${encodeURIComponent(slug)}/discount-campaigns`, { method: 'POST', auth: true, body: JSON.stringify(payload) });
  },
  updateDiscountCampaign: async (slug: string, id: string, payload: DiscountCampaignPayload): Promise<DiscountCampaign> => {
    return apiRequest<DiscountCampaign>(`/stores/${encodeURIComponent(slug)}/discount-campaigns/${encodeURIComponent(id)}`, { method: 'PATCH', auth: true, body: JSON.stringify(payload) });
  },
  deleteDiscountCampaign: async (slug: string, id: string): Promise<void> => {
    return apiRequest<void>(`/stores/${encodeURIComponent(slug)}/discount-campaigns/${encodeURIComponent(id)}`, { method: 'DELETE', auth: true });
  },
  // ============ TEAM DISCOUNTS (Phase 3) ============
  // Discount codes (new) + discount quote. Campaign CRUD above
  // (Team 08) is reused unchanged; no duplicate campaign routes.
  // Codes toggle uses PUT on the collection {id, isActive}
  // (old-branch shape); campaigns use PATCH /:id.
  getDiscountCodes: async (slug: string): Promise<DiscountCode[]> => {
    const data = await apiRequest<DiscountCode[] | { codes: DiscountCode[] }>(`/stores/${encodeURIComponent(slug)}/discount-codes`, { method: 'GET', auth: true });
    return Array.isArray(data) ? data : (data.codes || []);
  },
  createDiscountCode: async (slug: string, payload: DiscountCodePayload): Promise<DiscountCode> => {
    return apiRequest<DiscountCode>(`/stores/${encodeURIComponent(slug)}/discount-codes`, { method: 'POST', auth: true, body: JSON.stringify(payload) });
  },
  setDiscountCodeActive: async (slug: string, id: string, isActive: boolean): Promise<unknown> => {
    return apiRequest(`/stores/${encodeURIComponent(slug)}/discount-codes`, { method: 'PUT', auth: true, body: JSON.stringify({ id, isActive }) });
  },
  updateDiscountCodeLimits: async (slug: string, id: string, limits: { maxUses: number | null; maxUsesPerUser: number }): Promise<unknown> => {
    return apiRequest(`/stores/${encodeURIComponent(slug)}/discount-codes/${encodeURIComponent(id)}`, { method: 'PATCH', auth: true, body: JSON.stringify(limits) });
  },
  deleteDiscountCode: async (slug: string, id: string): Promise<unknown> => {
    return apiRequest(`/stores/${encodeURIComponent(slug)}/discount-codes`, { method: 'DELETE', auth: true, body: JSON.stringify({ id }) });
  },
  quoteDiscount: async (slug: string, payload: { items: { productId: string; variantId?: string; quantity: number }[]; discountCode?: string }, signal?: AbortSignal): Promise<{ payableAmount: number; originalPayable: number; sellerDiscount: number; discountCode?: string; discountCodeValid: boolean; couponDiscount: number; discountCodeError?: string }> => {
    return apiRequest(`/stores/${encodeURIComponent(slug)}/discount-quote`, { method: 'POST', auth: true, body: JSON.stringify(payload), signal });
  },
  // ============ END TEAM 08 (live parity) ============
};
