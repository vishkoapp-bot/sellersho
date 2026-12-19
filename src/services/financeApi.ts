import { financeOperation } from './financeOperation';
import { apiRequest } from './apiClient';

export interface LedgerEntryDto {
  id: string;
  date: string;
  targetAccount: string;
  targetType: 'seller' | 'supplier' | 'carrier' | 'platform';
  type: 'debit' | 'credit';
  amount: number;
  reason: string;
  operator: string;
  relatedOrderOrDispute?: string;
  createdAt: string;
}

export interface LedgerPage {
  entries: LedgerEntryDto[];
  nextCursor?: string;
  hasMore: boolean;
  limit: number;
}

export function recentLedgerWindow(now = new Date(), offset = 0) {
  const end = new Date(now);
  end.setUTCDate(end.getUTCDate() - offset * 31);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 30);
  return { dateFrom: start.toISOString().slice(0, 10), dateTo: end.toISOString().slice(0, 10), limit: 100 };
}

export interface PendingPaymentOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  amountToman: number;
  paymentStatus: string;
  status: string;
  createdAt: string;
  ageHours: number;
}

export interface PendingPaymentsPage {
  success: boolean;
  orders: PendingPaymentOrder[];
  nextCursor?: string;
  hasMore: boolean;
  limit: number;
}

export interface DisputeOutcome {
 disputeId: string; orderId: string; action: string; responsibleParty: string;
 claimAmount: number; decisionTime?: string; replay: boolean; orderStatus: string;
 sellerReleaseState: 'awaiting_delivery'|'awaiting_window'|'held'|'eligible'|'released'|'needs_review';
 holdReasons: string[]; refundScope: 'order';
 refund: {status:'none'|'pending'|'succeeded'|'failed'|'unknown'; amountToman:number; pendingToman:number; succeededToman:number; failedToman:number; unknownToman:number; needsReview:boolean};
}

export interface DisputeDto {
  outcome?: DisputeOutcome;
  id: string;
  orderNumber: string;
  type: 'return_7day' | 'delivery_undelivered';
  customerName: string;
  productTitle: string;
  claimAmount: number;
  reason: string;
  storeId: string;
  supplierName?: string;
  status: 'pending' | 'resolved';
  responsibleParty?: string;
  resolutionAction?: string;
  resolutionDate?: string;
  createdAt: string;
}

export interface CreateDisputePayload {
  orderNumber: string;
  type: string;
  customerName: string;
  productTitle: string;
  claimAmount: number;
  reason: string;
  storeId: string;
  supplierName?: string;
}

export interface CreateAdjustmentPayload {
  targetKind: 'supplier' | 'seller';
  targetId: string;
  direction: 'debit' | 'credit';
  amount: number; // Toman, positive integer
  reason: string;
}

export interface CreateAdjustmentResponse {
  success: boolean;
  docId: string; // e.g. ADJ-<uuid>
}

export interface FinanceAdjustmentDto {
  id: string;
  targetKind: 'supplier' | 'seller';
  targetId: string;
  direction: 'debit' | 'credit';
  amount: number;
  reason: string;
  operator: string;
  createdAt: string;
}

export interface FinanceAdjustmentsPage {
  success?: boolean;
  adjustments: FinanceAdjustmentDto[];
  hasMore: boolean;
  limit: number;
  offset?: number;
}

export interface ResolveDisputePayload {
  action: string;
  responsibleParty: string;
  claimAmount?: number;
}

export const financeApi = {
  // PERF-02 Step 9: the ledger endpoint now pages (envelope with
  // `entries`); callers that need more than the first page pass a cursor.
  getLedger: async (params?: { limit?: number; cursor?: string; dateFrom?: string; dateTo?: string }): Promise<LedgerPage> => {
    const query = new URLSearchParams();
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.cursor) query.set('cursor', params.cursor);
    if (params?.dateFrom) query.set('dateFrom', params.dateFrom);
    if (params?.dateTo) query.set('dateTo', params.dateTo);
    const suffix = query.toString() ? `?${query}` : '';
    const res = await apiRequest<LedgerPage | LedgerEntryDto[]>(`/finance/ledger${suffix}`, {
      method: 'GET',
      auth: true,
    });
    if (Array.isArray(res)) return { entries: res, hasMore: false, limit: params?.limit ?? 50 };
    if (Array.isArray(res?.entries)) return res;
    throw new Error('اسناد دفتر کل بارگذاری نشد.');
  },

  getAdjustments: async (params?: { limit?: number; offset?: number; targetKind?: 'supplier' | 'seller'; targetId?: string }): Promise<FinanceAdjustmentsPage> => {
    const query = new URLSearchParams();
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.offset) query.set('offset', String(params.offset));
    if (params?.targetKind) query.set('targetKind', params.targetKind);
    if (params?.targetId) query.set('targetId', params.targetId);
    const suffix = query.toString() ? `?${query}` : '';
    const page = await apiRequest<FinanceAdjustmentsPage>(`/finance/adjustments${suffix}`, {
      method: 'GET',
      auth: true,
    });
    if (!page || page.success !== true || !Array.isArray(page.adjustments)
      || page.adjustments.some(item => !item || typeof item.id !== 'string'
        || (item.targetKind !== 'seller' && item.targetKind !== 'supplier')
        || (item.direction !== 'debit' && item.direction !== 'credit')
        || !Number.isSafeInteger(item.amount) || item.amount <= 0
        || typeof item.targetId !== 'string' || typeof item.createdAt !== 'string')) {
      throw new Error('اسناد تعدیل بارگذاری نشد.');
    }
    return {
      adjustments: page.adjustments,
      hasMore: page.hasMore,
      limit: page.limit,
      ...(page.offset === undefined ? {} : { offset: page.offset }),
    };
  },

  getDisputes: async (): Promise<DisputeDto[]> => {
    return apiRequest<DisputeDto[]>('/disputes', {
      method: 'GET',
      auth: true,
    });
  },

  createDispute: async (payload: CreateDisputePayload): Promise<DisputeDto> => {
    return apiRequest<DisputeDto>('/disputes', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  resolveDispute: async (id: string, payload: ResolveDisputePayload): Promise<DisputeOutcome> => {
    const outcome = await apiRequest<DisputeOutcome>(`/disputes/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify(payload),
    });
    if (!outcome || outcome.disputeId !== id || !outcome.orderId || !outcome.sellerReleaseState || outcome.refundScope !== 'order' || !outcome.refund) throw new Error('نتیجه حکم نامشخص است؛ فهرست را دوباره بارگذاری کنید.');
    return outcome;
  },

  // Durable keyed adjustment; ambiguous responses retain the operation identity.
  createAdjustment: async (payload: CreateAdjustmentPayload): Promise<CreateAdjustmentResponse> =>
    financeOperation<CreateAdjustmentResponse>('/finance/adjustments', payload,
      `${payload.targetKind}:${payload.targetId}:adjustment`,
      value => value.success === true && typeof value.docId === 'string' && !!value.docId),

  getCashPosition: async (days = 30): Promise<CashPositionDto> => {
    return apiRequest<CashPositionDto>(`/finance/treasury/cash-position?days=${days}`, {
      method: 'GET',
      auth: true,
    });
  },

  getCommission: async (days = 30): Promise<CommissionDto> => {
    return apiRequest<CommissionDto>(`/finance/treasury/commission?days=${days}`, {
      method: 'GET',
      auth: true,
    });
  },

  getProfitLocks: async (): Promise<ProfitLocksDto> => {
    return apiRequest<ProfitLocksDto>('/finance/treasury/profit-locks', {
      method: 'GET',
      auth: true,
    });
  },

  getPendingPayments: async (cursor?: string): Promise<PendingPaymentsPage> => {
    const limit = 50;
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set('cursor', cursor);
    const page = await apiRequest<PendingPaymentsPage | PendingPaymentOrder[]>(`/admin/orders/pending-payment?${query}`, {
      method: 'GET',
      auth: true,
    });
    if (Array.isArray(page)) return { success: true, orders: page, hasMore: false, limit };
    if (page?.success === true && Array.isArray(page.orders)) return page;
    throw new Error('سفارش‌های پرداخت‌نشده بارگذاری نشد.');
  },

  getPendingSettlements: async (): Promise<PendingSettlementsPage> => {
    const res = await apiRequest<(PendingSettlementsPage & { success?: boolean }) | PendingSettlementDto[]>('/finance/settlements/pending', {
      method: 'GET',
      auth: true,
    });
    const page = Array.isArray(res) ? { settlements: res, hasMore: false } : res;
    if (!page || typeof page !== 'object' || ('success' in page && page.success === false) || !Array.isArray(page.settlements)
      || page.settlements.some(item => !item || !Number.isSafeInteger(item.amount) || item.amount < 0)) {
      throw new Error('اطلاعات تسویه‌های در صف بارگذاری نشد.');
    }
    return { settlements: page.settlements, hasMore: page.hasMore === true };
  },
};

export interface TreasuryTrendPoint {
  date: string;
  commission?: number;
  in?: number | null;
  out?: number | null;
  /**
   * false = this day could not be computed honestly. The UI renders it as
   * a gap ("\u2014"), never as 0 (FIN-008 D-18/D-15).
   */
  available?: boolean;
}

export interface CommissionDto {
  success: boolean;
  days: number;
  total: number;
  releasedTotal: number;
  unreleasedTotal: number;
  orderCount: number;
  trend: TreasuryTrendPoint[];
  note?: string;
}

// FIN-008 (D-16/D-18): treasury cash position. All money is integer Toman.
// Unknown cash is null, never 0 and never a guess: liquidCash/safeToSpend
// are `number | null`, with cashStatus + reconciliationRequired saying so.
// Read path: GET /finance/treasury/cash-position?days=N (financeApi.getCashPosition).
export interface CashPositionDto {
  success: boolean;
  days: number;
  /** Gross paid-order value — diagnostic ONLY, never cash (D-01). */
  allTimeIn: number;
  allTimeOut: number;
  overObligated: boolean;
  /** Unclamped shortfall, negative when over-obligated; UI shows its magnitude. */
  overObligatedAmount: number;
  /** Verified liquid cash (Toman). null = unknown, never 0. */
  liquidCash: number | null;
  /** null = unknown cash, never a guessed number. */
  safeToSpend: number | null;
  cashStatus: 'verified' | 'unknown' | 'partial';
  reconciliationRequired: boolean;
  /** Paid-order value with no capture/settlement evidence + legacy simulator value. */
  unresolvedProviderCash: number;
  /** Itemisation of unresolvedProviderCash (G-13); optional for older responses. */
  unverifiedPaidOrders?: number;
  legacySimulator?: number;
  /** Total liability = sum of positive available + holds (Toman). */
  liability: number;
  /** Negative balances, reported separately, NEVER netted into liabilities (D-10). */
  recoveryReceivableStores: number;
  recoveryReceivableSuppliers: number;
  /** Sum of customer_wallets.balance (Toman). */
  walletLiability: number;
  /** Pending/unknown/failed refund obligations (Toman) — gateway +
      wallet destinations (F-01/F-07). The split is
      refundLiabilityGateway / refundLiabilityWallet. */
  refundLiability: number;
  /** Gateway-destination slice of refundLiability (optional: older responses omit it). */
  refundLiabilityGateway?: number;
  /** Wallet-destination slice of refundLiability. */
  refundLiabilityWallet?: number;
  /** Review-destination obligations (legacy_reservation, FIN-003):
      computed by the server but NOT part of refundLiability and NOT
      rendered yet — treatment is decided before FIN-014 (F-04). */
  refundLiabilityReview?: number;
  /** Unreleased seller-profit hold (same value as heldInOrders). */
  unreleasedProfitHold?: number;
  /** Unconfirmed transfer holds: payouts pending/approved/processing + pending early withdrawals. */
  holds: number;
  holdsByStatus?: { pending?: number; approved?: number; processing?: number; earlyWithdrawal?: number };
  period: { in: number; out: number; trend: TreasuryTrendPoint[]; trendAvailable?: boolean };
  heldOrderCount: number;
  /** Unreleased SELLER PROFIT only — never the whole order (D-11). */
  heldInOrders: number;
  owedToStores: number;
  owedToSuppliers: number;
  pendingRefundCount: number;
  /** Informational only: subset of walletLiability, never additive (D-08). */
  pendingRefunds: number;
  pendingCount: number;
  pendingPayouts: number;
  platformEarned: number;
  note?: string;
  sellerInFlight: number;
  supplierInFlight: number;
}

export interface ProfitLocksDto {
  success: boolean;
  /** false = the locks cannot be computed honestly; UI shows an error, never zeros (D-15). */
  available?: boolean;
  totals: { locked: number; lockedCount: number; releasable: number; releasableCount: number };
  rule?: string;
}

export interface PendingSettlementDto {
  amount: number;
}

export interface PendingSettlementsPage {
  settlements: PendingSettlementDto[];
  hasMore: boolean;
}
