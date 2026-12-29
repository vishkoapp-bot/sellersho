import { ApiError, apiRequest } from './apiClient';
import { postIdempotent } from './idempotentPost';
import type { OrderPaymentStatus } from '../types';
import type { CustomerOrderFilter } from '../utils/orderPresentation';

interface CustomerOrdersQuery {
  storeId?: string;
  stage?: CustomerOrderFilter;
  cursor?: string;
  orderId?: string;
  signal?: AbortSignal;
}

export interface CreateOrderItemPayload {
  productId: string;
  variantId?: string;
  quantity: number;
  addonIds?: string[];
}

export interface CustomerInfoPayload {
  fullName: string;
  phone: string;
  province: string;
  city: string;
  address: string;
  postalCode: string;
}

export interface CreateOrderPayload {
  storeId: string;
  customerInfo: CustomerInfoPayload;
  paymentMethod: string;
  items: CreateOrderItemPayload[];
  discountCode?: string;
  shippingQuoteId?: string;
  // Merge-phase backend (Team 1 gap): forwarded to the order handler,
  // which loads the saved address (addressId) and/or stores the order
  // address in the address book (saveAddress). A live direct order
  // uses the SAVED address even if form fields were edited.
  addressId?: string;
  saveAddress?: boolean;
  // One durable opaque UUID per logical checkout attempt,
  // stored by the backend (order_handlers.go IdempotencyKey) so a
  // replayed request returns the original order. Deliberately NOT
  // derived from the cart: a deterministic key would permanently block
  // a legitimate repeat order of the same cart.
  idempotencyKey?: string;
}

export interface ConfirmDeliveryResponse {
  success: boolean;
  message: string;
  orderNumber?: string;
  status?: 'delivered_confirmed';
}

export interface DisputeDeliveryPayload {
  type: 'delivery_undelivered';
  claimAmount: number; // Toman, order payableAmount
  reason: string;
  productTitle?: string;
}

export interface DisputeDeliveryResponse {
  id: string; // e.g. DISP-… — show it in the success toast
  orderId: string;
  orderNumber: string;
  type: string;
  claimAmount: number;
  reason: string;
  status: 'pending' | 'resolved';
  createdAt: string;
  [key: string]: any;
}

export interface BackendOrderItemDto {
  id: string;
  orderId: string;
  productId: string;
  variantId?: string;
  productTitle?: string;
  quantity: number;
  wholesaleCost: number;
  platformFee: number;
  sellerMargin: number;
  finalUnitPrice: number;
  discountAmount?: number;
}

export interface OrderRefundSummary {
 status: 'none'|'pending'|'succeeded'|'failed'|'unknown';
 currency: 'TOMAN';
 amountToman: number;
 pendingToman: number;
 succeededToman: number;
 failedToman: number;
 unknownToman: number;
 destination: 'none'|'original_payment'|'wallet'|'review'|'mixed';
 needsReview: boolean;
}
export interface OrderCancellationResponse {success:boolean;orderId:string;status:'cancelled';refund:OrderRefundSummary;}

export interface BackendOrderDto {
  checkoutReplayed?: boolean;
 refund?: OrderRefundSummary;
  id: string;
  customerUserId?: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  totalAmount: number;
  discountAmount: number;
  sellerDiscountAmount?: number;
  discountCode?: string;
  payableAmount: number;
  paymentMethod: 'cash' | 'installments';
  paymentStatus: OrderPaymentStatus;
  customerFullName: string;
  customerPhone: string;
  customerProvince: string;
  customerCity: string;
  customerAddress: string;
  customerPostalCode: string;
  status: 'pending' | 'processing' | 'shipped' | 'delivered_unconfirmed' | 'delivered_confirmed' | 'delivered' | 'delivery_disputed' | 'cancelled';
  trackingCode: string;
  shippingCost: number;
  shippingQuoteId?: string;
  returnWindowEndsAt?: string;
  dropshipperProfit: number;
  platformProfit: number;
  referralCommission?: number;
  referralCommissionReleased?: boolean;
  referrerSellerId?: string;
  profitReleased?: boolean;
  profitReleasedAt?: string;
  shippedAt?: string;
  confirmedAt?: string;
  disputedAt?: string;
  createdAt: string;
  updatedAt: string;
  items?: BackendOrderItemDto[];
}

export interface OrderShippingInfo {
  centralFares?: number[];
  shipments?: { carrier?: string; trackingNumber?: string; fare?: number; status: string }[];
  success: boolean;
  orderId: string;
  orderNumber: string;
  status: string;
  fulfillmentMethod: string;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingCode?: string | null;
  shippingLabel?: string | null;
  packedAt?: string | null;
  shippedAt?: string | null;
  boxSize?: string | null;
  weightGrams?: number | null;
  returnWindowEndsAt?: string | null;
  shipment?: {
    carrier?: string | null;
    trackingNumber?: string | null;
    shippedAt?: string | null;
    deliveredAt?: string | null;
    status?: string | null;
  };
}

// The return destination as derived by the backend from the order's
// shipment origins (owner rule, Oct 28 2026): the parcel goes back to
// the warehouse it shipped from. Carried by the return-quote payload.
export interface ReturnDestinationInfo {
  type: 'central' | 'supplier';
  warehouseId?: string;
  supplierWarehouseId?: string;
  name: string;
  city?: string;
  province?: string;
  address?: string;
}

export interface ReturnQuoteResponse {
  groups: { originId?: string; originLabel?: string; fare: number }[];
  totalFareToman: number;
  orderId?: string;
  orderNumber?: string;
  shippingQuoteUnavailable?: boolean;
  destination?: ReturnDestinationInfo;
}

export interface CustomerReturnDto {
  id: string;
  orderId: string;
  orderNumber?: string;
  customerId?: string;
  status: string;
  reason: string;
  warehouseId?: string;
  destinationSupplierWarehouseId?: string;
  destinationName?: string;
  destinationCity?: string;
  destinationAddress?: string;
  destinationPostalCode?: string;
  destinationType?: string;
  prepaid?: boolean;
  trackingNumber?: string;
  createdAt?: string;
  items?: { id: string; orderItemId: string; qty: number; qcStatus?: string }[];
}

export interface CheckoutRecovery { attemptId: string; state: 'open'|'completed'|'abandoned'; order?: BackendOrderDto; }
export type PublicOrderStatus = Pick<BackendOrderDto, 'trackingCode'> & {
  status: BackendOrderDto['status'] | 'payment_failed';
};
export const orderApi = {
  getCheckoutAttempt: (id: string): Promise<CheckoutRecovery> => apiRequest(`/checkout-attempts/${encodeURIComponent(id)}`, {auth:true}),
  abandonCheckoutAttempt: (id: string): Promise<CheckoutRecovery> => apiRequest(`/checkout-attempts/${encodeURIComponent(id)}`, {auth:true,method:'POST',body:JSON.stringify({action:'abandon'})}),
  createOrder: async (payload: CreateOrderPayload): Promise<BackendOrderDto> => {
    return apiRequest<BackendOrderDto>('/orders', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  getPublicOrderStatus: (trackingCode: string, storeSlug: string, signal?: AbortSignal) =>
    apiRequest<PublicOrderStatus>('/orders/track/', {
      method: 'POST', signal, body: JSON.stringify({ trackingCode, storeSlug }),
    }),

  trackOrder: (trackingCode: string, storeSlug: string, signal?: AbortSignal) =>
    apiRequest<BackendOrderDto>('/orders/track/', {
      method: 'POST', auth: true, signal, body: JSON.stringify({ trackingCode, storeSlug, mine: true }),
    }),

  confirmDelivery: async (idOrNumber: string): Promise<ConfirmDeliveryResponse> => {
    return apiRequest<ConfirmDeliveryResponse>(`/orders/confirm-delivery/${encodeURIComponent(idOrNumber)}`, {
      method: 'POST',
      auth: true,
    });
  },

  // P0-1: POST /orders/{id}/dispute. The body is mandatory — an empty
  // body 400s server-side — so always send type + claimAmount + reason.
  disputeDelivery: async (idOrNumber: string, payload: DisputeDeliveryPayload): Promise<DisputeDeliveryResponse> => {
    return apiRequest<DisputeDeliveryResponse>(`/orders/${encodeURIComponent(idOrNumber)}/dispute`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  // Team 08 live parity (D64): GET /orders/<id>/shipping (Team 03
  // backend). Display only; order creation is untouched.
  getOrderShipping: async (idOrNumber: string): Promise<OrderShippingInfo> => {
    return apiRequest<OrderShippingInfo>(`/orders/${encodeURIComponent(idOrNumber)}/shipping`, {
      method: 'GET',
      auth: true,
    });
  },

  // FIX 5 (Team 03 G4/G5): customer cancel / return / return-quote /
  // my-returns. The return body is the live client shape
  // (order_item_id + warehouse_id + prepaid), not just orderItemId.
  cancelOrder: async (idOrNumber: string): Promise<OrderCancellationResponse> => {
    return apiRequest<OrderCancellationResponse>(`/orders/${encodeURIComponent(idOrNumber)}/cancel`, {
      method: 'POST',
      auth: true,
    });
  },

  // FIX 14: return-quote means RETURN-SHIPPING COST on live
  // ({groups, totalFareToman}), not a refund estimate.
  requestReturnQuote: async (
    idOrNumber: string,
    items: { order_item_id: string; qty?: number }[],
  ): Promise<ReturnQuoteResponse> => {
    return apiRequest<ReturnQuoteResponse>(`/orders/${encodeURIComponent(idOrNumber)}/return-quote`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ items }),
    });
  },

  requestReturn: async (
    idOrNumber: string,
    body: { items: { order_item_id: string; qty: number }[]; reason: string; warehouse_id?: string; prepaid?: boolean },
  ): Promise<CustomerReturnDto> => {
    const payload = {
      items: [...body.items].sort((a, b) => a.order_item_id.localeCompare(b.order_item_id, 'en')),
      reason: body.reason.trim(),
      prepaid: body.prepaid ?? false,
      warehouse_id: body.warehouse_id,
    };
    return postIdempotent(`/orders/${encodeURIComponent(idOrNumber)}/return`, payload, 'customer-return', idOrNumber, data => {
      const created = data && typeof data === 'object' && 'return' in data ? data.return : data;
      if (!created || typeof created !== 'object' || !('id' in created) || typeof created.id !== 'string' || !created.id) {
        throw new ApiError(0, 'پاسخ سرور کامل دریافت نشد؛ نتیجه درخواست هنوز مشخص نیست.');
      }
      return created as CustomerReturnDto;
    });
  },

  getMyReturnsPage: async (storeId: string, cursor: string, signal?: AbortSignal): Promise<{ items: CustomerReturnDto[]; nextCursor: string }> => {
    const params = new URLSearchParams({ storeId });
    if (cursor) params.set('cursor', cursor);
    const page = await apiRequest<{ returns: CustomerReturnDto[]; nextCursor?: string }>(`/returns?${params}`, { auth: true, signal });
    return { items: page.returns, nextCursor: page.nextCursor ?? '' };
  },

  getMyReturnCount: async (storeId: string, signal?: AbortSignal): Promise<number> => {
    const params = new URLSearchParams({ storeId, summary: '1' });
    const result = await apiRequest<{ total: number }>(`/returns?${params}`, { auth: true, signal });
    return result.total;
  },

  updateReturn: async (
    id: string,
    update: { action: 'cancel' } | { action: 'ship'; trackingNumber: string; prepaid: boolean },
  ): Promise<CustomerReturnDto> => {
    const { action } = update;
    const data = await apiRequest<{ return: CustomerReturnDto }>(`/returns/${encodeURIComponent(id)}/${action}`, {
      method: 'POST',
      auth: true,
      ...(action === 'ship' ? { body: JSON.stringify({ tracking_number: update.trackingNumber, prepaid: update.prepaid }) } : {}),
    });
    return data.return;
  },

  getCustomerOrders: async (): Promise<BackendOrderDto[]> => (await orderApi.getCustomerOrdersPage()).items,

  getCustomerOrdersPage: async ({ storeId, stage, cursor, orderId, signal }: CustomerOrdersQuery = {}): Promise<{ items: BackendOrderDto[]; nextCursor: string }> => {
    const query = new URLSearchParams();
    if (storeId) query.set('storeId', storeId);
    if (stage && stage !== 'all') query.set('stage', stage);
    if (cursor) query.set('cursor', cursor);
    if (orderId) query.set('orderId', orderId);
    const data = await apiRequest<{ orders: BackendOrderDto[]; nextCursor?: string; hasMore?: boolean } | BackendOrderDto[]>(query.size ? `/orders?${query}` : '/orders', {
      method: 'GET',
      auth: true,
      signal,
    });
    if (Array.isArray(data)) return { items: data, nextCursor: '' };
    if (!Array.isArray(data?.orders) || (data.hasMore && (!data.nextCursor || data.nextCursor === cursor))) {
      throw new Error('دریافت سفارش‌ها انجام نشد.');
    }
    return { items: data.orders, nextCursor: data.hasMore ? data.nextCursor ?? '' : '' };
  },
};
