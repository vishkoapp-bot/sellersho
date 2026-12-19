import { ApiError, apiRequest } from './apiClient';
import type { PrintLabelPayload } from './unitsApi';

export interface WarehouseBinDto {
  positionX?: number;
  positionY?: number;
  positionZ?: number;
  binCode: string;
  hallName: string;
  aisle: string;
  shelf: string;
  capacityPercent: number;
  productId?: string;
  productTitle?: string;
  quantity: number;
  updatedAt: string;
  warehouseName?: string;
  capacityVolumeCm3?: number;
  occupiedVolumeCm3?: number;
  reservedVolumeCm3?: number;
  remainingVolumeCm3?: number;
  maxWeightGrams?: number;
  occupiedWeightGrams?: number;
  capacityStatus?: 'unverified' | 'verified' | 'disputed';
  unavailableReason?: string;
}

export interface InboundShipmentDto {
  id: string;
  supplierId: string;
  supplierName: string;
  warehouseName: string;
  itemsCount: number;
  cartonsCount: number;
  carrier?: string;
  truckPlate?: string;
  status: string;
  createdAt: string;
  receivedAt?: string;
  receivedQuantity?: number;
  items?: Array<{ line_id?: string; lineId?: string; productId?: string; product_id?: string; barcode?: string; quantity?: number }>;
  scannedItems?: Array<{ productId?: string; product_id?: string; barcode?: string; quantity?: number }>;
}

export interface QCQueueItemDto {
  reconciliationRequired?: boolean;
  /** Exact immutable allocation; required when one product has multiple SKU lines. */
  receiptLineId: string;
  variantId?: string;
  passedQuantity: number;
  failedQuantity: number;
  shortageQuantity: number;
  remainingQuantity: number;
  id: string;
  productId: string;
  productTitle: string;
  inboundId: string;
  supplierName: string;
  expectedQuantity: number;
  receivedQuantity: number;
  createdAt: string;
}

export interface WarehouseOverviewDto {
  warehouseName: string;
  capacityVolumeCm3: number;
  occupiedVolumeCm3: number;
  reservedVolumeCm3: number;
  capacityPercent: number;
  inboundPending: number;
  verifiedMovements: number;
}

export interface ShippingManifestDto {
  id: string;
  carrier: string;
  driverName: string;
  packagesCount: number;
  status: string;
  createdAt: string;
  dispatchedAt?: string;
}

export interface PutawayTaskDto {
  receiptLineId?: string;
  variantId?: string;
  variantName?: string;
  variantSpnc?: string;
  measurementRevision?: string;
  measurementSource?: string;
  reconciliationRequired?: boolean;
  id: string;
  productId: string;
  title: string;
  inboundId: string;
  binLocation: string;
  quantity: number;
  status: string;
  createdAt: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightGrams: number;
  measurementStatus: string;
}

export interface ReturnBinSourceDto {
  returnItemId: string; productId: string; variantId: string; productTitle: string; variantName: string; variantSpnc: string;
  warehouseId: string; qcStatus: string; quantity: number; availableQuantity: number; sourceProven: boolean;
  physical: { lengthMm: number; widthMm: number; heightMm: number; weightGrams: number; verified: boolean; revision: string };
  bins: { binCode: string; remainingVolumeCm3: number; remainingWeightGrams: number }[];
}

type WarehousePrintUnitsRequest = {
  idempotency_key: string;
  reprint?: boolean;
} & (
  | { unit_codes: string[]; receipt_line_id?: never }
  | { receipt_line_id: string; unit_codes?: never }
);

export interface UnitReceiptResult {
  line_id: string;
  quantity: number;
  unit_codes: string[];
  mismatched: [];
}

type ReceiptResponse = UnitReceiptResult | { items?: UnitReceiptResult[] };

export interface WarehouseReturnItemDto {
  order_item_id?: string;
  orderItemId?: string;
  qty?: number;
  quantity?: number;
  productTitle?: string;
  product_title?: string;
}

export interface WarehouseCustomerReturnDto {
  id?: string;
  orderId?: string;
  order_id?: string;
  orderNumber?: string;
  status?: string;
  reason?: string;
  trackingNumber?: string;
  returnCode?: string;
  destinationName?: string;
  destinationCity?: string;
  items?: WarehouseReturnItemDto[];
  orderItems?: WarehouseReturnItemDto[];
  order_items?: WarehouseReturnItemDto[];
}

export const wmsApi = {
  printUnits: (body: WarehousePrintUnitsRequest) =>
    apiRequest<{ units: PrintLabelPayload[] }>('/warehouse/units/print', {
      method: 'POST', auth: true, body: JSON.stringify(body),
    }),
  receiveShipment: (code: string, body: {
    items: { variant_id: string; received_qty: number; qc_status: 'pass' | 'fail'; unit_codes?: string[] }[];
  }) => apiRequest<ReceiptResponse>(`/warehouse/shipments/${encodeURIComponent(code)}/receive`, {
    method: 'POST', auth: true, body: JSON.stringify(body),
  }),
  receiveInboundLine: (lineId: string, body: { received_quantity: number; unit_codes?: string[] }) =>
    apiRequest<UnitReceiptResult>(`/warehouse/inbound-lines/${encodeURIComponent(lineId)}/receive`, {
      method: 'POST', auth: true, body: JSON.stringify(body),
    }),
  passReceiptLineQC: (lineId: string, body: { quantity: number; unit_codes?: string[] }) =>
    apiRequest<UnitReceiptResult>(`/warehouse/qc/${encodeURIComponent(lineId)}/pass`, {
      method: 'POST', auth: true, body: JSON.stringify(body),
    }),
  receiveReturn: (returnId: string, body: {
    items: { order_item_id: string; qty: number; unit_codes?: string[] }[];
  }) => apiRequest<ReceiptResponse>(`/warehouse/returns/${encodeURIComponent(returnId)}/receive`, {
    method: 'POST', auth: true, body: JSON.stringify(body),
  }),
  getReturnBinSources: (returnID: string) => apiRequest<ReturnBinSourceDto[]>(`/warehouse/customer-returns/${encodeURIComponent(returnID)}/putaway-sources`, { method: 'GET', auth: true }),
  placeReturnInBin: async (returnID: string, itemID: string, payload: { binCode: string; quantity: number; reason: string }, key: string) => {
    const result = await apiRequest<{ id: string; quantity: number }>(`/warehouse/customer-returns/${encodeURIComponent(returnID)}/items/${encodeURIComponent(itemID)}/putaway`, { method: 'POST', auth: true, headers: { 'Idempotency-Key': key }, body: JSON.stringify(payload) });
    if (!result?.id || result.quantity !== payload.quantity) throw new Error('پاسخ ثبت کامل نیست؛ همان درخواست را دوباره ارسال کنید.');
    return result;
  },
  getBins: async (): Promise<WarehouseBinDto[]> => {
    const data = await apiRequest<WarehouseBinDto[] | { bins?: WarehouseBinDto[]; data?: WarehouseBinDto[] }>('/warehouse/bins', {
      method: 'GET',
      auth: true,
    });
    return Array.isArray(data) ? data : (data?.bins ?? data?.data ?? []);
  },
  getOverview: (signal?: AbortSignal) => apiRequest<WarehouseOverviewDto>('/warehouse/overview', { method: 'GET', auth: true, signal }),

  getInbounds: async (): Promise<InboundShipmentDto[]> => {
    const response = await apiRequest<InboundShipmentDto[] | { inbounds?: InboundShipmentDto[] } | null>('/warehouse/inbounds', {
      method: 'GET',
      auth: true,
    });
    return Array.isArray(response) ? response : response?.inbounds ?? [];
  },

  startReceiving: (inboundId: string) => apiRequest<{ success: boolean; status: string }>(`/warehouse/inbounds/${encodeURIComponent(inboundId)}/start-receiving`, { method: 'POST', auth: true }),
  scanInboundItem: (inboundId: string, payload: { productId: string; barcode?: string; cumulativeQuantity: number }) => apiRequest<{ success: boolean; scannedCount: number }>(`/warehouse/inbounds/${encodeURIComponent(inboundId)}/scan-item`, { method: 'POST', auth: true, body: JSON.stringify(payload) }),
  completeReceiving: (inboundId: string) => apiRequest<{ success: boolean; status: string }>(`/warehouse/inbounds/${encodeURIComponent(inboundId)}/complete`, { method: 'POST', auth: true }),
  getQCQueue: (signal?: AbortSignal) => apiRequest<{ success: boolean; queue: QCQueueItemDto[] }>('/warehouse/qc/queue', { method: 'GET', auth: true, signal }),
  completeQC: async (productId: string, payload: { inboundId: string; receiptLineId: string; passedQuantity: number; failedQuantity: number; shortageQuantity: number; defectReason: string; unit_codes?: string[] }) => {
    const result = await apiRequest<{ success: boolean; status: string; unit_codes?: string[] }>(`/warehouse/qc/${encodeURIComponent(productId)}/complete`, { method: 'POST', auth: true, body: JSON.stringify(payload) });
    const codes = payload.unit_codes;
    const echoedCodes = result?.unit_codes;
    if (result?.success !== true || result.status !== 'completed' ||
      (echoedCodes !== undefined && (!Array.isArray(echoedCodes) || echoedCodes.some(code => typeof code !== 'string'))) ||
      (codes?.length && (echoedCodes?.length !== codes.length || codes.some(code => !echoedCodes.includes(code))))) {
      throw new ApiError(0, 'پاسخ ثبت QC کامل نیست؛ همان نتیجه را دوباره ارسال کنید.');
    }
    return result;
  },

  getManifests: async (): Promise<ShippingManifestDto[]> => {
    return apiRequest<ShippingManifestDto[]>('/warehouse/manifests', {
      method: 'GET',
      auth: true,
    });
  },

  dispatchManifest: async (
    manifestId: string
  ): Promise<{ success: boolean; manifestId: string; status: string }> => {
    return apiRequest<{ success: boolean; manifestId: string; status: string }>(
      `/warehouse/manifests/${encodeURIComponent(manifestId)}/dispatch`,
      {
        method: 'POST',
        auth: true,
      }
    );
  },

  updateBinCapacity: (binCode: string, payload: { capacityVolumeCm3: number; maxWeightGrams?: number; verify: boolean }) => apiRequest<{ success: boolean; binCode: string; capacityStatus: string }>(`/warehouse/bins/${encodeURIComponent(binCode)}/capacity`, { method: 'PUT', auth: true, body: JSON.stringify(payload) }),
  recordMeasurement: (productId: string, payload: { variantId?: string; lengthMm: number; widthMm: number; heightMm: number; weightGrams: number; reason: string }) => apiRequest(`/warehouse/products/${encodeURIComponent(productId)}/measurements`, { method: 'POST', auth: true, body: JSON.stringify(payload) }),
  assignPutaway: (productId: string, binLocation: string, quantity: number) => apiRequest<{ taskId: string }>('/warehouse/putaway/' + encodeURIComponent(productId) + '/assign', { method: 'POST', auth: true, body: JSON.stringify({ binLocation, quantity }) }),
  confirmPutaway: async (taskId: string, binLocation: string) => {
    const result = await apiRequest<{ success: boolean; taskId: string; status: string; binLocation: string }>(`/warehouse/putaway/${encodeURIComponent(taskId)}/confirm`, {
      method: 'POST', auth: true, body: JSON.stringify({ binLocation }),
    });
    if (result?.success !== true || result.taskId !== taskId || result.status !== 'completed' || result.binLocation !== binLocation) {
      throw new ApiError(0, 'پاسخ تکمیل جانمایی کامل نیست؛ همین جانمایی را دوباره تأیید کنید.');
    }
    return result;
  },
  getPutawayQueue: (signal?: AbortSignal) => apiRequest<{ success: boolean; queue: PutawayTaskDto[] }>('/warehouse/putaway/queue', { method: 'GET', auth: true, signal }),
  assignPutawayTask: async (taskId: string, binLocation: string) => {
    const result = await apiRequest<{ success: boolean; taskId: string; binLocation: string }>(`/warehouse/putaway/tasks/${encodeURIComponent(taskId)}/assign`, { method: 'POST', auth: true, body: JSON.stringify({ binLocation }) });
    if (result?.success !== true || result.taskId !== taskId || result.binLocation !== binLocation) {
      throw new ApiError(0, 'پاسخ رزرو قفسه کامل نیست؛ همین قفسه را دوباره رزرو کنید.');
    }
    return result;
  },
  // FIX 17: warehouse new tabs. /warehouses/returns serves
  // customer returns (handleWarehousesReturns);
  // /warehouse/return-backs is the legacy return-back queue; the
  // customer-facing returns flow uses /warehouses/returns below.
  getCustomerReturnsPage: async (cursor: string, signal: AbortSignal) => {
    const query = cursor ? `?${new URLSearchParams({ cursor })}` : '';
    const data = await apiRequest<WarehouseCustomerReturnDto[] | {
      returns?: WarehouseCustomerReturnDto[];
      data?: WarehouseCustomerReturnDto[];
      nextCursor?: string;
      hasMore?: boolean;
    }>(`/warehouses/returns${query}`, { auth: true, signal });
    if (Array.isArray(data)) return { items: data, nextCursor: '' };
    return { items: data?.returns ?? data?.data ?? [], nextCursor: data?.hasMore === false ? '' : (data?.nextCursor ?? '') };
  },
  getReturnBacks: async (): Promise<any[]> => {
    const data = await apiRequest<any>('/warehouse/return-backs', { method: 'GET', auth: true });
    return Array.isArray(data) ? data : (data?.returnBacks ?? data?.returns ?? data?.data ?? []);
  },
};
