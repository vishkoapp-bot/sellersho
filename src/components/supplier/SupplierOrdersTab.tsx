import { SupplierSteps } from './SupplierGuide';
import { pushPanelLocation } from '../../utils/panelHistory';
import { ArrowRight, ChevronLeft } from 'lucide-react';
import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { PanelAction, PanelIssue, PanelLoading, fa, faText, inputDigits } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { SupplierDialog } from './SupplierDialog';
import { OrderSalesInvoiceButton } from '../common/OrderSalesInvoice';
import { ContextSupportButton } from '../support/ContextSupportButton';

import React, { useState, useEffect, useRef, useCallback } from 'react';

import { useToast } from '../../context/ToastContext';
import { Package, Truck, CheckCircle2, Clock, Send, X, XCircle, Info, ChevronDown, Printer } from 'lucide-react';
import { supplierApi, TapinBoxDto } from '../../services/supplierApi';
import { ApiError, tokenStore } from '../../services/apiClient';
import type { SupplierWarehouseOption, SupplierWarehouseOrderDto, SupplierOrderItemDto, SupplierOrderDto, SupplierShipmentProgress } from '../../services/supplierApi';
import { SupplierOrderItemIdentity, SupplierOrderLines } from './SupplierOrderItemIdentity';
import { readTapinCheck, type TapinCheck } from './supplierTapinConnection';

interface SupplierOrder {
  shippingFare?: number;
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

const shippingFieldClass = 'supply-input';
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

function orderDate(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return /^\d{4}-\d{2}-\d{2}T/u.test(value) && !Number.isNaN(date.valueOf())
    ? date.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium' }) : faText(value);
}

const warehouseStatusChip = (status: string): { text: string; cls: string } => {
  if (status === 'delivered' || status === 'delivered_confirmed') return { text: 'به دست مشتری رسیده', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  if (status === 'shipped') return { text: 'ارسال شده از انبار', cls: 'bg-brand-soft text-brand-deep border-brand-border' };
  if (status === 'cancelled') return { text: 'لغو شده', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
  if (status === 'stock_issue') return { text: 'مغایرت موجودی در انبار', cls: 'bg-rose-50 text-rose-800 border-rose-200' };
  if (status === 'processing' || status === 'picking') return { text: 'تأیید موجودی · مرحلهٔ جمع‌آوری', cls: 'bg-brand-soft text-brand-deep border-brand-border' };
  if (status === 'picked' || status === 'packed') return { text: 'در حال بسته‌بندی', cls: 'bg-brand-soft text-brand-deep border-brand-border' };
  return directOrderChip(status);
};

function orderLocation() {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const warehouse = params.get('warehouseOrder');
  const page = Number(params.get('orderPage'));
  return { id: warehouse || params.get('shipment'), warehouse: !!warehouse, page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    number: params.get('orderRef') || '', work: params.get('orderWork') || 'all' };
}

function DispatchDeadline({ order }: { order: SupplierOrder }) {
  if (!isReadyOrder(order.status) || !order.dispatchDueAt || !Number.isFinite(Date.parse(order.dispatchDueAt))) return null;
  return <span className="supply-due">
    {matchesOrderFilter(order, 'overdue') && <strong>گذشته از موعد · </strong>}
    {order.dispatchEstimate ? 'موعد برآوردی ارسال' : 'مهلت ارسال'} · <time dateTime={order.dispatchDueAt}>
      {new Date(order.dispatchDueAt).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' })}
    </time>
  </span>;
}

function OrderRow({ order, open }: { order: SupplierOrder | SupplierWarehouseOrderDto; open: () => void }) {
  const direct = 'id' in order;
  const status = direct ? directOrderChip(order.status).text : warehouseStatusChip(order.status).text;
  const party = direct ? order.customerName : [order.province, order.city].filter(Boolean).join('، ');
  const origin = direct ? order.originWarehouses?.map(w => w.name).join('، ') : '';
  const items = order.items ?? [];
  return <article className="order-row">
    <h3><button type="button" data-order-key={direct ? order.id : order.orderId} onClick={open}>
      سفارش <bdi dir="ltr">{order.orderNumber}</bdi>
      <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
    </button></h3>
    <span className="supply-tag" data-stage={order.status}>{status}</span>
    <p className="merchant-meta">{[party, orderDate(order.createdAt)].filter(Boolean).join(' · ')}</p>
    {direct && <div className="parcel-source"><Truck size={16} strokeWidth={1.5} aria-hidden />{origin || 'مبدأ ثبت‌نشده'}
      {order.shippingFare != null && <span>{fa(order.shippingFare)} تومان</span>}
    </div>}
    {items.length > 0 && <p className="order-line-title">{items[0].productTitle}
      {items.length > 1 && <span> و {fa(items.length - 1)} قلم دیگر</span>}</p>}
    {direct ? <DispatchDeadline order={order} /> : <strong>{fa(order.itemsTotal)} تومان</strong>}
  </article>;
}

export const SupplierOrdersTab: React.FC<{ initialFilter?: 'all' | 'ready' | 'overdue' }> = ({ initialFilter = 'all' }) => {
  const [entry] = useState(orderLocation);
  const [, renderLocation] = useState(0);
  const location = orderLocation();
  const lastOpened = useRef('');
  const [snapshot, setSnapshot] = useState<SupplierOrder | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [settingsAttempt, setSettingsAttempt] = useState(0);
  const [catalogueAttempt, setCatalogueAttempt] = useState(0);
  const [tipaxBoxesError, setTipaxBoxesError] = useState(false);
  const { success, error } = useToast();

  const [backendOrders, setBackendOrders] = useState<SupplierOrder[]>([]);
  const [ordersNextCursor, setOrdersNextCursor] = useState('');
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filterStatus, setFilterStatus] = useState<OrderFilter>(entry.id ? 'all' : initialFilter);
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
  const [ordersView, setOrdersView] = useState<'direct' | 'warehouse'>(entry.warehouse ? 'warehouse' : 'direct');
  const [warehouseOrders, setWarehouseOrders] = useState<SupplierWarehouseOrderDto[]>([]);
  const [warehousePage, setWarehousePage] = useState(entry.page);
  const [warehouseTotal, setWarehouseTotal] = useState(0);
  const [warehouseLoading, setWarehouseLoading] = useState(false);
  const [warehouseError, setWarehouseError] = useState('');
  const [warehouseLoaded, setWarehouseLoaded] = useState(false);
  const [warehouseWork, setWarehouseWork] = useState(entry.warehouse ? entry.work : 'all');
  const warehouseRequest = useRef(0);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [acceptIssue, setAcceptIssue] = useState<{ orderId: string; message: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState(entry.id && !entry.warehouse ? entry.number : '');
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
  const [addonFailure, setAddonFailure] = useState<string | null>(null);
  const addonRequest = useRef(0);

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

  const retrySettings = () => {
    setTapinSettings('loading');
    setSettingsAttempt(attempt => attempt + 1);
  };

  // Settings indicate that credentials were saved. A supplier explicitly
  // checks current Tipax access before choosing Tapin for this shipment.
  useEffect(() => {
    if (!selectedOrder) return;
    let current = true;
    supplierApi.getTapinSettings(selectedOrder.orderId, selectedOrder.id)
      .then((res) => { if (current) setTapinSettings(res?.tapinConnected ? 'saved' : 'missing'); })
      .catch(() => { if (current) setTapinSettings('error'); });
    setTipaxBoxesError(false);
    supplierApi.getTapinBoxes()
      .then((res) => {
        if (!current) return;
        setTapinBoxes(res.boxes || []);
        setTapinDefaultBoxId(res.defaultBoxId || '4');
      })
      .catch(() => { if (current) { setTapinBoxes([]); setTipaxBoxesError(true); } });
    return () => {
      current = false;
      tapinCheckRequest.current?.abort();
      tapinCheckRequest.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrder?.orderId, selectedOrder?.id, settingsAttempt]);

  // Post box IDs/dimensions belong to Tapin's provider catalogue and must not
  // reuse the local Tipax catalogue. Load them only when the supplier chooses
  // Post so opening an ordinary Tipax shipment stays fast and read-only.
  useEffect(() => {
    if (!selectedOrder || tapinSettings !== 'saved' || tapinService !== 'post') return;
    let current = true;
    setPostTapinBoxesLoading(true);
    setPostTapinBoxesError('');
    supplierApi.getTapinPostBoxes(selectedOrder.orderId, selectedOrder.id)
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
  }, [selectedOrder?.orderId, selectedOrder?.id, tapinService, tapinSettings, catalogueAttempt]);

  const openShipping = (ord: SupplierOrder) => {
    setShipMode('manual');
    setTrackingNumber(ord.trackingNumber || '');
    setShippingIssue(ord.tapin === 'unresolved' ? { blocked: true, message: tapinReconciliationMessage } : null);
    setTapinSettings('loading');
    setTapinCheck(null);
    setCheckingTapin(false);
    setTapinService('tipax');
    setTapinBoxes([]);
    setPostTapinBoxes([]);
    setPostTapinDefaultBoxId('');
    setPostTapinBoxesError('');
    setPostTapinBoxesLoading(false);
    setTapinBoxId('');
    setTapinTracking('');
    setSelectedOrder(ord);
  };

  const checkTapin = async () => {
    if (!selectedOrder || tapinCheckRequest.current || tapinSettings !== 'saved') return;
    const request = new AbortController();
    tapinCheckRequest.current = request;
    setCheckingTapin(true);
    setTapinCheck(null);
    try {
      const result = await supplierApi.testTapinConnection(request.signal, tapinService, selectedOrder.orderId, selectedOrder.id);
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
    setSnapshot(current => current?.id === id ? { ...current, ...merged } : current);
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

  const toggleAddons = async (ord: SupplierOrder, retry = false) => {
    const attempt = ++addonRequest.current;
    setAddonFailure(null);
    if (!retry && expandedOrderId === ord.id) {
      setExpandedOrderId(null);
      return;
    }
    setExpandedOrderId(ord.id);
    if (addonsByOrder[ord.id]) return;
    setLoadingAddonId(ord.id);
    try {
      const result = await supplierApi.getOrderAddons(ord.orderId, ord.id);
      if (attempt === addonRequest.current) setAddonsByOrder(prev => ({ ...prev, [ord.id]: result }));
    } catch {
      if (attempt === addonRequest.current) setAddonFailure(ord.id);
    } finally {
      if (attempt === addonRequest.current) setLoadingAddonId(null);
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
        shipmentId: order.id, viaTapin: true, tapinService, tapinBoxId: tapinBoxId || undefined,
      } : { shipmentId: order.id, carrier, trackingNumber: enteredTracking });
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

  const resetFilters = () => {
    setSearchQuery('');
    setFilterStatus('all');
    setOriginWarehouseId('');
    setShowFilters(false);
  };
  const openOrder = (order: SupplierOrder | SupplierWarehouseOrderDto) => {
    const url = new URL(window.location.href);
    if ('id' in order) {
      url.searchParams.set('shipment', order.id);
      url.searchParams.set('orderRef', order.orderNumber || order.orderId);
      setSnapshot(order);
    } else {
      url.searchParams.set('warehouseOrder', order.orderId);
      url.searchParams.set('orderPage', String(warehousePage));
      url.searchParams.set('orderWork', warehouseWork);
    }
    pushPanelLocation('supplier', url.pathname + url.search, { ...window.history.state, supplierOrderList: true });
    renderLocation(n => n + 1);
  };
  const closeOrder = () => {
    if (window.history.state?.supplierOrderList) { window.history.back(); return; }
    const url = new URL(window.location.href);
    for (const name of ['shipment', 'orderRef', 'warehouseOrder', 'orderPage', 'orderWork']) url.searchParams.delete(name);
    window.history.replaceState(window.history.state, '', url);
    renderLocation(n => n + 1);
  };
  useEffect(() => {
    const sync = () => {
      const next = orderLocation();
      if (next.id) setOrdersView(next.warehouse ? 'warehouse' : 'direct');
      if (!operationInFlight.current) {
        setConfirmOrderAction(null);
        setSelectedOrder(null);
      }
      renderLocation(n => n + 1);
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  useEffect(() => {
    const prior = lastOpened.current;
    lastOpened.current = location.id ?? '';
    if (!location.id && !prior) return;
    const frame = window.requestAnimationFrame(() => {
      const el = location.id ? document.querySelector<HTMLElement>('.order-back')
        : Array.from(document.querySelectorAll<HTMLElement>('[data-order-key]')).find(button => button.dataset.orderKey === prior);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: location.id ? 'start' : 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location.id]);
  const directDetail = !location.warehouse && location.id ? backendOrders.find(order => order.id === location.id)
    ?? (snapshot?.id === location.id ? snapshot : null) : null;
  const warehouseDetail = location.warehouse ? warehouseOrders.find(order => order.orderId === location.id) : null;
  const orderStatus = ordersView === 'warehouse'
    ? warehouseLoaded && !warehouseLoading && !warehouseError ? fa(warehouseTotal) + ' سفارش انبار مرکزی' : undefined
    : !loading && !loadError && backendOrders.length ? fa(backendOrders.length) + ' مرسوله در این فهرست' : undefined;
  const waitingForShipping = acceptingId ? 'در حال ثبت تغییر سفارش…' : undefined;
  const shippingBlocked = shipMode !== 'tapin' ? undefined
    : !isTapinCheckReady(tapinCheck) ? 'برای ثبت مرسوله، اتصال سرویس را بررسی کن.'
      : !postBoxCatalogueReady ? 'ابتدا فهرست جعبه‌های پست باید دریافت شود.' : undefined;
  const renderWarehouse = (ord: SupplierWarehouseOrderDto) => (
    <article key={ord.orderId} className="supply-order">
      <div className="supply-between order-heading">
        <h3>سفارش <bdi dir="ltr">{ord.orderNumber}</bdi></h3>
        <span className="supply-tag">{warehouseStatusChip(ord.status).text}</span>
      </div>
      <div className="merchant-meta">{['ارسال از انبار مرکزی', orderDate(ord.createdAt), [ord.province, ord.city].filter(Boolean).join('، ')].filter(Boolean).join(' · ')}</div>
      <p className="supplier-notice">ارسال این سفارش با انبار مرکزی است. نیازی به ثبت ارسال از طرف شما نیست.</p>
      <h4>اقلام سفارش</h4>
      {!ord.items?.length && <p>قلمی برای این سفارش ثبت نشده است.</p>}
      {ord.items?.map((item, index) => (
        <div className="supply-between" key={item.orderItemId || `${item.productId}:${item.variantId || ''}:${index}`}>
          <SupplierOrderItemIdentity item={item} showQuantity={false} />
          <span>{fa(item.wholesaleCost)} × {fa(item.quantity)} = {fa(item.lineTotal)} تومان</span>
        </div>
      ))}
      <div className="supply-between">
        <strong>جمع کالاهای شما</strong>
        <strong>{fa(ord.itemsTotal)} تومان</strong>
      </div>
      {ord.trackingNumber && <p>کد رهگیری <bdi dir="ltr">{ord.trackingNumber}</bdi></p>}
      <ContextSupportButton role="supplier" kind="order" referenceId={ord.orderId} />
    </article>
  );
  const renderDirect = (ord: SupplierOrder) => {
    const { text: chipText, Icon: ChipIcon } = directOrderChip(ord.status);
    const secondary = !!selectedOrder || !!confirmOrderAction;
    return <article key={ord.id} className="supply-order supplier-columns supplier-direct">
      <section className="supplier-card supply-form">
      <div className="supply-between order-heading">
        <h3>سفارش <bdi dir="ltr">{ord.orderNumber}</bdi></h3>
        <span className="supply-tag"><ChipIcon size={16} strokeWidth={1.5} aria-hidden />{chipText}</span>
      </div>
      <div className="supply-between merchant-meta">
        <span>{['ارسال توسط من', orderDate(ord.createdAt)].filter(Boolean).join(' · ')}</span>
        {Number.isFinite(ord.itemCount) && <span>{fa(ord.itemCount)} عدد</span>}
      </div>
      <DispatchDeadline order={ord} />
      <section className="supplier-order-lines">
        <h4>اقلام سفارش</h4>
        <SupplierOrderLines items={ord.items} />
        {!!ord.items?.length && ord.items.every(item => Number.isFinite(item.lineTotal)) &&
          <div className="supply-between supply-rule"><strong>جمع کالاهای شما</strong><strong>{fa(ord.items.reduce((sum, item) => sum + item.lineTotal!, 0))} تومان</strong></div>}
      </section>
      {isReadyOrder(ord.status) && <SupplierSteps
        labels={['تأیید موجودی', 'بسته‌بندی و ثبت کد رهگیری', 'تحویل واقعی به مأمور حمل']}
        current={ord.status === 'ready' && ord.trackingNumber ? 2 : ord.status === 'processing' || ord.status === 'ready' ? 1 : 0} />}
      <p className="merchant-meta">{(ord.originWarehouses?.length ?? 0) > 1 ? 'انبارهای مبدأ' : 'انبار مبدأ'}{' '}
        <strong>{ord.originWarehouses?.map(warehouse => warehouse.name).join('، ') || 'ثبت‌نشده'}</strong>
      </p>
      {ord.shippingFare != null && <div className="supply-between"><span>هزینهٔ ارسال این مرسوله</span><strong>{fa(ord.shippingFare)} تومان</strong></div>}
      {ord.trackingNumber && <div className="supply-between">
        <span>{ord.carrier ? ord.carrier + ' · ' : ''}کد رهگیری <bdi dir="ltr">{ord.trackingNumber}</bdi></span>
        {ord.carrier === 'tapin-tipax' && <PanelAction secondary pending={labelShipmentId === ord.id}
          reason={labelShipmentId && labelShipmentId !== ord.id ? 'در حال دریافت برچسب سفارش دیگر…' : undefined}
          onClick={() => void downloadTapinLabel(ord.id, ord.trackingNumber || '')}>دانلود برچسب تاپین</PanelAction>}
      </div>}
      {labelIssue?.shipmentId === ord.id && selectedOrder?.id !== ord.id && <p role="alert">{labelIssue.message}</p>}
      {isReadyOrder(ord.status) && <div className="supply-between order-actions">
        <div className="merchant-line">
          {(ord.status === 'pending' || ord.status === 'stock_issue') && <>
            <PanelAction secondary={secondary} pending={acceptingId === ord.id}
              disabled={!!acceptingId} title={waitingForShipping} onClick={() => void handleAcceptOrder(ord)}>
              <CheckCircle2 size={16} strokeWidth={1.5} aria-hidden />تأیید موجودی
            </PanelAction>
            {ord.status === 'pending' && <button type="button" disabled={!!acceptingId} title={waitingForShipping}
              onClick={() => setConfirmOrderAction({ order: ord, action: 'shortage' })}>گزارش مغایرت موجودی</button>}
          </>}
          {ord.status === 'ready' && ord.trackingNumber && <PanelAction secondary={secondary}
            disabled={!!acceptingId} title={waitingForShipping} onClick={() => setConfirmOrderAction({ order: ord, action: 'handover' })}>ثبت تحویل به مامور حمل</PanelAction>}
          {ord.status === 'processing' && <PanelAction secondary={secondary} disabled={acceptingId === ord.id} title={waitingForShipping}
            onClick={() => openShipping(ord)}><Send size={16} strokeWidth={1.5} aria-hidden />
            {ord.tapin === 'unresolved' ? 'پیگیری ثبت در تاپین' : 'ثبت کد رهگیری'}
          </PanelAction>}
        </div>
        {ord.status === 'ready' && !ord.trackingNumber && <span role="status">کد رهگیری این مرسوله هنوز ثبت نشده است.</span>}
        {ord.tapin === 'unresolved' && <span role="status">نتیجهٔ ثبت در تاپین هنوز مشخص نیست.</span>}
      </div>}
      {acceptIssue?.orderId === ord.id && <p role="alert">{acceptIssue.message}</p>}
      </section>
      <section className="merchant-stack">
        <div className="supplier-card supply-form">
          <h4>گیرنده و نشانی ارسال</h4>
          <p>{ord.customerName || 'نام گیرنده ثبت نشده است'}</p>
          {ord.customerPhone && <p>تلفن <bdi dir="ltr">{ord.customerPhone}</bdi></p>}
          <p>{[ord.shippingAddress?.province, ord.shippingAddress?.city, ord.shippingAddress?.address].filter(Boolean).join('، ') || 'نشانی در دسترس نیست'}</p>
          {ord.shippingAddress?.postalCode && <p>کد پستی <bdi dir="ltr">{ord.shippingAddress.postalCode}</bdi></p>}
        </div>
      <div className="merchant-line supply-tools supplier-card">
        {ord.status !== 'awaiting_payment' && ord.status !== 'cancelled' && <OrderSalesInvoiceButton order={ord} label="فاکتور" items={(ord.items ?? []).map(item => ({
          orderItemId: item.orderItemId, productTitle: item.productTitle, variantName: item.variantName,
          variantSpnc: item.variantSpnc, quantity: item.quantity, unitPrice: item.saleUnitPrice,
        }))} />}
        <button type="button" onClick={() => void toggleAddons(ord)} aria-expanded={expandedOrderId === ord.id} className="merchant-line">
          محصولات مکمل <ChevronDown size={16} strokeWidth={1.5} aria-hidden />
        </button>
        <details className="supply-detail">
          <summary>پشتیبانی</summary>
          <div className="merchant-line">
            <ContextSupportButton role="supplier" kind="order" referenceId={ord.orderId} />
            <ContextSupportButton role="supplier" kind="shipment" referenceType="direct_shipment" referenceId={ord.id} />
          </div>
        </details>
      </div>
      {expandedOrderId === ord.id && (
        loadingAddonId === ord.id ? <PanelLoading rows={1} label="دریافت محصولات مکمل" />
          : addonFailure === ord.id ? <PanelIssue retry={() => void toggleAddons(ord, true)}>محصولات مکمل دریافت نشد.</PanelIssue>
            : !addonsByOrder[ord.id]?.addons.length ? <div className="supply-between">
              <p role="status">برای این سفارش محصول مکمل انتخاب نشده است.</p>
              <button type="button" onClick={() => setExpandedOrderId(null)}>بازگشت به سفارش</button>
            </div> : <>
              {addonsByOrder[ord.id].addons.map((addon, addonIdx) => (
                <div key={addonIdx} className="supply-between">
                  <span>{addon.title} · {addon.productTitle}</span>
                  <span>{fa(addon.feePerUnit)} × {fa(addon.quantity)} = {fa(addon.total)} تومان</span>
                </div>
              ))}
              <div className="supply-between">
                <strong>جمع محصولات مکمل تو</strong>
                <strong>{fa(addonsByOrder[ord.id].total)} تومان</strong>
              </div>
            </>
      )}
      <p className="supplier-notice">ثبت کد رهگیری و تحویل بسته دو مرحله جدا هستند. پس از تحویل واقعی، آن را اینجا ثبت کنید.</p>
      </section>
    </article>;
  };
  const detailLoading = location.warehouse ? warehouseLoading || (!warehouseLoaded && !warehouseError) : loading;
  const detailError = location.warehouse ? warehouseError : loadError;
  return (
    <div className="merchant-stack supply-dispatch">
      {location.id ? <div className="order-detail supply-form">
        <div className="supply-between">
          {directDetail && isReadyOrder(directDetail.status) && <h2>آماده‌سازی سفارش</h2>}
          <button type="button" className="merchant-line order-back" onClick={closeOrder}>
            <ArrowRight size={20} strokeWidth={1.5} aria-hidden />بازگشت به سفارش‌ها
          </button>
        </div>
        {directDetail ? renderDirect(directDetail) : warehouseDetail ? renderWarehouse(warehouseDetail)
          : detailLoading || detailError ? <SupplierResourceState loading={detailLoading} error={detailError}
              retry={() => location.warehouse ? void fetchWarehouseOrders() : void fetchSupplierOrders()} />
          : <SupplierEmptyState title="سفارش در این فهرست پیدا نشد." description="برای پیدا کردن سفارش، شمارهٔ آن را در فهرست جست‌وجو کن."
              action={<PanelAction onClick={closeOrder}>نمایش فهرست</PanelAction>} />}
      </div> : <>
      <SupplierSectionHeading title="پیگیری سفارش‌ها" action={orderStatus && <span className="merchant-meta">{orderStatus}</span>}
        help="در ارسال مستقیم، موجودی سفارش را تأیید کن. پس از بسته‌بندی، کد رهگیری و سپس تحویل واقعی بسته را ثبت کن. سفارش‌های انبار مرکزی با انبار است و مبلغ‌ها براساس قیمت پایهٔ کالاهایت نمایش داده می‌شود." />
      <div role="group" aria-label="مسیر ارسال سفارش" className="merchant-tabs">
        <button type="button" aria-pressed={ordersView === 'direct'} onClick={() => setOrdersView('direct')}>ارسال توسط من</button>
        <button type="button" aria-pressed={ordersView === 'warehouse'} onClick={() => setOrdersView('warehouse')}>ارسال از انبار مرکزی</button>
      </div>
      {ordersView === 'warehouse' ? (
        <>
          <label className="supply-field">
            وضعیت سفارش‌های انبار مرکزی
            <select value={warehouseWork} onChange={event => {
              const work = event.target.value;
              setWarehouseWork(work);
              void fetchWarehouseOrders(1, work);
            }}>
              {ORDER_FILTERS.filter(filter => ['all', 'incoming', 'packing', 'dispatch', 'shipped'].includes(filter.id)).map(filter => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
            </select>
          </label>
          <SupplierResourceState loading={warehouseLoading} label="دریافت سفارش‌های انبار مرکزی" media error={warehouseError} retry={() => fetchWarehouseOrders()} />
          {warehouseLoaded && !warehouseLoading && !warehouseError && (warehouseTotal === 0 ? (
            <SupplierEmptyState title={warehouseWork === 'all' ? 'هنوز سفارشی از انبار مرکزی ثبت نشده است.' : 'سفارشی در این وضعیت وجود ندارد.'}
              description="سفارش‌های پرداخت‌شدهٔ کالاهای انبار مرکزی اینجا نمایش داده می‌شوند."
              action={<PanelAction onClick={() => { setWarehouseWork('all'); void fetchWarehouseOrders(1, 'all'); }}>
                {warehouseWork === 'all' ? 'بررسی دوباره' : 'همهٔ سفارش‌های انبار مرکزی'}
              </PanelAction>} />
          ) : (
            <div className="supply-rows orders-register">
              {warehouseOrders.map(ord => <OrderRow key={ord.orderId} order={ord} open={() => openOrder(ord)} />)}
            </div>
          ))}
          {warehouseLoaded && (warehousePage > 1 || warehouseTotal > warehousePageSize) && (
            <nav aria-label="صفحه‌های سفارش انبار مرکزی" className="supply-between">
              <button type="button" title={warehouseLoading ? 'در حال دریافت سفارش‌ها' : warehousePage === 1 ? 'اولین صفحه' : undefined}
                disabled={warehouseLoading || warehousePage <= 1} onClick={() => void fetchWarehouseOrders(warehousePage - 1)}>صفحه قبل</button>
              <span role="status">صفحهٔ {fa(warehousePage)}</span>
              <button type="button" title={warehouseLoading ? 'در حال دریافت سفارش‌ها' : warehousePage * warehousePageSize >= warehouseTotal ? 'آخرین صفحه' : undefined}
                disabled={warehouseLoading || warehousePage * warehousePageSize >= warehouseTotal} onClick={() => void fetchWarehouseOrders(warehousePage + 1)}>صفحه بعد</button>
            </nav>
          )}
        </>
      ) : (
        <>
          <div className="supply-filters order-filters">
            <label className="supply-field">
              <span className="sr-only">جستجوی سفارش‌ها</span>
              <input id="supplier-orders-search" type="search" aria-label="جستجوی سفارش‌ها" maxLength={100}
                value={searchQuery} onChange={e => setSearchQuery(inputDigits(e.target.value))}
                placeholder="جستجوی شماره، رهگیری یا نام خریدار" />
            </label>
            <div className="supply-field">
              <label htmlFor="supplier-orders-origin">انبار مبدأ سفارش</label>
              <select id="supplier-orders-origin" value={originWarehouseId} onChange={event => setOriginWarehouseId(event.target.value)}>
                <option value="">همهٔ انبارها</option>
                {originWarehouses.map(warehouse => (
                  <option key={warehouse.id} value={warehouse.id}>{warehouse.name}{warehouse.isActive ? '' : ' (غیرفعال)'}</option>
                ))}
                <option value="unassigned">مبدأ ثبت‌نشده</option>
              </select>
            </div>
            <div role="group" aria-label="وضعیت سفارش" className="supply-field">
              <span>وضعیت سفارش</span>
              <button type="button" aria-pressed="true" aria-expanded={showFilters}
                onClick={() => setShowFilters(open => !open)} className="supply-select">
                {ORDER_FILTERS.find(filter => filter.id === filterStatus)?.label} <ChevronDown size={16} strokeWidth={1.5} aria-hidden />
              </button>
            </div>
          </div>
          {backendOrders.length > 0 && (searchQuery || originWarehouseId || filterStatus !== 'all') &&
            <button type="button" className="order-reset" onClick={resetFilters}>پاک کردن فیلترها</button>}
          {showFilters && <div className="merchant-tabs supply-options" role="group" aria-label="انتخاب وضعیت">
            {ORDER_FILTERS.map(({ id, label }) => <button key={id} type="button" aria-pressed={filterStatus === id}
              onClick={() => { setFilterStatus(id); setShowFilters(false); }}>{label}</button>)}
          </div>}
          {originWarehouseState === 'loading' && <PanelLoading rows={1} label="دریافت فهرست انبارها" />}
          {originWarehouseState === 'error' && <PanelIssue retry={() => {
            setOriginWarehouseState('loading');
            setOriginWarehouseRetry(attempt => attempt + 1);
          }}>فهرست انبارها دریافت نشد.</PanelIssue>}
          {filterStatus === 'overdue' && <p className="merchant-meta">موعد ارسال بعضی سفارش‌های قدیمی بر اساس زمان آماده‌سازی کالا برآورد شده است.</p>}
          <SupplierResourceState loading={loading} label="در حال دریافت سفارش‌ها…" media error={loadError}
            retry={() => void fetchSupplierOrders()} />
          {!loading && !loadError && backendOrders.length === 0 ? (
            filterStatus === 'all' && !search && !originWarehouseId ? (
              <SupplierEmptyState title="هنوز سفارش ارسال مستقیم نداری." description="سفارش‌های ارسالی از انبار خودت اینجا می‌آیند."
                action={<PanelAction onClick={() => void fetchSupplierOrders()}>بررسی دوباره</PanelAction>} />
            ) : (
              <SupplierEmptyState title={search ? 'سفارشی با این جستجو پیدا نشد.' : originWarehouseId ? 'سفارشی برای مبدأ انتخاب‌شده با این فیلتر پیدا نشد.' : 'سفارشی در این وضعیت نیست.'}
                description="برای دیدن همهٔ سفارش‌ها، انتخاب‌ها و جستجو را پاک کن."
                action={<PanelAction onClick={resetFilters}>پاک کردن فیلترها و دیدن همه سفارش‌ها</PanelAction>} />
            )
          ) : (
            <div className="supply-rows orders-register direct-register">
              <div className="register-head" aria-hidden="true"><span>سفارش و خریدار</span><span>انبار و کرایه</span><span>وضعیت</span><span>مهلت ارسال</span></div>
              {backendOrders.map(ord => <OrderRow key={ord.id} order={ord} open={() => openOrder(ord)} />)}
            </div>
          )}
          {!loadError && ordersHasMore && <div>
            <PanelAction secondary pending={loading} onClick={() => void fetchSupplierOrders(ordersNextCursor)}>نمایش سفارش‌های بیشتر</PanelAction>
          </div>}
        </>
      )}
      </>}
      {confirmOrderAction && (
        <SupplierDialog titleId="supplier-confirm-order-action" onDismiss={acceptingId ? undefined : () => setConfirmOrderAction(null)}>
          <div className="merchant-stack">
            <h3 id="supplier-confirm-order-action" className="font-bold">{confirmOrderAction.action === 'shortage' ? 'ثبت مغایرت موجودی' : 'تأیید تحویل مرسوله'}</h3>
            <p className="text-sm leading-7">{confirmOrderAction.action === 'shortage' ? 'مغایرت این سفارش برای بررسی پلتفرم ثبت می‌شود. پس از اصلاح، موجودی را تأیید کن.' : 'تأیید می‌کنی که مرسوله را به مامور شرکت حمل تحویل داده‌ای؟'}</p>
            {acceptIssue?.orderId === confirmOrderAction.order.id && <p role="alert" className="text-sm text-rose-800">{acceptIssue.message}</p>}
            <div className="flex flex-wrap gap-2">
              <PanelAction pending={!!acceptingId} onClick={() => void handleAcceptOrder(confirmOrderAction.order, confirmOrderAction.action)}>تأیید و ثبت</PanelAction>
              <PanelAction secondary disabled={!!acceptingId} title={waitingForShipping} onClick={() => setConfirmOrderAction(null)}>انصراف</PanelAction>
            </div>
          </div>
        </SupplierDialog>
      )}
      {selectedOrder && (
        <SupplierDialog titleId="supplier-shipping-dialog-title" onDismiss={submittingShipping ? undefined : () => setSelectedOrder(null)}>
          <div className="merchant-stack">
            <div className="supply-between">
              <div className="merchant-line">
                <h3 id="supplier-shipping-dialog-title" className="text-sm font-bold">{shippingIssue?.blocked || tapinTracking ? 'وضعیت ارسال سفارش' : 'ثبت کد رهگیری سفارش'} <bdi dir="ltr">{selectedOrder.orderNumber}</bdi></h3>
                <HelpExplainer title="ثبت ارسال سفارش" text="کد رهگیری را از شرکت حمل بگیر یا با اتصال تأییدشدهٔ تاپین ثبت کن. برای بسته با ابعاد ثبت‌شده، جعبه متناسب با ابعاد انتخاب می‌شود. در غیر این صورت جعبهٔ پیش‌فرض به کار می‌رود. تحویل واقعی بسته به مأمور حمل را جداگانه ثبت کن." />
              </div>
              <button
                type="button"
                disabled={submittingShipping} title={submittingShipping ? 'در حال ثبت ارسال…' : undefined}
                aria-label="بستن فرم ثبت ارسال"
                onClick={() => setSelectedOrder(null)}
                className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
              >
                <X className="w-4 h-4"  strokeWidth={1.5}/>
              </button>
            </div>

            <details className="supply-detail">
              <summary>کالاهای سفارش</summary>
              <SupplierOrderLines items={selectedOrder.items} />
            </details>

            {shippingIssue && (
              <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm leading-6 text-rose-800">
                <div role="alert">
                  <p>{shippingIssue.message}</p>
                  {shippingIssue.tracking && <p>کد رهگیری تاپین <bdi dir="ltr" className="font-bold">{shippingIssue.tracking}</bdi></p>}
                </div>
                {shippingIssue.blocked && <div className="flex flex-wrap gap-2">
                  <PanelAction pending={submittingShipping} onClick={() => void checkShippingStatus(selectedOrder)}>بررسی وضعیت مرسوله</PanelAction>
                  <ContextSupportButton role="supplier" kind="shipment" referenceType="direct_shipment" referenceId={selectedOrder.id} />
                </div>}
              </div>
            )}
            <form onSubmit={handleConfirmShipping} className="supply-form">
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'saved' && (
                <div role="group" aria-label="شیوهٔ ثبت ارسال" className="merchant-tabs">
                  <button type="button" disabled={submittingShipping} title={submittingShipping ? 'در حال ثبت ارسال…' : undefined} aria-pressed={shipMode === 'manual'}
                    onClick={() => { setShipMode('manual'); setShippingIssue(null); }}>ثبت دستی</button>
                  <button type="button" disabled={submittingShipping} title={submittingShipping ? 'در حال ثبت ارسال…' : undefined} aria-pressed={shipMode === 'tapin'}
                    onClick={() => { setShipMode('tapin'); setShippingIssue(null); }}>ثبت ارسال با تاپین</button>
                </div>
              )}
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'saved' && !isTapinCheckReady(tapinCheck) && (
                <div className="supply-form">
                  {shipMode === 'tapin' && (
                    <div>
                      <label htmlFor="supplier-shipping-tapin-service-pending" className="mb-1 block text-sm font-bold text-slate-700">
                        سرویس تاپین
                      </label>
                      <select
                        id="supplier-shipping-tapin-service-pending"
                        value={tapinService}
                        disabled={checkingTapin || submittingShipping} title={checkingTapin || submittingShipping ? 'در حال بررسی سرویس…' : undefined}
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
                  {tapinCheck && <p role="alert">{tapinCheck.message} می‌توانی کد رهگیری را دستی ثبت کنی.</p>}
                  <PanelAction secondary={shipMode !== 'tapin'} pending={checkingTapin}
                    disabled={submittingShipping} title={submittingShipping ? 'در حال ثبت ارسال…' : undefined} onClick={() => void checkTapin()}>
                    {tapinCheck ? 'بررسی دوباره اتصال تاپین' : 'بررسی اتصال تاپین'}
                  </PanelAction>
                </div>
              )}
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'missing' && (
                <p className="text-xs leading-6 text-slate-600">
                  برای ثبت خودکار مرسوله، اتصال تاپین انبار مبدأ را در «انبارهای من» تکمیل کنید.
                </p>
              )}
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'loading' && <PanelLoading rows={1} label="دریافت وضعیت تاپین" />}
              {!shippingIssue?.blocked && !tapinTracking && tapinSettings === 'error' && <PanelIssue retry={retrySettings}>تنظیمات تاپین دریافت نشد. ثبت دستی در دسترس است.</PanelIssue>}

              {tapinTracking && (
                <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                  <p role="status">کد رهگیری تاپین: <bdi dir="ltr" className="break-all font-bold">{tapinTracking}</bdi></p>
                  {tapinService === 'tipax' ? (
                    <PanelAction pending={!!labelShipmentId} onClick={() => void downloadTapinLabel(selectedOrder.id, tapinTracking)}>
                      <Printer aria-hidden size={16} />دانلود برچسب
                    </PanelAction>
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
                      disabled={submittingShipping} title={submittingShipping ? 'در حال ثبت ارسال…' : undefined}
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

                  </div>

                  <div>
                    <label htmlFor="supplier-shipping-tapin-box" className="mb-1 block text-sm font-bold text-slate-700">
                      جعبهٔ مرسوله
                    </label>
                    <select
                      id="supplier-shipping-tapin-box"
                      value={tapinBoxId}
                      disabled={submittingShipping || (tapinService === 'post' && postTapinBoxesLoading)}
                      title={submittingShipping ? 'در حال ثبت ارسال…' : postTapinBoxesLoading ? 'دریافت جعبه‌ها…' : undefined}
                      onChange={(e) => setTapinBoxId(e.target.value)}
                      className={shippingFieldClass}
                    >
                      <option value="">انتخاب خودکار جعبه</option>
                      {visibleTapinBoxes.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title} ({fa(b.lengthCm)}×{fa(b.widthCm)}×{fa(b.heightCm)} سانتی‌متر){b.id === visibleTapinDefaultBoxId ? ' — پیش‌فرض' : ''}
                        </option>
                      ))}
                    </select>
                    {tapinService === 'post' && postTapinBoxesLoading && <PanelLoading rows={1} label="دریافت جعبه‌های پست از تاپین" />}
                    {tapinService === 'post' && !postTapinBoxesLoading && !postBoxCatalogueReady &&
                      <PanelIssue retry={() => setCatalogueAttempt(attempt => attempt + 1)}>
                        {postTapinBoxesError || 'فهرست جعبه‌های پست خالی است.'}
                      </PanelIssue>}
                    {tapinService === 'tipax' && tipaxBoxesError && <PanelIssue retry={retrySettings}>جعبه‌های تیپاکس دریافت نشد.</PanelIssue>}
                  </div>
                  <p className="merchant-meta">با تأیید، مرسوله در تاپین ثبت می‌شود.</p>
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
                  disabled={submittingShipping} title={submittingShipping ? 'در حال ثبت ارسال…' : undefined}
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
                <input id="supplier-shipping-tracking" type="text" value={trackingNumber} required dir="ltr" disabled={submittingShipping} title={submittingShipping ? 'در حال ثبت ارسال…' : undefined}
                  className={shippingFieldClass} onChange={event => setTrackingNumber(inputDigits(event.target.value))}
                  placeholder="کد دریافتی از شرکت حمل" />
              </div>

              <p className="merchant-meta">پس از تحویل بسته به مأمور حمل، تحویل را جداگانه ثبت کن.</p>
              </>
              )}

              <div className="merchant-line">
                {shippingIssue?.blocked || tapinTracking ? <PanelAction secondary={!!shippingIssue?.blocked || tapinService === 'tipax'}
                  onClick={() => setSelectedOrder(null)}>بستن</PanelAction> : <>
                  <PanelAction type="submit" pending={submittingShipping} reason={shippingBlocked} secondary={!!shippingBlocked}>
                    <Send size={16} strokeWidth={1.5} aria-hidden />{shipMode === 'tapin' ? 'ثبت مرسوله در تاپین' : 'ثبت و ارسال اطلاعات'}
                  </PanelAction>
                  <PanelAction secondary disabled={submittingShipping} title={submittingShipping ? 'در حال ثبت ارسال…' : undefined} onClick={() => setSelectedOrder(null)}>انصراف</PanelAction>
                </>}
              </div>
            </form>
          </div>
        </SupplierDialog>
      )}
    </div>
  );
};
