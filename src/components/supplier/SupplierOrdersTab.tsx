import { SupplierSectionHeading } from './SupplierSectionHeading';
import { SupplierDialog } from './SupplierDialog';
import { OrderSalesInvoiceButton } from '../common/OrderSalesInvoice';
import { ContextSupportButton } from '../support/ContextSupportButton';
import { SupplierEmptyState, SupplierResourceState } from './SupplierResourceState';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import {
  Package,
  Search,
  Truck,
  CheckCircle2,
  Clock,
  Send,
  X,
  XCircle,
  Info,
  Hash,
  User,
  Calendar,
  AlertCircle,
  ChevronDown,
  MapPin,
  Warehouse,
  Printer
} from 'lucide-react';
import { supplierApi, TapinBoxDto } from '../../services/supplierApi';
import { ApiError, tokenStore } from '../../services/apiClient';
import type { SupplierWarehouseOption, SupplierWarehouseOrderDto, SupplierOrderItemDto, SupplierOrderDto, SupplierShipmentProgress } from '../../services/supplierApi';
import { SupplierOrderItemIdentity, SupplierOrderLines } from './SupplierOrderItemIdentity';
import { readTapinCheck, type TapinCheck } from './supplierTapinConnection';
import { RouteLoading } from '../common/RouteLoading';

interface SupplierOrder {
  quotedParcels?: SupplierOrderDto['quotedParcels'];
  items?: SupplierOrderItemDto[];
  originWarehouses?: SupplierOrderDto['originWarehouses'];
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerPhone?: string;
  shippingAddress?: SupplierOrderDto['shippingAddress'];
  status: 'pending' | 'processing' | 'shipped' | 'in_transit' | 'delivered' | string;
  statusText: string;
  carrier?: string;
  trackingNumber?: string;
  tapin?: SupplierShipmentProgress['tapin'];
  shippedAt?: string;
  createdAt: string;
  dispatchDueAt?: string;
  dispatchEstimate?: boolean;
  itemCount: number;
}

interface SupplierOrderAddon {
  title: string;
  productTitle: string;
  feePerUnit: number;
  quantity: number;
  total: number;
}

export const TERMINAL_ORDER_STATUSES = ['cancelled', 'failed'] as const;
export const isTerminalOrderStatus = (status: string): boolean =>
  (TERMINAL_ORDER_STATUSES as readonly string[]).includes(status);

export const isReadyOrder = (status: string): boolean =>
  ['pending', 'stock_issue', 'processing', 'ready'].includes(status);

const ORDER_FILTERS = [
  { id: 'all', label: 'همه' },
  { id: 'ready', label: 'همهٔ سفارش‌های باز' },
  { id: 'incoming', label: 'سفارش‌های ورودی' },
  { id: 'packing', label: 'در حال بسته‌بندی' },
  { id: 'dispatch', label: 'آماده به ارسال' },
  { id: 'overdue', label: 'گذشته از موعد' },
  { id: 'shipped', label: 'ارسال شده' },
  { id: 'delivered', label: 'به دست مشتری رسیده' },
] as const;

type OrderFilter = (typeof ORDER_FILTERS)[number]['id'];
type ShipmentUpdate = Pick<SupplierOrder, 'status' | 'carrier' | 'trackingNumber' | 'tapin'>;
const isHandedOver = (status: string) => ['shipped', 'in_transit', 'delivered', 'delivered_confirmed'].includes(status);
const hasTrackingStage = (status: string) => status === 'ready' || isHandedOver(status);
const isTapinCheckReady = (check: TapinCheck | null): boolean => check?.kind === 'active' || check?.kind === 'verified';

function matchesOrderFilter(order: SupplierOrder, filter: OrderFilter) {
  switch (filter) {
    case 'all': return true;
    case 'ready': return isReadyOrder(order.status);
    case 'overdue': return isReadyOrder(order.status) && !!order.dispatchDueAt && Date.parse(order.dispatchDueAt) < Date.now();
    case 'incoming': return ['pending', 'stock_issue'].includes(order.status);
    case 'packing': return order.status === 'processing';
    case 'dispatch': return order.status === 'ready' && !!order.trackingNumber;
    case 'shipped': return ['shipped', 'in_transit'].includes(order.status);
    case 'delivered': return ['delivered', 'delivered_confirmed'].includes(order.status);
  }
}

function needsShipmentStatus(cause: unknown) {
  return cause instanceof ApiError && (cause.status === 0 || cause.status === 409 || cause.status >= 500);
}

async function readShipmentStatus(order: SupplierOrder): Promise<SupplierShipmentProgress | null> {
  try {
    const saved = await supplierApi.getShipmentProgress(order.id);
    return saved?.id === order.id && saved.orderId === order.orderId ? saved : null;
  } catch {
    return null;
  }
}

const shippingFieldClass = 'min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand';
const tapinReconciliationMessage = 'نتیجهٔ ثبت مرسوله در تاپین مشخص نیست. وضعیت مرسوله را در پنل تاپین بررسی کن و برای ادامه با پشتیبانی هماهنگ کن.';
const labelExtensions = new Map([['application/pdf', 'pdf'], ['text/html', 'html'], ['image/png', 'png'], ['image/jpeg', 'jpg']]);

export function directOrderChip(status: string) {
  if (status === 'delivered' || status === 'delivered_confirmed') {
    return { text: 'به دست مشتری رسیده', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', Icon: CheckCircle2 };
  }
  if (status === 'shipped' || status === 'in_transit') {
    return { text: 'ارسال شده', cls: 'bg-brand-soft text-brand-deep border-brand-border', Icon: Truck };
  }
  if (status === 'processing') {
    return { text: 'در حال بسته‌بندی', cls: 'bg-brand-soft text-brand-deep border-brand-border', Icon: Package };
  }
  if (status === 'ready') {
    return { text: 'آماده به ارسال', cls: 'bg-brand-soft text-brand-deep border-brand-border', Icon: Truck };
  }
  if (status === 'stock_issue') {
    return { text: 'مغایرت موجودی', cls: 'bg-rose-50 text-rose-700 border-rose-200', Icon: Info };
  }
  if (status === 'cancelled') {
    return { text: 'لغو شده', cls: 'bg-rose-50 text-rose-700 border-rose-200', Icon: XCircle };
  }
  if (status === 'failed') {
    return { text: 'ناموفق', cls: 'bg-rose-50 text-rose-700 border-rose-200', Icon: XCircle };
  }
  if (status === 'pending') {
    return { text: 'ورودی · بررسی موجودی', cls: 'bg-amber-50 text-amber-700 border-amber-200', Icon: Clock };
  }
  if (status === 'awaiting_payment') {
    return { text: 'پرداخت تکمیل نشده', cls: 'bg-slate-50 text-slate-700 border-slate-200', Icon: Clock };
  }
  return { text: 'وضعیت نامشخص', cls: 'bg-slate-50 text-slate-600 border-slate-200', Icon: Info };
}

// FIX 38: rebuilt to the live bundle SupplierDashboardView-MERGED.js (bn component).
// Divergences fixed vs the previous candidate tab: missing help box, wrong
// header/subtitle, indigo/blue badge and button colors (live uses brand
// colors), filter labels («آماده‌سازی»/«تحویل داده شده» → live's «منتظر
// ارسال»/«به دست مشتری رسیده») and button sizing, English tracking labels
// («Carrier:»/«Tracking:» → live's Persian labels), single wrong empty state
// (live has separate all-empty and filtered-empty states), missing
// access-hint error branch, missing per-order addons expand section, and
// wrong modal labels/validation/error strings (see below).
// NOTE: live's Tapin ship section inside the shipping modal is built
// below (gaps 1-3): when Tapin is connected the modal gains a
// «ثبت ارسال با تاپین» mode (service + box selects, tracking issued
// by Tapin, label printing where the provider contract is available).
// NOTE: live's badge/expand glyphs are minified away; Truck (badge),
// Package (expand icon) and ChevronDown (expand chevron) are lucide
// approximations. Live's createdAt formatter (Ka) is not reimplemented:
// the backend already returns a Persian-formatted date string, which the
// browser observed as 2026/10/28 on staging.
export const SupplierOrdersTab: React.FC<{ initialFilter?: 'all' | 'ready' | 'overdue' }> = ({ initialFilter = 'all' }) => {
  const {
    toPersianDigits
  } = useStore();
  const { success, error } = useToast();

  const [backendOrders, setBackendOrders] = useState<SupplierOrder[]>([]);
  const [ordersNextCursor, setOrdersNextCursor] = useState('');
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filterStatus, setFilterStatus] = useState<OrderFilter>(initialFilter);
  const orderRequest = useRef(0);
  const activeFilter = useRef(filterStatus);
  activeFilter.current = filterStatus;
  const pageUpdates = useRef(new Map<string, ShipmentUpdate>());
  const operationInFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Gap 14: view toggle — direct shipments to fulfil vs warehouse-routed
  // orders (read-only visibility), plus the accept-step in-flight marker.
  const [ordersView, setOrdersView] = useState<'direct' | 'warehouse'>('direct');
  const [warehouseOrders, setWarehouseOrders] = useState<SupplierWarehouseOrderDto[]>([]);
  const [warehousePage, setWarehousePage] = useState(1);
  const [warehouseTotal, setWarehouseTotal] = useState(0);
  const [warehouseLoading, setWarehouseLoading] = useState(false);
  const [warehouseError, setWarehouseError] = useState('');
  const [warehouseLoaded, setWarehouseLoaded] = useState(false);
  const [warehouseWork, setWarehouseWork] = useState('all');
  const warehouseRequest = useRef(0);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [acceptIssue, setAcceptIssue] = useState<{ orderId: string; message: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const search = searchQuery.trim();
  const [originWarehouseId, setOriginWarehouseId] = useState('');
  const [originWarehouses, setOriginWarehouses] = useState<SupplierWarehouseOption[]>([]);
  const [originWarehouseState, setOriginWarehouseState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [originWarehouseRetry, setOriginWarehouseRetry] = useState(0);
  const warehousePageSize = 20;

  useEffect(() => {
    let active = true;
    supplierApi.getMyWarehouses().then((warehouses) => {
      if (!active) return;
      setOriginWarehouses(warehouses);
      setOriginWarehouseState('ready');
    }).catch(() => {
      if (active) setOriginWarehouseState('error');
    });
    return () => { active = false; };
  }, [originWarehouseRetry]);

  // Addons expand state (live's Pe toggle per order card).
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [addonsByOrder, setAddonsByOrder] = useState<Record<string, { addons: SupplierOrderAddon[]; total: number }>>({});
  const [loadingAddonId, setLoadingAddonId] = useState<string | null>(null);

  // Shipping Modal State
  const [selectedOrder, setSelectedOrder] = useState<SupplierOrder | null>(null);
  const [carrier, setCarrier] = useState('پست پیشتاز');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [submittingShipping, setSubmittingShipping] = useState(false);
  const [shippingIssue, setShippingIssue] = useState<{ message: string; blocked?: boolean; tracking?: string } | null>(null);

  // Tapin ship mode (gaps 1-3).
  const [shipMode, setShipMode] = useState<'manual' | 'tapin'>('manual');
  const [tapinSettings, setTapinSettings] = useState<'loading' | 'saved' | 'missing' | 'error'>('loading');
  const [tapinCheck, setTapinCheck] = useState<TapinCheck | null>(null);
  const [checkingTapin, setCheckingTapin] = useState(false);
  const tapinCheckRequest = useRef<AbortController | null>(null);
  const [tapinBoxes, setTapinBoxes] = useState<TapinBoxDto[]>([]);
  const [tapinDefaultBoxId, setTapinDefaultBoxId] = useState('4');
  const [postTapinBoxes, setPostTapinBoxes] = useState<TapinBoxDto[]>([]);
  const [postTapinDefaultBoxId, setPostTapinDefaultBoxId] = useState('');
  const [postTapinBoxesLoading, setPostTapinBoxesLoading] = useState(false);
  const [postTapinBoxesError, setPostTapinBoxesError] = useState('');
  const [tapinService, setTapinService] = useState<'post' | 'tipax'>('tipax');
  const [tapinBoxId, setTapinBoxId] = useState('');
  const [tapinTracking, setTapinTracking] = useState('');
  const [labelShipmentId, setLabelShipmentId] = useState<string | null>(null);
  const [labelIssue, setLabelIssue] = useState<{ shipmentId: string; message: string } | null>(null);
  const downloadingLabel = useRef(false);

  // Settings indicate that credentials were saved. A supplier explicitly
  // checks current Tipax access before choosing Tapin for this shipment.
  useEffect(() => {
    if (!selectedOrder) return;
    let current = true;
    supplierApi.getTapinSettings()
      .then((res) => { if (current) setTapinSettings(res?.tapinConnected ? 'saved' : 'missing'); })
      .catch(() => { if (current) setTapinSettings('error'); });
    supplierApi.getTapinBoxes()
      .then((res) => {
        if (!current) return;
        setTapinBoxes(res.boxes || []);
        setTapinDefaultBoxId(res.defaultBoxId || '4');
      })
      .catch(() => { if (current) setTapinBoxes([]); });
    return () => {
      current = false;
      tapinCheckRequest.current?.abort();
      tapinCheckRequest.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrder?.orderId]);

  // Post box IDs/dimensions belong to Tapin's provider catalogue and must not
  // reuse the local Tipax catalogue. Load them only when the supplier chooses
  // Post so opening an ordinary Tipax shipment stays fast and read-only.
  useEffect(() => {
    if (!selectedOrder || tapinSettings !== 'saved' || tapinService !== 'post') return;
    let current = true;
    setPostTapinBoxesLoading(true);
    setPostTapinBoxesError('');
    supplierApi.getTapinPostBoxes()
      .then((res) => {
        if (!current) return;
        const boxes = res.boxes || [];
        const defaultBoxId = res.defaultBoxId || '';
        setPostTapinBoxes(boxes);
        setPostTapinDefaultBoxId(defaultBoxId);
        // Post box ids are provider-owned. Select the provider's default
        // once the catalogue arrives so an untouched form never submits an
        // empty id (or a stale Tipax id) to the Post contract.
        setTapinBoxId((selected) => boxes.some((box) => box.id === selected) ? selected : defaultBoxId);
      })
      .catch((cause) => {
        if (!current) return;
        setPostTapinBoxes([]);
        setPostTapinBoxesError(cause instanceof Error ? cause.message : 'دریافت جعبه‌های پست تاپین انجام نشد.');
      })
      .finally(() => { if (current) setPostTapinBoxesLoading(false); });
    return () => { current = false; };
  }, [selectedOrder?.orderId, tapinService, tapinSettings]);

  const openShipping = (ord: SupplierOrder) => {
    const quoted = ord.quotedParcels?.[0];
    setShipMode(quoted ? 'tapin' : 'manual');
    setTrackingNumber(ord.trackingNumber || '');
    setShippingIssue(ord.tapin === 'unresolved' ? { blocked: true, message: tapinReconciliationMessage } : null);
    setTapinSettings('loading');
    setTapinCheck(null);
    setCheckingTapin(false);
    setTapinService(quoted?.service ?? 'tipax');
    setTapinBoxes([]);
    setPostTapinBoxes([]);
    setPostTapinDefaultBoxId('');
    setPostTapinBoxesError('');
    setPostTapinBoxesLoading(false);
    setTapinBoxId(quoted?.boxId ?? '');
    setTapinTracking('');
    setSelectedOrder(ord);
  };

  const checkTapin = async () => {
    if (tapinCheckRequest.current || tapinSettings !== 'saved') return;
    const request = new AbortController();
    tapinCheckRequest.current = request;
    setCheckingTapin(true);
    setTapinCheck(null);
    try {
      const result = await supplierApi.testTapinConnection(request.signal, tapinService);
      if (!request.signal.aborted) setTapinCheck(readTapinCheck(result, tapinService));
    } catch (cause) {
      if (!request.signal.aborted) setTapinCheck({ kind: 'error', message: cause instanceof Error ? cause.message : 'بررسی اتصال تاپین انجام نشد.' });
    } finally {
      if (tapinCheckRequest.current === request) {
        tapinCheckRequest.current = null;
        setCheckingTapin(false);
      }
    }
  };

  const visibleTapinBoxes = tapinService === 'post' ? postTapinBoxes : tapinBoxes;
  const visibleTapinDefaultBoxId = tapinService === 'post' ? postTapinDefaultBoxId : tapinDefaultBoxId;
  const postBoxCatalogueReady = tapinService !== 'post' || (!postTapinBoxesLoading && postTapinBoxes.length > 0 && !postTapinBoxesError);

  const downloadTapinLabel = async (shipmentId: string, tracking: string) => {
    if (downloadingLabel.current) return;
    downloadingLabel.current = true;
    const generation = tokenStore.getGeneration();
    const isCurrent = () => mounted.current && tokenStore.getGeneration() === generation;
    setLabelShipmentId(shipmentId);
    setLabelIssue(null);
    try {
      const blob = await supplierApi.getTapinLabel(shipmentId);
      if (!isCurrent()) return;
      const extension = labelExtensions.get(blob.type.split(';', 1)[0]);
      if (!extension || !blob.size) {
        setLabelIssue({ shipmentId, message: 'تاپین فایل برچسب معتبر برنگرداند. دوباره تلاش کن.' });
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const code = tracking.replace(/[^\w-]/g, '-').slice(0, 64);
      link.download = `tapin-label-${code}.${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (cause) {
      if (isCurrent()) {
        setLabelIssue({ shipmentId, message: cause instanceof ApiError ? cause.message : 'دریافت برچسب از تاپین انجام نشد.' });
      }
    } finally {
      downloadingLabel.current = false;
      setLabelShipmentId(null);
    }
  };

  // Fetch from backend API — PERF-02 Step 9: cursor pages (50 rows);
  // a cursor appends, a fresh load replaces.
  const fetchSupplierOrders = useCallback(async (cursor?: string) => {
    const request = ++orderRequest.current;
    const updates = new Map<string, ShipmentUpdate>();
    pageUpdates.current = updates;
    setLoading(true);
    setLoadError('');
    try {
      const res = await supplierApi.getOrders({ limit: 50, cursor, work: filterStatus === 'all' ? undefined : filterStatus, search, warehouseId: originWarehouseId });
      if (request !== orderRequest.current) return;
      const page = (res.orders || []).flatMap(order => {
        const update = updates.get(order.id);
        if (!update) return [order];
        const updated = { ...order, ...update };
        return matchesOrderFilter(updated, filterStatus) ? [updated] : [];
      });
      setBackendOrders(prev => cursor ? [...prev, ...page] : page);
      setOrdersNextCursor(res.nextCursor || '');
      setOrdersHasMore(!!res.hasMore);
    } catch (err: any) {
      if (request === orderRequest.current) setLoadError(err?.message || 'دریافت سفارش‌ها انجام نشد.');
    } finally {
      if (request === orderRequest.current) setLoading(false);
    }
  }, [filterStatus, search, originWarehouseId]);

  useEffect(() => {
    setOrdersHasMore(false);
    setOrdersNextCursor('');
    setBackendOrders([]);
    setLoadError('');
    setLoading(true);
    const timer = window.setTimeout(() => void fetchSupplierOrders(), search ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      orderRequest.current += 1;
    };
  }, [fetchSupplierOrders, search]);

  const updateShipment = (id: string, update: ShipmentUpdate) => {
    // Keep an older list response from overwriting an acknowledged change.
    const merged = { ...pageUpdates.current.get(id), ...update };
    pageUpdates.current.set(id, merged);
    const filter = activeFilter.current;
    setBackendOrders(prev => prev.flatMap(order => {
      if (order.id !== id) return [order];
      const updated = { ...order, ...merged };
      return matchesOrderFilter(updated, filter) ? [updated] : [];
    }));
  };

  const startShipmentOperation = () => {
    if (operationInFlight.current) return null;
    operationInFlight.current = true;
    const generation = tokenStore.getGeneration();
    return () => mounted.current && tokenStore.getGeneration() === generation;
  };

  const fetchWarehouseOrders = async (page = warehousePage, work = warehouseWork) => {
    const request = ++warehouseRequest.current;
    setWarehouseLoading(true);
    setWarehouseError('');
    try {
      const res = await supplierApi.getWarehouseOrders(page, warehousePageSize, work);
      if (request !== warehouseRequest.current) return;
      setWarehouseOrders(res.orders || []);
      setWarehousePage(res.page);
      setWarehouseTotal(res.total);
      setWarehouseLoaded(true);
    } catch (err: any) {
      if (request === warehouseRequest.current) setWarehouseError(err?.message || 'دریافت سفارش‌های انبار مرکزی انجام نشد.');
    } finally {
      if (request === warehouseRequest.current) setWarehouseLoading(false);
    }
  };

  useEffect(() => {
    if (ordersView === 'warehouse' && !warehouseLoaded) {
      void fetchWarehouseOrders();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordersView]);

  const [confirmOrderAction, setConfirmOrderAction] = useState<{ order: SupplierOrder; action: 'shortage' | 'handover' } | null>(null);
  const handleAcceptOrder = async (ord: SupplierOrder, action: 'accept' | 'shortage' | 'handover' = 'accept') => {
    const isCurrent = startShipmentOperation();
    if (!isCurrent) return;
    setAcceptingId(ord.id);
    setAcceptIssue(null);
    try {
      const request = action === 'accept' ? supplierApi.acceptOrder : action === 'shortage' ? supplierApi.reportOrderShortage : supplierApi.confirmOrderHandover;
      const expectedStatus = action === 'accept' ? 'processing' : action === 'shortage' ? 'stock_issue' : 'shipped';
      let update: ShipmentUpdate;
      try {
        const result = await request(ord.id);
        if (!result?.success || result.status !== expectedStatus) throw new ApiError(0, 'تغییر وضعیت سفارش تأیید نشد.');
        update = { status: result.status };
      } catch (cause) {
        if (!isCurrent()) return;
        const saved = needsShipmentStatus(cause) ? await readShipmentStatus(ord) : null;
        if (!saved) throw cause;
        const confirmed = action === 'handover' ? isHandedOver(saved.status) && !!saved.trackingNumber
          : saved.status === expectedStatus || (action === 'accept' && hasTrackingStage(saved.status));
        if (!confirmed) throw cause;
        update = { status: saved.status, carrier: saved.carrier, trackingNumber: saved.trackingNumber, tapin: saved.tapin };
      }
      if (!isCurrent()) return;
      updateShipment(ord.id, update);
      setConfirmOrderAction(null);
      success(action === 'accept' ? 'موجودی تأیید شد و سفارش وارد بسته‌بندی شد.' : action === 'shortage' ? 'مغایرت موجودی برای رسیدگی ثبت شد.' : 'تحویل مرسوله به شرکت حمل ثبت شد.');
    } catch (cause) {
      if (isCurrent()) setAcceptIssue({ orderId: ord.id, message: cause instanceof Error ? cause.message : 'تغییر وضعیت سفارش انجام نشد.' });
    } finally {
      operationInFlight.current = false;
      setAcceptingId(null);
    }
  };

  const warehouseStatusChip = (status: string): { text: string; cls: string } => {
    if (status === 'delivered' || status === 'delivered_confirmed') return { text: 'به دست مشتری رسیده', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    if (status === 'shipped') return { text: 'ارسال شده از انبار', cls: 'bg-brand-soft text-brand-deep border-brand-border' };
    if (status === 'cancelled') return { text: 'لغو شده', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    if (status === 'stock_issue') return { text: 'مغایرت موجودی در انبار', cls: 'bg-rose-50 text-rose-800 border-rose-200' };
    if (status === 'processing' || status === 'picking') return { text: 'تأیید موجودی · مرحلهٔ جمع‌آوری', cls: 'bg-brand-soft text-brand-deep border-brand-border' };
    if (status === 'picked' || status === 'packed') return { text: 'در حال بسته‌بندی', cls: 'bg-brand-soft text-brand-deep border-brand-border' };
    return directOrderChip(status);
  };

  const toggleAddons = async (ord: SupplierOrder) => {
    if (expandedOrderId === ord.id) {
      setExpandedOrderId(null);
      return;
    }
    setExpandedOrderId(ord.id);
    if (!addonsByOrder[ord.id]) {
      setLoadingAddonId(ord.id);
      try {
        const res = await supplierApi.getOrderAddons(ord.orderId);
        setAddonsByOrder((prev) => ({ ...prev, [ord.id]: res }));
      } catch {
        setAddonsByOrder((prev) => ({ ...prev, [ord.id]: { addons: [], total: 0 } }));
      } finally {
        setLoadingAddonId(null);
      }
    }
  };

  const finishShipping = (order: SupplierOrder, { status, carrier, trackingNumber, tapin }: ShipmentUpdate & { trackingNumber: string }) => {
    updateShipment(order.id, { status, carrier, trackingNumber, tapin });
    setShippingIssue(null);
    if (tapin === 'registered') {
      setTapinService(carrier === 'tapin-post' ? 'post' : 'tipax');
      setShipMode('tapin');
      setTapinTracking(trackingNumber);
      success(`مرسولهٔ سفارش ${order.orderNumber} در تاپین ثبت شد.`);
    } else {
      setSelectedOrder(null);
      setTrackingNumber('');
      success(`کد رهگیری سفارش ${order.orderNumber} ثبت شد.`);
    }
  };

  const checkShippingStatus = async (order: SupplierOrder) => {
    const isCurrent = startShipmentOperation();
    if (!isCurrent) return;
    setSubmittingShipping(true);
    try {
      const saved = await supplierApi.reconcileTapinShipment(order.id);
      if (!isCurrent()) return;
      if (saved?.id !== order.id || saved.orderId !== order.orderId) {
        throw new Error('پاسخ استعلام با این مرسوله مطابقت ندارد.');
      }
      if (saved.tapin === 'registered' && hasTrackingStage(saved.status) && saved.trackingNumber) {
        setTapinService(saved.carrier === 'tapin-post' ? 'post' : 'tipax');
        finishShipping(order, saved);
      } else if (['cancelled', 'failed', 'awaiting_payment'].includes(saved.status)) {
        updateShipment(order.id, saved);
        setSelectedOrder(null);
        error('وضعیت سفارش تغییر کرده و ثبت مرسوله امکان‌پذیر نیست.');
      } else {
        setShippingIssue(issue => issue && { ...issue, message: 'تاپین هنوز آماده‌بودن این مرسوله برای ارسال را تأیید نکرده است. دوباره استعلام بگیر یا با پشتیبانی پیگیری کن.' });
      }
    } catch (cause) {
      if (isCurrent()) {
        const message = cause instanceof ApiError && cause.status >= 400 && cause.status < 500
          ? cause.message : 'دریافت وضعیت مرسوله انجام نشد. دوباره وضعیت را بررسی کن.';
        setShippingIssue(issue => issue && { ...issue, message });
      }
    } finally {
      operationInFlight.current = false;
      setSubmittingShipping(false);
    }
  };

  const handleConfirmShipping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder || tapinTracking || shippingIssue?.blocked) return;
    const order = selectedOrder;
    const viaTapin = shipMode === 'tapin';
    const enteredTracking = trackingNumber.trim();
    if (viaTapin && !isTapinCheckReady(tapinCheck)) return;
    if (!viaTapin && !enteredTracking) {
      setShippingIssue({ message: 'کد رهگیری را وارد کن.' });
      return;
    }
    const isCurrent = startShipmentOperation();
    if (!isCurrent) return;
    setShippingIssue(null);
    setSubmittingShipping(true);
    const expectedCarrier = viaTapin ? `tapin-${tapinService}` : carrier;
    try {
      const result = await supplierApi.submitShipping(order.orderId, viaTapin ? {
        viaTapin: true, tapinService, tapinBoxId: tapinBoxId || undefined,
      } : { carrier, trackingNumber: enteredTracking });
      if (!isCurrent()) return;
      const tracking = result?.trackingNumber;
      if (!result?.success || !result.status || !hasTrackingStage(result.status) || result.carrier !== expectedCarrier
        || !tracking || (viaTapin ? result.tapin?.trackingNumber !== tracking : tracking !== enteredTracking)) {
        throw new ApiError(0, 'ثبت کد رهگیری در پاسخ سرور تأیید نشد.');
      }
      finishShipping(order, { status: result.status, carrier: expectedCarrier, trackingNumber: tracking, tapin: viaTapin ? 'registered' : 'none' });
    } catch (cause) {
      if (!isCurrent()) return;
      const apiError = cause instanceof ApiError ? cause : null;
      const details = apiError?.body;
      const tracking = typeof details?.tapin?.trackingNumber === 'string' ? details.tapin.trackingNumber : undefined;
      const uncertain = !!tracking || details?.outcome === 'unknown' || details?.retryable === false || (viaTapin &&
        (apiError?.status === 0 || (!!apiError && apiError.status >= 500 && !details?.tapinError && details?.retryable !== true)));
      const saved = uncertain || (!viaTapin && needsShipmentStatus(cause)) ? await readShipmentStatus(order) : null;
      if (!isCurrent()) return;
      if (saved && hasTrackingStage(saved.status) && saved.trackingNumber && (
        (saved.tapin === 'registered' && (uncertain || (viaTapin && saved.carrier === expectedCarrier))) ||
        (!viaTapin && saved.carrier === expectedCarrier && saved.trackingNumber === enteredTracking)
      )) {
        finishShipping(order, saved);
      } else if (uncertain || saved?.tapin === 'unresolved') {
        updateShipment(order.id, saved?.tapin === 'unresolved' ? saved : { status: order.status, tapin: 'unresolved' });
        setShippingIssue({ blocked: true, message: tracking && apiError ? apiError.message : tapinReconciliationMessage, tracking });
      } else if (viaTapin && [332, 337, 338, 30129].includes(details?.providerCode)) {
        setTapinCheck(readTapinCheck({ ok: false, providerCode: details.providerCode, message: apiError?.message || 'ثبت مرسوله در تاپین انجام نشد.' }, tapinService));
        setShipMode('manual');
      } else {
        setShippingIssue({ message: cause instanceof Error ? cause.message : 'ثبت کد رهگیری انجام نشد.' });
      }
    } finally {
      operationInFlight.current = false;
      setSubmittingShipping(false);
    }
  };

  return (
    <div className="space-y-4 pb-6 sm:space-y-5">
      <SupplierSectionHeading title="سفارش‌های من" description="سفارش‌های ارسال مستقیم و انبار مرکزی را پیگیری کن." icon={<Truck />} />
      <div role="group" aria-label="مسیر ارسال سفارش" className="panel-surface grid grid-cols-2 gap-1 p-1">
        {([
          { id: 'direct', label: 'ارسال توسط من', Icon: Truck },
          { id: 'warehouse', label: 'ارسال از انبار مرکزی', Icon: Warehouse },
        ] as const).map(({ id, label, Icon }) => (
          <button key={id} type="button" aria-pressed={ordersView === id} onClick={() => setOrdersView(id)}
            className={`flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-[13px] font-bold transition-colors ${ordersView === id ? 'bg-brand-deep text-white' : 'text-brand-deep hover:bg-brand-soft'}`}>
            <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {ordersView === 'warehouse' ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-2 px-1">
            <div>
              <h3 className="text-base font-bold text-[var(--ui-ink)]">سفارش‌های انبار مرکزی</h3>
              <p className="mt-1 text-sm leading-6 text-slate-600">انبار مرکزی این سفارش‌ها را می‌فرستد. مبلغ‌ها بر اساس قیمت پایهٔ کالاهای توست.</p>
            </div>
            {warehouseLoaded && !warehouseLoading && !warehouseError && <div className="rounded-lg bg-brand-soft px-2.5 py-1 text-xs font-bold text-brand-deep">
              <span>{toPersianDigits(warehouseTotal)} سفارش</span>
            </div>}
          </div>

          <label className="block rounded-xl border border-slate-200 bg-white p-3 text-sm font-bold">
            وضعیت سفارش‌های انبار مرکزی
            <select className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-2" value={warehouseWork} onChange={event => {
              const work = event.target.value;
              setWarehouseWork(work);
              void fetchWarehouseOrders(1, work);
            }}>
              {ORDER_FILTERS.filter(filter => ['all', 'incoming', 'packing', 'dispatch', 'shipped'].includes(filter.id)).map(filter => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
            </select>
          </label>
          <SupplierResourceState loading={warehouseLoading} error={warehouseError} retry={() => fetchWarehouseOrders()} />
          {warehouseLoaded && !warehouseLoading && !warehouseError && warehouseTotal === 0 ? (
            <SupplierEmptyState icon={<Warehouse />} title={warehouseWork === 'all' ? 'هنوز سفارشی از انبار مرکزی ثبت نشده است.' : 'سفارشی در این وضعیت وجود ندارد.'} description="سفارش‌های پرداخت‌شدهٔ کالاهای موجود در انبار مرکزی اینجا نمایش داده می‌شوند." />
          ) : (
            <div className="space-y-2.5">
              {warehouseOrders.map((ord) => {
                const chip = warehouseStatusChip(ord.status);
                return (
                  <article key={ord.orderId} className="panel-surface space-y-3 p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-border pb-3">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-extrabold text-brand-deep">سفارش <bdi dir="ltr" className="font-mono">{ord.orderNumber}</bdi></h4>
                        <span className="flex items-center gap-1 text-xs text-slate-600">
                          <Calendar aria-hidden="true" className="size-3.5" strokeWidth={1.5} />
                          <span>{ord.createdAt}</span>
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[10px] font-bold px-2 py-1 rounded-full border ${chip.cls}`}>{chip.text}</span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {ord.items.map((item, index) => (
                        <div key={item.orderItemId || `${item.productId}:${item.variantId || ''}:${index}`} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg">
                          <SupplierOrderItemIdentity item={item} showQuantity={false} />
                          <span className="font-bold text-slate-700 shrink-0 mr-2">{toPersianDigits(item.wholesaleCost.toLocaleString())} × {toPersianDigits(item.quantity)} = {toPersianDigits(item.lineTotal.toLocaleString())} تومان</span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-800 px-1">
                        <span>جمع کالاهای تو در این سفارش</span>
                        <span>{toPersianDigits(ord.itemsTotal.toLocaleString())} تومان</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" strokeWidth={1.5} />
                      <span>مقصد: {ord.province}، {ord.city}</span>
                    </div>
                    {ord.trackingNumber && <p className="text-sm text-brand-deep">کد رهگیری <bdi dir="ltr" className="font-bold">{ord.trackingNumber}</bdi></p>}
                    <ContextSupportButton role="supplier" kind="order" referenceId={ord.orderId} />
                  </article>
                );
              })}
            </div>
          )}
          {warehouseLoaded && (warehousePage > 1 || warehouseTotal > warehousePageSize) && (
            <nav aria-label="صفحه‌های سفارش انبار مرکزی" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2 text-sm">
              <button type="button" disabled={warehouseLoading || warehousePage <= 1} onClick={() => void fetchWarehouseOrders(warehousePage - 1)} className="min-h-11 rounded-lg px-3 font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">صفحه قبل</button>
              <span role="status" className="text-slate-600">صفحه {toPersianDigits(warehousePage)}</span>
              <button type="button" disabled={warehouseLoading || warehousePage * warehousePageSize >= warehouseTotal} onClick={() => void fetchWarehouseOrders(warehousePage + 1)} className="min-h-11 rounded-lg px-3 font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">صفحه بعد</button>
            </nav>
          )}
        </>
      ) : (
        <>
      <div className="panel-surface space-y-3 p-3 sm:p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="supplier-orders-origin" className="block text-sm font-bold text-slate-800">انبار مبدأ سفارش</label>
            <select id="supplier-orders-origin" value={originWarehouseId} onChange={(event) => setOriginWarehouseId(event.target.value)}
              className="min-h-11 w-full rounded-lg border border-brand-border bg-brand-bg px-3 text-base focus:bg-white sm:text-sm">
              <option value="">همهٔ انبارها</option>
              {originWarehouses.map(warehouse => (
                <option key={warehouse.id} value={warehouse.id}>{warehouse.name}{warehouse.isActive ? '' : ' (غیرفعال)'}</option>
              ))}
              <option value="unassigned">مبدأ ثبت‌نشده</option>
            </select>
            {originWarehouseState === 'loading' && <p role="status" className="text-xs text-slate-600">در حال دریافت فهرست انبارها…</p>}
            {originWarehouseState === 'error' && <button type="button" className="min-h-11 text-sm font-bold text-brand-deep underline" onClick={() => {
              setOriginWarehouseState('loading');
              setOriginWarehouseRetry(attempt => attempt + 1);
            }}>دریافت دوبارهٔ فهرست انبارها</button>}
          </div>
          <div className="space-y-1">
            <label htmlFor="supplier-orders-search" className="block text-sm font-bold text-slate-800">جستجوی سفارش‌ها</label>
            <div className="relative">
              <Search aria-hidden="true" className="w-4 h-4 text-slate-500 absolute start-3 top-3.5" strokeWidth={1.5} />
              <input
                id="supplier-orders-search"
                type="search"
                aria-label="جستجوی سفارش‌ها"
                maxLength={100}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="شماره سفارش، کد رهگیری یا نام خریدار"
                className="min-h-11 w-full rounded-lg border border-brand-border bg-brand-bg ps-9 pe-3 text-base focus:bg-white sm:text-sm"
              />
            </div>
          </div>
        </div>

        <div role="group" aria-label="وضعیت سفارش" className="flex items-center gap-1.5 flex-wrap text-xs font-bold">
          {ORDER_FILTERS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={filterStatus === id} onClick={() => setFilterStatus(id)}
              className={`min-h-11 rounded-xl px-3 transition-colors focus-visible:ring-2 focus-visible:ring-brand ${filterStatus === id ? 'bg-brand-deep text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
              {label}
            </button>
          ))}
        </div>
        {filterStatus === 'overdue' && <p className="text-sm leading-6 text-slate-600">موعد ارسال بعضی سفارش‌های قدیمی بر اساس زمان آماده‌سازی کالا برآورد شده است.</p>}
      </div>

      {loading && <div className="panel-surface px-4 py-1"><RouteLoading label="در حال دریافت سفارش‌ها…" compact /></div>}
      {!loading && !loadError && backendOrders.length > 0 && <p role="status" className="px-1 text-sm text-slate-600">{toPersianDigits(backendOrders.length)} سفارش نمایش داده شده است.</p>}
      {loadError && (
        <div role="alert" className="space-y-2 rounded-2xl bg-rose-50 p-4 text-xs text-rose-800">
          <p>{loadError}</p>
          {(loadError.includes('دسترسی') || loadError.includes('Forbidden')) ? (
            <p>دسترسی شما به این بخش برقرار نیست. اگر حسابت به‌تازگی فعال شده، یک بار خارج و دوباره وارد شو؛ اگر مشکل ادامه داشت، با پشتیبانی تماس بگیر.</p>
          ) : (
            <button type="button" onClick={() => void fetchSupplierOrders()} className="min-h-11 rounded-lg bg-white px-3 py-2 font-bold focus-visible:ring-2 focus-visible:ring-rose-700">تلاش دوباره</button>
          )}
        </div>
      )}
      {!loading && !loadError && backendOrders.length === 0 ? (
        filterStatus === 'all' && !search && !originWarehouseId ? (
          <SupplierEmptyState icon={<Package />} title="هنوز سفارش ارسال مستقیم نداری." description="سفارش‌های ارسال مستقیم و فرم ثبت کد رهگیری آن‌ها اینجا نمایش داده می‌شوند." />
        ) : (
          <SupplierEmptyState icon={<Package />} title={search ? 'سفارشی با این جستجو پیدا نشد.' : originWarehouseId ? 'سفارشی برای مبدأ انتخاب‌شده با این فیلتر پیدا نشد.' : 'سفارشی در این وضعیت نیست.'}
            action={<button type="button" onClick={() => { setSearchQuery(''); setFilterStatus('all'); setOriginWarehouseId(''); }} className="min-h-11 rounded-xl bg-brand-soft px-4 text-sm font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand">پاک کردن فیلترها و دیدن همه سفارش‌ها</button>} />
        )
      ) : (
        <div className="space-y-2.5">
          {backendOrders.map((ord) => {
            const { text: chipText, cls: chipClasses, Icon: ChipIcon } = directOrderChip(ord.status);

            return (
              <article
                key={ord.id}
                className="panel-surface space-y-3 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-border pb-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-extrabold text-brand-deep">سفارش <bdi dir="ltr" className="font-mono">{ord.orderNumber}</bdi></h3>
                    <span className="flex items-center gap-1 text-xs text-slate-600">
                      <Calendar aria-hidden="true" className="size-3.5" strokeWidth={1.5} />
                      <span>{ord.createdAt}</span>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-[10px] font-bold px-2 py-1 rounded-full border flex items-center gap-1 ${chipClasses}`}>
                      <ChipIcon className="w-3 h-3" strokeWidth={1.5}/>
                      <span>{chipText}</span>
                    </span>
                    {ord.status !== 'awaiting_payment' && ord.status !== 'cancelled' && <OrderSalesInvoiceButton order={ord} label="فاکتور" items={(ord.items ?? []).map(item => ({
                      orderItemId: item.orderItemId, productTitle: item.productTitle, variantName: item.variantName,
                      variantSpnc: item.variantSpnc, quantity: item.quantity, unitPrice: item.saleUnitPrice,
                    }))} />}
                  </div>
                </div>

                <p className="flex items-start gap-1.5 text-sm text-slate-700">
                  <Warehouse aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
                  <span>{(ord.originWarehouses?.length ?? 0) > 1 ? 'انبارهای مبدأ' : 'انبار مبدأ'}{' '}
                    <strong>{ord.originWarehouses?.map(warehouse => warehouse.name).join('، ') || 'ثبت‌نشده'}</strong>
                  </span>
                </p>
                {isReadyOrder(ord.status) && ord.dispatchDueAt && <p className={`text-xs font-bold ${Date.parse(ord.dispatchDueAt) < Date.now() ? 'text-rose-800' : 'text-slate-700'}`}>{ord.dispatchEstimate ? 'موعد برآوردی ارسال' : 'مهلت ارسال'} · <time dateTime={ord.dispatchDueAt}>{new Date(ord.dispatchDueAt).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' })}</time></p>}
                {ord.quotedParcels?.map((parcel, index) => (
                  <div key={index} className="rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-800">
                    <strong>بسته {toPersianDigits(index + 1)} · {parcel.service === 'post' ? 'پست' : 'تیپاکس'} تاپین</strong>
                    <p>جعبه {toPersianDigits(parcel.boxId)} · <bdi dir="ltr">{toPersianDigits([parcel.lengthCm,parcel.widthCm,parcel.heightCm].join(' × '))}</bdi> سانتی‌متر · {toPersianDigits(parcel.weightGrams)} گرم کالا</p>
                    {parcel.items?.map((item, i) => {
                      const line = ord.items?.find(row => row.productId === item.product && (row.variantId || '') === item.variant);
                      return <p key={i}>{line?.productTitle || item.product} {line?.variantName} × {toPersianDigits(item.quantity)}</p>;
                    })}
                    {parcel.trackingNumber && <p>رهگیری <bdi>{parcel.trackingNumber}</bdi></p>}
                  </div>
                ))}
                <div className="grid gap-2 rounded-lg bg-brand-bg p-3 text-sm text-slate-700 sm:grid-cols-2">
                  <div className="flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-slate-400"  strokeWidth={1.5}/>
                    <span>مشتری: <strong>{ord.customerName}</strong></span>
                  </div>
                  {Number.isFinite(ord.itemCount) && (
                    <div className="flex items-center gap-1.5">
                      <Package aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" strokeWidth={1.5} />
                      <span>تعداد محصولات: <strong>{toPersianDigits(ord.itemCount)}</strong></span>
                    </div>
                  )}
                </div>

                <SupplierOrderLines items={ord.items} />
                {ord.shippingAddress?.address && <details className="rounded-xl border border-slate-200 px-3 text-sm text-slate-700">
                  <summary className="flex min-h-11 cursor-pointer items-center font-bold">مشخصات گیرنده و نشانی ارسال</summary>
                  <p className="pb-2 leading-7">{[ord.shippingAddress.province, ord.shippingAddress.city, ord.shippingAddress.address].filter(Boolean).join('، ')}</p>
                  <div className="flex flex-wrap gap-3 pb-3 text-xs">
                    {ord.shippingAddress.postalCode && <span>کد پستی <bdi dir="ltr">{ord.shippingAddress.postalCode}</bdi></span>}
                    {ord.customerPhone && <span>تلفن <bdi dir="ltr">{ord.customerPhone}</bdi></span>}
                  </div>
                </details>}

                {ord.trackingNumber && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-soft px-3 py-2 text-xs text-brand-deep">
                    <span>شرکت حمل: {ord.carrier || 'پست پیشتاز'}</span>
                    <span>کد رهگیری: <bdi dir="ltr" className="break-all font-bold">{ord.trackingNumber}</bdi></span>
                    {ord.carrier === 'tapin-tipax' && (
                      <button type="button" disabled={!!labelShipmentId} onClick={() => void downloadTapinLabel(ord.id, ord.trackingNumber || '')}
                        className="min-h-11 rounded-lg border border-brand-border bg-white px-3 font-bold disabled:opacity-50">
                        {labelShipmentId === ord.id ? 'در حال دریافت…' : 'دانلود برچسب تاپین'}
                      </button>
                    )}
                  </div>
                )}
                {labelIssue?.shipmentId === ord.id && selectedOrder?.id !== ord.id && <p role="alert" className="text-sm text-rose-800">{labelIssue.message}</p>}

                {isReadyOrder(ord.status) && (
                  <div className="space-y-2">
                    <p className="text-sm leading-6 text-slate-600">{ord.status === 'ready' ? 'پس از تحویل واقعی بسته به مامور حمل، تحویل را ثبت کن.' : ord.status === 'processing' ? (ord.tapin === 'unresolved' ? 'نتیجهٔ ثبت در تاپین هنوز مشخص نیست.' : 'پس از بسته‌بندی، کد رهگیری شرکت حمل را ثبت کن.') : 'پیش از بسته‌بندی تعداد واقعی همهٔ اقلام را بررسی کن.'}</p>
                    <div className="flex flex-wrap gap-2">
                      {(ord.status === 'pending' || ord.status === 'stock_issue') && <>
                        <button type="button" disabled={!!acceptingId} onClick={() => void handleAcceptOrder(ord)}
                          className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-brand-border px-3 py-2 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 sm:flex-none">
                          <CheckCircle2 aria-hidden="true" className="size-4" strokeWidth={1.5} />
                          {acceptingId === ord.id ? 'در حال ثبت…' : 'تأیید موجودی'}
                        </button>
                        {ord.status === 'pending' && <button type="button" disabled={!!acceptingId} onClick={() => setConfirmOrderAction({ order: ord, action: 'shortage' })} className="min-h-11 rounded-xl border border-rose-200 px-3 text-sm font-bold text-rose-800">گزارش مغایرت موجودی</button>}
                      </>}
                      {ord.status === 'ready' && ord.trackingNumber && <button type="button" disabled={!!acceptingId} onClick={() => setConfirmOrderAction({ order: ord, action: 'handover' })} className="min-h-11 rounded-xl bg-brand-deep px-3 text-sm font-bold text-white">ثبت تحویل به مامور حمل</button>}
                      {ord.status === 'processing' && <button type="button" disabled={acceptingId === ord.id} onClick={() => openShipping(ord)} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-brand-deep px-3 py-2 text-sm font-bold text-white hover:bg-brand disabled:opacity-50 sm:flex-none">
                        <Send aria-hidden="true" className="size-4" strokeWidth={1.5} />
                        {ord.tapin === 'unresolved' ? 'پیگیری ثبت در تاپین' : 'ثبت کد رهگیری'}
                      </button>}
                    </div>
                  </div>
                )}
                {acceptIssue?.orderId === ord.id && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{acceptIssue.message}</p>}

                <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-slate-100 pt-2">
                  <button
                    type="button"
                    onClick={() => void toggleAddons(ord)}
                    aria-expanded={expandedOrderId === ord.id}
                    className="flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <span>محصولات مکمل</span>
                    <ChevronDown aria-hidden="true" className={`w-3.5 h-3.5 ${expandedOrderId === ord.id ? 'rotate-180' : ''}`} strokeWidth={1.5} />
                  </button>
                  <details className="rounded-lg">
                    <summary className="min-h-11 cursor-pointer rounded-lg px-2 py-2.5 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">پشتیبانی</summary>
                    <div className="flex flex-wrap gap-2 py-2">
                      <ContextSupportButton role="supplier" kind="order" referenceId={ord.orderId} />
                      <ContextSupportButton role="supplier" kind="shipment" referenceType="direct_shipment" referenceId={ord.id} />
                    </div>
                  </details>
                  {expandedOrderId === ord.id && (
                    <div className="mt-2 w-full space-y-1.5">
                      {loadingAddonId === ord.id ? (
                        <p role="status" className="text-sm text-slate-600">در حال دریافت…</p>
                      ) : !addonsByOrder[ord.id] || addonsByOrder[ord.id].addons.length === 0 ? (
                        <p role="status" className="text-sm text-slate-600">این سفارش محصول مکمل ندارد.</p>
                      ) : (
                        <>
                          {addonsByOrder[ord.id].addons.map((addon, addonIdx) => (
                            <div key={addonIdx} className="flex items-center justify-between text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg">
                              <span className="truncate">{addon.title}<span className="text-slate-400"> — روی «{addon.productTitle}»</span></span>
                              <span className="font-bold text-slate-700 shrink-0 mr-2">{toPersianDigits(addon.feePerUnit.toLocaleString())} × {toPersianDigits(addon.quantity)} = {toPersianDigits(addon.total.toLocaleString())} تومان</span>
                            </div>
                          ))}
                          <div className="flex items-center justify-between text-[11px] font-bold text-slate-800 px-1">
                            <span>جمع محصولات مکمل تو</span>
                            <span>{toPersianDigits(addonsByOrder[ord.id].total.toLocaleString())} تومان</span>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>

              </article>
            );
          })}
        </div>
      )}
          {!loading && !loadError && ordersHasMore && (
            <div className="pt-2 text-center">
              <button type="button" onClick={() => void fetchSupplierOrders(ordersNextCursor)} disabled={loading} className="min-h-11 rounded-xl bg-brand-deep px-4 py-2 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">نمایش سفارش‌های بیشتر</button>
            </div>
          )}

        </>
      )}

      {/* Shipping Modal / Drawer */}
      {confirmOrderAction && (
        <SupplierDialog titleId="supplier-confirm-order-action" onDismiss={acceptingId ? undefined : () => setConfirmOrderAction(null)}>
          <div className="space-y-4 p-5">
            <h3 id="supplier-confirm-order-action" className="font-bold">{confirmOrderAction.action === 'shortage' ? 'ثبت مغایرت موجودی' : 'تأیید تحویل مرسوله'}</h3>
            <p className="text-sm leading-7">{confirmOrderAction.action === 'shortage' ? 'مغایرت این سفارش برای بررسی پلتفرم ثبت می‌شود. پس از اصلاح، موجودی را تأیید کن.' : 'تأیید می‌کنی که مرسوله را به مامور شرکت حمل تحویل داده‌ای؟'}</p>
            {acceptIssue?.orderId === confirmOrderAction.order.id && <p role="alert" className="text-sm text-rose-800">{acceptIssue.message}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!!acceptingId} onClick={() => void handleAcceptOrder(confirmOrderAction.order, confirmOrderAction.action)} className="min-h-11 rounded-xl bg-brand-deep px-4 font-bold text-white">تأیید و ثبت</button>
              <button type="button" disabled={!!acceptingId} onClick={() => setConfirmOrderAction(null)} className="min-h-11 rounded-xl border px-4">انصراف</button>
            </div>
          </div>
        </SupplierDialog>
      )}
      {selectedOrder && (
        <SupplierDialog titleId="supplier-shipping-dialog-title" onDismiss={submittingShipping ? undefined : () => setSelectedOrder(null)}>
          <div className="space-y-3.5 text-xs">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-1.5 text-brand-deep font-bold">
                <Truck className="w-4 h-4"  strokeWidth={1.5}/>
                <h3 id="supplier-shipping-dialog-title" className="text-sm font-extrabold">{shippingIssue?.blocked || tapinTracking ? 'وضعیت ارسال سفارش' : 'ثبت کد رهگیری سفارش'} <bdi dir="ltr">{selectedOrder.orderNumber}</bdi></h3>
              </div>
              <button
                type="button"
                disabled={submittingShipping}
                aria-label="بستن فرم ثبت ارسال"
                onClick={() => setSelectedOrder(null)}
                className="grid size-11 shrink-0 place-items-center rounded-xl text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
              >
                <X className="w-4 h-4"  strokeWidth={1.5}/>
              </button>
            </div>

            <SupplierOrderLines items={selectedOrder.items} />

            {shippingIssue && (
              <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm leading-6 text-rose-800">
                <div role="alert">
                  <p>{shippingIssue.message}</p>
                  {shippingIssue.tracking && <p>کد رهگیری تاپین <bdi dir="ltr" className="font-bold">{shippingIssue.tracking}</bdi></p>}
                </div>
                {shippingIssue.blocked && <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={submittingShipping} onClick={() => void checkShippingStatus(selectedOrder)}
                    className="min-h-11 rounded-lg border border-rose-200 bg-white px-3 font-bold disabled:opacity-50">
                    {submittingShipping ? 'در حال بررسی…' : 'بررسی وضعیت مرسوله'}
                  </button>
                  <ContextSupportButton role="supplier" kind="shipment" referenceType="direct_shipment" referenceId={selectedOrder.id} />
                </div>}
              </div>
            )}
            <form onSubmit={handleConfirmShipping} className="space-y-3">
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'saved' && (
                <div role="group" aria-label="شیوهٔ ثبت ارسال" className="flex gap-2">
                  <button
                    type="button"
                    disabled={submittingShipping || !!tapinTracking}
                    aria-pressed={shipMode === 'manual'}
                    onClick={() => { setShipMode('manual'); setShippingIssue(null); }}
                    className={`min-h-11 flex-1 rounded-xl border px-2 py-2 text-sm font-bold focus-visible:ring-2 focus-visible:ring-brand ${shipMode === 'manual' ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-white text-slate-700'}`}
                  >
                    ثبت دستی
                  </button>
                  <button
                    type="button"
                    disabled={submittingShipping || !!tapinTracking}
                    aria-pressed={shipMode === 'tapin'}
                    onClick={() => { setShipMode('tapin'); setShippingIssue(null); }}
                    className={`min-h-11 flex-1 rounded-xl border px-2 py-2 text-sm font-bold focus-visible:ring-2 focus-visible:ring-brand ${shipMode === 'tapin' ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-white text-slate-700'}`}
                  >
                    ثبت ارسال با تاپین
                  </button>
                </div>
              )}
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'saved' && !isTapinCheckReady(tapinCheck) && (
                <div className="space-y-2 rounded-xl border border-slate-200 px-3 py-2">
                  {shipMode === 'tapin' && (
                    <div>
                      <label htmlFor="supplier-shipping-tapin-service-pending" className="mb-1 block text-sm font-bold text-slate-700">
                        سرویس تاپین
                      </label>
                      <select
                        id="supplier-shipping-tapin-service-pending"
                        value={tapinService}
                        disabled={checkingTapin || submittingShipping}
                        onChange={(e) => {
                          setTapinService(e.target.value as 'post' | 'tipax');
                          setTapinCheck(null);
                        }}
                        className={shippingFieldClass}
                      >
                        <option value="post">پست</option>
                        <option value="tipax">تیپاکس</option>
                      </select>
                    </div>
                  )}
                  {tapinCheck ? (
                    <p role="alert" className="text-sm leading-6 text-rose-700">{tapinCheck.message} می‌توانی کد رهگیری را دستی ثبت کنی.</p>
                  ) : (
                    <p className="text-xs leading-6 text-slate-600">برای ثبت مرسوله با تاپین، سرویس را انتخاب و دسترسی همان سرویس را بررسی کن.</p>
                  )}
                  <button type="button" disabled={checkingTapin || submittingShipping} onClick={() => void checkTapin()} className="min-h-11 rounded-xl border border-slate-300 px-3 font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">
                    {checkingTapin ? 'در حال بررسی اتصال تاپین…' : tapinCheck ? 'بررسی دوباره اتصال تاپین' : 'بررسی اتصال تاپین'}
                  </button>
                </div>
              )}
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'missing' && (
                <p className="text-xs leading-6 text-slate-600">
                  برای ثبت خودکار مرسوله، شناسهٔ فروشگاه و توکن تاپین را در «روش‌های ارسال» ذخیره کن.
                </p>
              )}
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'error' && <p role="status" className="text-xs leading-6 text-slate-600">تنظیمات تاپین دریافت نشد. می‌توانی کد رهگیری را دستی ثبت کنی.</p>}

              {tapinTracking && (
                <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-sm text-emerald-800">
                  <p role="status">کد رهگیری تاپین: <bdi dir="ltr" className="break-all font-bold">{tapinTracking}</bdi></p>
                  {tapinService === 'tipax' ? (
                    <button type="button" onClick={() => void downloadTapinLabel(selectedOrder.id, tapinTracking)} disabled={!!labelShipmentId}
                      className="flex min-h-11 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 font-bold text-white focus-visible:ring-2 focus-visible:ring-emerald-800 disabled:opacity-50">
                      <Printer aria-hidden="true" className="size-4" strokeWidth={1.5} />
                      {labelShipmentId === selectedOrder.id ? 'در حال دریافت…' : 'دانلود برچسب'}
                    </button>
                  ) : (
                    <p className="text-xs leading-6 text-emerald-900">کد رهگیری پست ثبت شد. دریافت برچسب پست تاپین هنوز در قرارداد سرویس ارائه نشده است.</p>
                  )}
                  {labelIssue?.shipmentId === selectedOrder.id && <p role="alert" className="text-sm text-rose-800">{labelIssue.message}</p>}
                </div>
              )}

              {!shippingIssue?.blocked && !tapinTracking && shipMode === 'tapin' && isTapinCheckReady(tapinCheck) && (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="supplier-shipping-tapin-service" className="mb-1 block text-sm font-bold text-slate-700">
                      سرویس تاپین
                    </label>
                    <select
                      id="supplier-shipping-tapin-service"
                      value={tapinService}
                      disabled={!!selectedOrder.quotedParcels?.length || submittingShipping || !!tapinTracking}
                      onChange={(e) => {
                        setTapinService(e.target.value as 'post' | 'tipax');
                        setTapinBoxId('');
                        setTapinCheck(null);
                      }}
                      className={shippingFieldClass}
                    >
                      <option value="post">پست</option>
                      <option value="tipax">تیپاکس</option>
                    </select>
                    <p className="mt-1 text-xs leading-6 text-slate-600">
                      {tapinService === 'post' ? 'دسترسی سرویس پست و فهرست جعبه‌های آن از تاپین بررسی می‌شود.' : 'تیپاکس باید برای فروشگاهت در تاپین فعال باشد.'}
                    </p>
                  </div>

                  <div>
                    <label htmlFor="supplier-shipping-tapin-box" className="mb-1 block text-sm font-bold text-slate-700">
                      جعبهٔ مرسوله
                    </label>
                    <select
                      id="supplier-shipping-tapin-box"
                      value={tapinBoxId}
                      disabled={!!selectedOrder.quotedParcels?.length || submittingShipping || !!tapinTracking || (tapinService === 'post' && postTapinBoxesLoading)}
                      onChange={(e) => setTapinBoxId(e.target.value)}
                      className={shippingFieldClass}
                    >
                      <option value="">انتخاب خودکار جعبه</option>
                      {visibleTapinBoxes.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title} ({toPersianDigits(b.lengthCm)}×{toPersianDigits(b.widthCm)}×{toPersianDigits(b.heightCm)} سانتی‌متر){b.id === visibleTapinDefaultBoxId ? ' — پیش‌فرض' : ''}
                        </option>
                      ))}
                    </select>
                    {tapinService === 'post' && postTapinBoxesLoading && <p role="status" className="mt-1 text-xs leading-6 text-slate-600">در حال دریافت فهرست رسمی جعبه‌های پست از تاپین…</p>}
                    {tapinService === 'post' && postTapinBoxesError && <p role="alert" className="mt-1 text-xs leading-6 text-rose-700">{postTapinBoxesError} تا دریافت فهرست رسمی، ثبت مرسوله ممکن نیست.</p>}
                    {!!selectedOrder.quotedParcels?.length && <p className="mt-1.5 text-xs leading-6 text-slate-600">{toPersianDigits(selectedOrder.quotedParcels.length)} بسته با سرویس و ابعاد استعلام‌شده هنگام خرید ثبت می‌شود.</p>}
                  </div>

                  <div className="flex items-start gap-1.5 rounded-xl border border-brand-border bg-brand-soft p-2.5 text-xs text-brand-deep">
                    <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
                    <span>با ثبت، مرسوله مستقیم در تاپین ثبت می‌شود و کد رهگیری به‌صورت خودکار روی سفارش می‌نشیند.</span>
                  </div>
                </div>
              )}

              {!shippingIssue?.blocked && shipMode === 'manual' && (
              <>
              <div>
                <label htmlFor="supplier-shipping-carrier" className="mb-1 block text-sm font-bold text-slate-700">
                  شرکت ارسال
                </label>
                <select
                  id="supplier-shipping-carrier"
                  value={carrier}
                  disabled={submittingShipping}
                  onChange={(e) => setCarrier(e.target.value)}
                  className={shippingFieldClass}
                >
                  <option value="پست پیشتاز">پست پیشتاز</option>
                  <option value="تیپاکس">تیپاکس</option>
                  <option value="پست معمولی">پست معمولی</option>
                  <option value="چاپار">چاپار</option>
                </select>
              </div>

              <div>
                <label htmlFor="supplier-shipping-tracking" className="mb-1 block text-sm font-bold text-slate-700">
                  کد رهگیری مرسوله
                </label>
                <div className="relative">
                  <Hash aria-hidden="true" className="absolute end-3 top-3.5 size-4 text-slate-500" strokeWidth={1.5} />
                  <input
                    id="supplier-shipping-tracking"
                    type="text"
                    value={trackingNumber}
                    disabled={submittingShipping}
                    onChange={(e) => setTrackingNumber(e.target.value)}
                    placeholder="مثال: 9876543210123"
                    className={`${shippingFieldClass} ps-9 font-mono`}
                    dir="ltr"
                    required
                  />
                </div>
              </div>

              <div className="p-2.5 bg-brand-soft border border-brand-border rounded-xl text-[10px] text-brand-deep flex items-start gap-1.5">
                <AlertCircle className="w-4 h-4 text-brand-deep shrink-0 mt-0.5"  strokeWidth={1.5}/>
                <span>
                  با ثبت کد رهگیری، سفارش «آمادهٔ ارسال» می‌شود. پس از تحویل بسته به مأمور حمل، تحویل را جداگانه ثبت کن.
                </span>
              </div>
              </>
              )}

              {shippingIssue?.blocked || tapinTracking ? (
                <div className="flex gap-2 pt-2 border-t">
                  <button
                    type="button"
                    onClick={() => setSelectedOrder(null)}
                    className="min-h-11 flex-1 rounded-xl bg-brand-deep py-2.5 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    بستن
                  </button>
                </div>
              ) : (
              <div className="flex gap-2 pt-2 border-t">
                <button
                  type="submit"
                  disabled={submittingShipping || (shipMode === 'tapin' && !isTapinCheckReady(tapinCheck)) || (shipMode === 'tapin' && !postBoxCatalogueReady)}
                  className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-deep py-2.5 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5"  strokeWidth={1.5}/>
                  <span>{submittingShipping ? 'در حال ثبت…' : shipMode === 'tapin' ? 'ثبت مرسوله در تاپین' : 'ثبت و ارسال اطلاعات'}</span>
                </button>
                <button
                  type="button"
                  disabled={submittingShipping}
                  onClick={() => setSelectedOrder(null)}
                  className="min-h-11 rounded-xl bg-slate-100 px-3 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-200 focus-visible:ring-2 focus-visible:ring-brand"
                >
                  انصراف
                </button>
              </div>
              )}
            </form>
          </div>
        </SupplierDialog>
      )}
    </div>
  );
};
