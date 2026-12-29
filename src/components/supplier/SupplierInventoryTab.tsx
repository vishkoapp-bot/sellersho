import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading, SupplyDialogTitle } from './SupplierPanel';
import { MerchantImage, fa, faText, inputDigits, PanelAction, PanelLoading } from '../common/MerchantUI';
import { SupplierDialog } from './SupplierDialog';
import { ContextSupportButton } from '../support/ContextSupportButton';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { isAmendment, pendingAmendmentMessage, supplierApi, SupplierProductDto, SupplierReturnRequestDto, SupplierInventoryLocationDto, SupplierProductVariantDto, type SupplierStockShareDto } from '../../services/supplierApi';
import { useSupplierResource } from './useSupplierResource';

import { SupplierSKUSelect, useSupplierVariants } from './SupplierSKUSelect';
import { supplierInventoryLabel, supplierReturnAttemptScope, supplierReturnQuantity } from '../../utils/supplierSkuInventory';

import { API_ERROR_MESSAGE_FA, ApiError } from '../../services/apiClient';
import { extractSpncxErrorCode } from '../../services/spncxAdminApi';
import { unitsApi, type ListUnitsParams, type ListUnitsResponse } from '../../services/unitsApi';
import { UNIT_STATUS_LABELS } from '../../utils/unitStatus';
import { SupplierStorageAging } from './SupplierStorageAging';
import { RetiredPrintedCodesPanel } from './RetiredPrintedCodesPanel';

export { RetiredPrintedCodesPanel } from './RetiredPrintedCodesPanel';

// FIX 42: rebuilt to the live bundle SupplierDashboardView-MERGED.js (Zl component).
// Divergences fixed vs the previous candidate tab: wrong h2 (it even said
// "canonical"), missing help box, missing central stock-share box, wrong
// search placeholder, missing empty states, wrong grid labels (live:
// آماده فروش / کنار گذاشته برای سفارش / درخواست برگشت / در حال بررسی
// کیفیت / در راه انبار / هنوز شمرده نشده), raw English statuses in location
// lines (live maps them through Xl) and wrong unreconciled note, a dead
// "adjustment legacy" button (it set state but rendered no form at all),
// wrong returns section (live: «برگرداندن‌هایی که خواسته‌ای» with Persian
// quantities and Yl status labels, no id), and a wrong return modal
// (live: «برگرداندن کالا: …» with labeled fields, «خودم می‌آیم تحویل
// می‌گیرم» / «با پست برمی‌گردد» options, and its own validation/toast
// strings).
// NOTE: live's number inputs use its __sepF/__sepW Persian formatting;
// the small helpers below reproduce it (Persian digits + ٬ separators).
//
// REDESIGN (Nov 13, 2026, ITEM 4): the tab was a flat list of grey
// 10px spans — a zero-sellable product looked identical to a healthy one,
// the edit form pushed the list down, search matched titles only, and the
// returns summary sat below the whole list. The redesign keeps every
// API call, payload, toast string and validation message, and only
// restructures the presentation: a status pill + hero sellable figure per
// card, per-variant stock rows from the already-loaded locations, the edit
// form moved into the same fixed-modal pattern as the return form,
// sticky search + status filter chips with counts, and the returns summary
// above the list. Decisions that tests must pin live in pure exported
// helpers below; the presentational SupplierInventoryView takes all data
// as props so it renders under renderToStaticMarkup (the container's
// useToast/useSupplierResource hooks cannot run in that harness).
const STATUS_LABELS: Record<string, string> = {
  physical: 'ثبت فیزیکی',
  sellable: 'آماده فروش',
  sales_reserved: 'کنار گذاشته برای سفارش',
  return_requested: 'درخواست برگشت',
  quarantine: 'در حال بررسی کیفیت',
  qc_accepted: 'کنترل کیفیت تأیید شد',
  inbound_reserved: 'رزرو برای محموله',
  in_transit: 'در راه انبار',
  damaged: 'آسیب‌دیده',
  sold: 'فروخته‌شده',
  unreconciled: 'در انتظار تطبیق',
};

const RETURN_STATUS_LABELS: Record<string, string> = {
  requested: 'ثبت شده',
  pending: 'ثبت شده',
  approved: 'قبول شد',
  rejected: 'رد شد',
  completed: 'انجام شد',
};

// --- Pure helpers (exported for SupplierInventoryTab.test.tsx) -------------

// No platform-wide low-stock threshold exists in code (SupplierOverviewTab
// only sorts products by stock), so the tab defines its own: sellable <= 5
// is "low". This is a display threshold only — nothing is sent to the server.
export const LOW_STOCK_THRESHOLD = 5;
export type StockStatus = 'in' | 'low' | 'out';
export const STOCK_STATUS_LABEL: Record<StockStatus, string> = { in: 'موجود', low: 'کم', out: 'ناموجود' };
export const STOCK_STATUS_PILL: Record<StockStatus, string> = {
  in: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  low: 'bg-amber-50 text-amber-700 border-amber-200',
  out: 'bg-rose-50 text-rose-700 border-rose-200',
};
export const stockStatus = (sellable: number): StockStatus =>
  sellable <= 0 ? 'out' : sellable <= LOW_STOCK_THRESHOLD ? 'low' : 'in';

// Sellable total for a product — the same sum the old six-span grid showed
// (all owners, status === 'sellable'), so the hero figure and the pill
// never disagree with the breakdown underneath.
export const sellableOf = (locations: SupplierInventoryLocationDto[], productId: string): number =>
  locations
    .filter(location => location.productId === productId && location.status === 'sellable')
    .reduce((sum, location) => sum + Math.max(0, location.quantity), 0);

export interface VariantSellableRow { variantId: string; label: string; sellable: number; }

// Per-variant sellable rows, derived from the already-loaded inventory
// locations (variantName/variantSpnc ride on the location rows) — no extra
// fetch. Variants with no warehouse location yet simply have no row; their
// stock is still editable through the edit form's variant picker.
export const variantSellableRows = (locations: SupplierInventoryLocationDto[], productId: string): VariantSellableRow[] => {
  const byVariant = new Map<string, VariantSellableRow>();
  for (const location of locations) {
    if (location.productId !== productId || !location.variantId) continue;
    const row = byVariant.get(location.variantId) || { variantId: location.variantId, label: supplierInventoryLabel(location), sellable: 0 };
    if (location.status === 'sellable') row.sellable += Math.max(0, location.quantity);
    byVariant.set(location.variantId, row);
  }
  return [...byVariant.values()];
};

export type InventoryStatusFilter = 'all' | StockStatus;

// Search matches title, product id (SKU), category, and variant labels —
// variant names/SPNCs from the locations, plus any variant rows already
// loaded for the edit/return forms (passed in by the container).
export const filterInventoryItems = (
  items: SupplierProductDto[],
  query: string,
  status: InventoryStatusFilter,
  locations: SupplierInventoryLocationDto[],
  variantLabelsByProduct: Record<string, string[]> = {},
): SupplierProductDto[] => {
  const q = inputDigits(query.trim()).toLowerCase();
  return items.filter(item => {
    if (status !== 'all' && stockStatus(sellableOf(locations, item.id)) !== status) return false;
    if (!q) return true;
    const haystacks = [
      item.title, item.id, item.slug, item.categorySlug,
      ...(variantLabelsByProduct[item.id] || []),
      ...locations.filter(location => location.productId === item.id)
        .flatMap(location => [location.variantName || '', location.variantSpnc || '']),
    ];
    return haystacks.some(text => inputDigits(text || '').toLowerCase().includes(q));
  });
};

export const countByStockStatus = (
  items: SupplierProductDto[],
  locations: SupplierInventoryLocationDto[],
): Record<InventoryStatusFilter, number> => {
  const counts: Record<InventoryStatusFilter, number> = { all: items.length, in: 0, low: 0, out: 0 };
  for (const item of items) counts[stockStatus(sellableOf(locations, item.id))] += 1;
  return counts;
};

export const formatNumber = (digits: string): string => faText(inputDigits(digits).replace(/\B(?=(\d{3})+(?!\d))/g, '٬'));
export const parseDigits = (value: string): string => inputDigits(value).replace(/[^0-9]/g, '');

// The stock the edit form opens pre-filled with for a variant — the
// variant row's own stock, not the location-derived sellable figure (the
// two can differ: sellable is what is allocated in a warehouse).
export const variantPrefillStock = (rows: SupplierProductVariantDto[], variantId: string): string => {
  const row = rows.find(candidate => candidate.id === variantId);
  return row ? String(row.stock ?? '') : '';
};

export const formatReturnDate = (iso: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleDateString('fa-IR');
  } catch {
    return iso.slice(0, 10);
  }
};

export interface StockAdjustResponse {
  product_id: string;
  variant_id: string | null;
  previous_stock: number;
  stock: number;
  delta: number;
  retired_codes: string[];
  retired_printed_codes: string[];
  coverage_gap: Record<string, unknown> | null;
}

export function retiredPrintedCodesOf(response: unknown): string[] {
  if (!response || typeof response !== 'object' || !('retired_printed_codes' in response)) return [];
  const codes = response.retired_printed_codes;
  return Array.isArray(codes) ? codes.filter((code): code is string => typeof code === 'string') : [];
}

export function stockAdjustmentErrorMessage(cause: unknown, fallback: string): string {
  const code = extractSpncxErrorCode(cause);
  if (cause instanceof ApiError && cause.status === 409 && code === 'stock_below_held') {
    return `${API_ERROR_MESSAGE_FA.stock_below_held} (${code})`;
  }
  if (code) return `${fallback} (${code})`;
  return cause instanceof Error ? cause.message : fallback;
}

// The stock-save contract, extracted so tests can pin the exact
// updateStock payload: absolute total, counted reason and exact SKU when needed.
// The
// component wraps this with the saving flag, toast, and reloads.
export async function saveStockEdit(
  api: Pick<typeof supplierApi, 'updateStock'>,
  product: SupplierProductDto,
  stock: string,
  stockVariantId: string,
  variantRows: SupplierProductVariantDto[],
  reason = '',
): Promise<StockAdjustResponse> {
  const value = Number(stock);
  if (stock.trim() === '' || !Number.isSafeInteger(value) || value < 0 || value > 2147483647) {
    throw new Error('موجودی را با عدد وارد کن (از صفر تا ۲۱۴۷۴۸۳۶۴۷).');
  }
  if (product.schemaVersion === 2 && (!stockVariantId || !variantRows.some(row => row.id === stockVariantId))) {
    throw new Error('تنوع دقیق کالا را انتخاب کنید.');
  }
  if (!reason.trim()) throw new Error('علت اصلاح موجودی را وارد کنید.');
  return await api.updateStock(product.id, value, reason.trim(), product.schemaVersion === 2 ? stockVariantId : undefined) as unknown as StockAdjustResponse;
}

export interface ReturnValidationInput {
  requiresSKU: boolean;
  variantId: string;
  variantIds: string[];
  quantity: number;
  max: number;
  reason: string;
}
export const validateReturnRequest = (input: ReturnValidationInput): string | null => {
  if (input.requiresSKU && (!input.variantId || !input.variantIds.includes(input.variantId))) {
    return 'تنوع دقیق کالای برگشتی را انتخاب کنید.';
  }
  if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0 || input.quantity > input.max || !input.reason.trim()) {
    return 'تعداد را درست وارد کن (از موجودی آماده فروش بیشتر نباشد) و علت برگرداندن را بنویس.';
  }
  return null;
};

// --- Presentational view ---------------------------------------------------

export function loadLotUnits(
  listUnits: (params: ListUnitsParams) => Promise<ListUnitsResponse>,
  balanceId: string,
  cursor?: string,
): Promise<ListUnitsResponse> {
  return listUnits({ balance_id: balanceId, limit: 200, ...(cursor ? { cursor } : {}) });
}

interface LotUnitsDrillDownProps {
  allocation?: SupplierInventoryLocationDto['allocation'];
  balanceId?: string;
  page?: ListUnitsResponse;
  expanded?: boolean;
  loading?: boolean;
  error?: string;
  onToggle?: () => void;
  onLoadMore?: () => void;
}

export function LotUnitsDrillDown({
  allocation, balanceId, page, expanded, loading, error, onToggle, onLoadMore,
}: LotUnitsDrillDownProps) {
  const listId = useId();
  if (allocation === 'unallocated') return <span>بدون واحد سریال‌دار</span>;
  if (!balanceId) return <span>—</span>;
  return (
    <div className="supply-form">
      <button type="button" onClick={onToggle} aria-expanded={!!expanded} aria-controls={listId} className="underline">
        کدهای واحد{page && ` · ${fa(page.units.length)}${page.next_cursor !== null ? '+' : ''} واحد`}
      </button>
      <div id={listId} hidden={!expanded}>
        {expanded && (
          <>
            {error && <p role="alert">{error}</p>}
            {page && page.units.length === 0 && !loading && !error && <SupplierEmptyState title="کدی برای این موجودی پیدا نشد."
              description="برای موجودی سریال‌دار، فهرست کدها را دوباره دریافت کنید." action={<PanelAction secondary onClick={onLoadMore}>به‌روزرسانی</PanelAction>} />}
            {page && page.units.length > 0 && <ul className="supply-rows">
              {page.units.map(unit => (
                <li key={unit.code} className="supply-between">
                  <span dir="ltr" className="font-mono supply-code">{unit.code}</span>
                  <span>{UNIT_STATUS_LABELS[unit.status] || unit.status}</span>
                  <span>{unit.print_count > 0 ? `${fa(unit.print_count)} بار چاپ شده` : 'هنوز چاپ نشده'}</span>
                </li>
              ))}
            </ul>}
            {loading && <PanelLoading rows={2} label="در حال دریافت واحدها…" />}
            {(page?.next_cursor != null || error) && (
              <PanelAction secondary onClick={onLoadMore} pending={loading}>{error ? 'تلاش دوباره' : 'نمایش بیشتر'}</PanelAction>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function InventoryLotUnits({ balanceId }: { balanceId: string }) {
  const [page, setPage] = useState<ListUnitsResponse>();
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const fetchPage = useCallback(async (cursor?: string) => {
    const current = ++request.current;
    setLoading(true);
    setError('');
    try {
      const result = await loadLotUnits(unitsApi.listUnits, balanceId, cursor);
      if (current === request.current) setPage(previous => cursor && previous ? { ...result, units: [...previous.units, ...result.units] } : result);
    } catch (cause) {
      const code = extractSpncxErrorCode(cause);
      if (current === request.current) setError(code ? `دریافت واحدهای این محل انجام نشد. (${code})` : 'دریافت واحدهای این محل انجام نشد.');
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [balanceId]);

  useEffect(() => {
    if (!expanded) return;
    void fetchPage();
    return () => { request.current += 1; };
  }, [expanded, fetchPage]);

  return <LotUnitsDrillDown balanceId={balanceId} page={page} expanded={expanded} loading={loading} error={error}
    onToggle={() => setExpanded(value => !value)} onLoadMore={() => { if (!loading) void fetchPage(page?.next_cursor ?? undefined); }} />;
}

export interface SupplierInventoryEditState {
  product: SupplierProductDto;
  variantId: string;
  stock: string;
  reason: string;
}

export interface SupplierInventoryViewProps {
  warehouseTools?: React.ReactNode;
  onPropose?: () => void;
  items: SupplierProductDto[];
  totalCount: number;
  locations: SupplierInventoryLocationDto[];
  returns: SupplierReturnRequestDto[];
  productsById: Record<string, SupplierProductDto>;
  shareData: SupplierStockShareDto | null;
  loading: boolean;
  error: string;
  retry: () => void;
  query: string;
  onQueryChange: (query: string) => void;
  statusFilter: InventoryStatusFilter;
  onStatusFilterChange: (filter: InventoryStatusFilter) => void;
  statusCounts: Record<InventoryStatusFilter, number>;
  editing: SupplierInventoryEditState | null;
  editVariants: { rows: SupplierProductVariantDto[]; loading: boolean; error: string; reload: () => void };
  saving: boolean;
  onEditVariantChange: (variantId: string) => void;
  onEditStockChange: (stock: string) => void;
  onEditReasonChange: (reason: string) => void;
  onSaveEdit: (event: React.FormEvent) => void;
  onCancelEdit: () => void;
  onProduct?: (id: string) => void;
  onOpenEdit: (product: SupplierProductDto, variantId?: string) => void;
  onOpenReturn: (product: SupplierProductDto) => void;
  returning: SupplierProductDto | null;
  returnVariants: { rows: SupplierProductVariantDto[]; loading: boolean; error: string; reload: () => void };
  returnQuantity: string;
  returnVariantId: string;
  returnMethod: 'supplier_collect' | 'postal';
  returnReason: string;
  returnSaving: boolean;
  onReturnVariantChange: (variantId: string) => void;
  onReturnQuantityChange: (quantity: string) => void;
  onReturnMethodChange: (method: 'supplier_collect' | 'postal') => void;
  onReturnReasonChange: (reason: string) => void;
  onSubmitReturn: (event: React.FormEvent) => void;
  onCancelReturn: () => void;
  // Supplier-owned sellable for the return max-guard (ownerType filter),
  // as opposed to sellableOf, which is the all-owner hero figure.
  returnableOf: (productId: string, variantId?: string, requiresSKU?: boolean) => number;
}

export const SupplierInventoryView: React.FC<SupplierInventoryViewProps> = (props) => {
  const {
    items, totalCount, locations, returns, productsById, shareData,
    loading, error, retry, query, onQueryChange, statusFilter, onStatusFilterChange,
    statusCounts, editing, editVariants, saving, onEditVariantChange, onEditStockChange, onEditReasonChange,
    onSaveEdit, onCancelEdit, onOpenEdit, onProduct, onOpenReturn, returning, returnVariants,
    returnQuantity, returnVariantId, returnMethod, returnReason, returnSaving,
    onReturnVariantChange, onReturnQuantityChange, onReturnMethodChange, onReturnReasonChange,
    onSubmitReturn, onCancelReturn, returnableOf, warehouseTools,
  } = props;
  const grouped = locations.reduce<Record<string, SupplierInventoryLocationDto[]>>((groups, location) => {
    (groups[location.productId] ||= []).push(location);
    return groups;
  }, {});

  const filtered = !!query.trim() || statusFilter !== 'all';
  const reset = () => { onQueryChange(''); onStatusFilterChange('all'); };
  const stockReason = editing?.product.schemaVersion === 2 && (!editing.variantId || editVariants.loading || !!editVariants.error)
    ? 'تنوع دقیق کالا را انتخاب کنید.' : editing && !editing.stock.trim() ? 'موجودی کل را وارد کنید.' :
    editing && !editing.reason.trim() ? 'علت اصلاح موجودی را وارد کنید.' : undefined;
  const returnReasonText = returning && validateReturnRequest({
    requiresSKU: returning.schemaVersion === 2, variantId: returnVariantId, variantIds: returnVariants.rows.map(row => row.id),
    quantity: Number(returnQuantity), max: returnableOf(returning.id, returnVariantId || undefined, returning.schemaVersion === 2), reason: returnReason,
  });
  return (
    <div className="merchant-stack supply-inventory">
      <SupplierSectionHeading title="موجودی آمادهٔ فروش"
        help="موجودی قابل فروش، جمع واحدهای آزاد در انبارهاست. موجودی ۱ تا ۵ واحد کم محسوب می‌شود. برای اصلاح موجودی، دکمهٔ ویرایش همان کالا را بزنید. برای بررسی واحدهای رزروشده، جزئیات وضعیت انبار را ببینید."
        status={loading ? 'در حال دریافت…' : !error && `نمایش ${fa(items.length)} از ${fa(totalCount)} کالا`} />
      <div role="search" aria-label="جستجو و فیلتر موجودی" className="supply-form">
        <div className="stock-search">
          <input id="supplier-inventory-search" className="supply-input" type="search" aria-label="جستجوی موجودی" value={query}
            onChange={event => onQueryChange(inputDigits(event.target.value))} placeholder="جستجوی نام، کد کالا یا تنوع" />
          {filtered && <button type="button" onClick={reset}>پاک کردن</button>}
        </div>
        <div className="stock-filters" role="group" aria-label="فیلتر وضعیت موجودی">
          {(['all', 'in', 'low', 'out'] as InventoryStatusFilter[]).map(filter => (
            <button key={filter} type="button" aria-pressed={statusFilter === filter} onClick={() => onStatusFilterChange(filter)}>
              <span>{filter === 'all' ? 'همه' : STOCK_STATUS_LABEL[filter]}</span>
              <strong>{loading || error ? '—' : fa(statusCounts[filter])}</strong>
            </button>
          ))}
        </div>
      </div>
      <SupplierResourceState loading={loading} error={error} retry={retry} media />
      <details className="supply-detail stock-reports">
        <summary>گزارش انبار و درخواست‌های برگشت{returns.length > 0 && ' · ' + fa(returns.length)}</summary>
        <div className="supply-inventory-tools">
        {!loading && !error && shareData && (
          <details className="supply-detail">
            <summary>سهم انبار مرکزی <span>{shareData.centralStockShare !== null ? `${fa(Math.round(shareData.centralStockShare * 100))}٪` : '· بدون موجودی با محل مشخص'}</span></summary>
            <div className="supply-form">
              <p>{fa(shareData.centralUnits)} واحد آمادهٔ فروش در انبار مرکزی · {fa(shareData.supplierUnits)} واحد در انبارهای شما</p>
              {shareData.unassignedUnits > 0 && <p>{fa(shareData.unassignedUnits)} واحد محل ثبت‌شده ندارد و در این درصد محاسبه نشده است.</p>}
              <p>موجودی انبار مرکزی می‌تواند برای ارسال سریع استفاده شود.</p>
            </div>
          </details>
        )}
        {!loading && !error && returns.length > 0 && (
          <details className="supply-detail">
            <summary>درخواست‌های برگشت <span>({fa(returns.length)})</span></summary>
            <div className="supply-rows">
            {returns.map(item => {
              const product = productsById[item.productId];
              const title = item.productTitle || product?.title || 'کالا';
              return (
                <article key={item.id} className="supply-between">
                  <div>
                    <strong>{title}</strong>
                    <p className="merchant-meta">
                      {item.variantId && <span>{supplierInventoryLabel(item)} · </span>}{fa(item.requestedQuantity)} عدد · {RETURN_STATUS_LABELS[item.status] || item.status}
                      {formatReturnDate(item.createdAt) && <span> · {formatReturnDate(item.createdAt)}</span>}
                    </p>
                  </div>
                  <div className="merchant-links">
                    {product && <a href={`#inventory-${item.productId}`}>مشاهده کالا</a>}
                    <ContextSupportButton role="supplier" kind="return" referenceType="stock_return" referenceId={item.id} />
                  </div>
                </article>
              );
            })}
            </div>
          </details>
        )}
          {warehouseTools}
        </div>
      </details>
      {items.length === 0 && !loading && !error && (
        <SupplierEmptyState title={query.trim() ? 'کالایی با این اسم پیدا نشد' : statusFilter !== 'all' ? 'کالایی با این وضعیت نیست' : 'هنوز کالای تأییدشده‌ای نداری'}
          description={filtered ? 'فیلترها را پاک کنید تا همهٔ کالاها را ببینید.' : 'پس از تأیید کالا، موجودی آن اینجا نمایش داده می‌شود.'}
          action={filtered ? <PanelAction onClick={reset}>پاک کردن فیلترها</PanelAction> :
            props.onPropose ? <PanelAction onClick={props.onPropose}>پیشنهاد کالای جدید</PanelAction> :
              <PanelAction onClick={retry}>بررسی دوبارهٔ موجودی</PanelAction>} />
      )}
      {!loading && !error && items.length > 0 && <div className="supply-rows">
        {items.map(item => {
        const itemLocations = grouped[item.id] || [];
        const sums = itemLocations.reduce<Record<string, number>>((result, location) => {
          result[location.status] = (result[location.status] || 0) + location.quantity;
          return result;
        }, {});
        const sellable = sellableOf(itemLocations, item.id);
        const status = stockStatus(sellable);
        const unreconciled = itemLocations.filter(location => !location.reconciled).reduce((sum, location) => sum + location.quantity, 0);
        const variants = item.schemaVersion === 2 ? variantSellableRows(itemLocations, item.id) : [];
        return (
          <article key={item.id} id={`inventory-${item.id}`} aria-labelledby={`inventory-title-${item.id}`} className="supply-stock">
            <div className="supply-stock-header">
              <div className="supply-photo">
                {item.imageUrl ? <MerchantImage src={item.imageUrl} alt="" loading="lazy" /> : <span>بدون عکس</span>}
              </div>
              <div>
                <h3 id={`inventory-title-${item.id}`}>{item.title}</h3>
                <p className="merchant-meta">{variants.length > 0 && fa(variants.length) + ' تنوع · '}آمادهٔ فروش</p>
              </div>
              <div className="supply-stock-count">
                <strong>{fa(sellable)}</strong>
                <span className={`supply-tag ${STOCK_STATUS_PILL[status]}`}>{STOCK_STATUS_LABEL[status]}</span>
              </div>
            </div>
            <div className="stock-strip">
              <span>رزرو سفارش <b>{fa(sums.sales_reserved || 0)}</b></span>
              <span>در راه انبار <b>{fa(sums.in_transit || 0)}</b></span>
            </div>
            <div className="merchant-line stock-actions">
              <PanelAction secondary disabled={saving} title={saving ? 'در حال ثبت موجودی…' : undefined}
                onClick={() => onProduct ? onProduct(item.id) : onOpenEdit(item)}>{onProduct ? 'ویرایش در صفحهٔ کالا' : 'عوض‌کردن موجودی'}</PanelAction>
              <button type="button" onClick={() => onOpenReturn(item)}>برگرداندن کالا</button>
            </div>
            {item.schemaVersion === 2 && variants.length > 0 && (
              <details open={query.trim() ? true : undefined} className="supply-detail">
                <summary>موجودی تنوع‌ها ({fa(variants.length)})</summary>
                <ul className="supply-rows">
                {variants.map(row => (
                  <li key={row.variantId} className="supply-between">
                    <span>{row.label}</span>
                    <span>آماده فروش: <b>{fa(row.sellable)}</b></span>
                    {!onProduct && <button
                      type="button"
                      aria-label={`تغییر موجودی ${row.label}`}
                      onClick={() => onOpenEdit(item, row.variantId)}
                    >
                      تغییر
                    </button>}
                  </li>
                ))}
                </ul>
              </details>
            )}

            <details className="supply-detail">
              <summary>جزئیات وضعیت انبار</summary>
                <p className="merchant-meta">کد کالا: {item.id}{item.categorySlug ? ` · ${item.categorySlug}` : ''}</p>
                {item.originalPrice > 0 && <p className="merchant-meta">قیمت: {fa(item.originalPrice)} تومان</p>}
              <div className="stock-breakdown">
                <span className="font-bold text-emerald-700">آماده فروش: <b>{fa(sellable)}</b></span>
                <span>کنار گذاشته برای سفارش: <b>{fa(sums.sales_reserved || 0)}</b></span>
                <span>درخواست برگشت: <b>{fa(sums.return_requested || 0)}</b></span>
                <span>در حال بررسی کیفیت: <b>{fa(sums.quarantine || 0)}</b></span>
                <span>در راه انبار: <b>{fa(sums.in_transit || 0)}</b></span>
                <span>هنوز شمرده نشده: <b>{fa(unreconciled)}</b></span>
              </div>
              {itemLocations.map(location => (
                <div key={location.balanceId || JSON.stringify([location.ownerType, location.locationType, location.locationKey, location.status, location.variantId])} className="supply-rule">
                  <p>
                    {supplierInventoryLabel(location)} · {location.warehouseName || (location.locationType === 'in_transit' ? 'در مسیر' : 'انبار مشخص نیست')}
                    {location.binCode && <> · جایگاه <bdi>{location.binCode}</bdi></>}
                    {' · '}{STATUS_LABELS[location.status] || 'وضعیت ثبت‌شده'} · {fa(location.quantity)} عدد
                    {!location.reconciled && ' · در انتظار تطبیق'}
                  </p>
                  {location.allocation !== 'unallocated' && location.balanceId
                    ? <InventoryLotUnits balanceId={location.balanceId} />
                    : <LotUnitsDrillDown allocation={location.allocation} />}
                </div>
              ))}
            </details>
          </article>
        );
        })}
      </div>}
      {editing && (
        <SupplierDialog titleId="supplier-stock-dialog-title" onDismiss={saving ? undefined : onCancelEdit}>
          <SupplyDialogTitle id="supplier-stock-dialog-title" title={`تغییر موجودی ${editing.product.title}`} busy={saving} onClose={onCancelEdit}
            help="مجموع موجودی قابل فروش این مدل در همهٔ انبارها را وارد کنید. برای ثبت اصلاح موجودی، علت تغییر را هم بنویسید." />
          <form onSubmit={onSaveEdit} className="supply-form">
            {editing.product.schemaVersion === 2 && <SupplierSKUSelect product={editing.product} rows={editVariants.rows} selectedId={editing.variantId}
              label="تنوع برای اصلاح موجودی" loading={editVariants.loading} error={editVariants.error} retry={editVariants.reload} disabled={saving}
              onSelect={id => onEditVariantChange(id)} /> }
            <label className="supply-field">موجودی کل قابل فروش (عدد)
              <input inputMode="numeric" dir="ltr" value={formatNumber(editing.stock)}
                onChange={event => onEditStockChange(parseDigits(event.target.value))} />
            </label>
            <label className="supply-field">علت اصلاح موجودی
              <input aria-label="علت اصلاح موجودی" value={editing.reason} onChange={event => onEditReasonChange(event.target.value)} maxLength={500} />
            </label>
            <PanelAction type="submit" pending={saving} reason={stockReason}>ذخیره موجودی</PanelAction>
            <PanelAction secondary disabled={saving} title={saving ? 'در حال ثبت…' : undefined} onClick={onCancelEdit}>انصراف</PanelAction>
          </form>
        </SupplierDialog>
      )}
      {returning && (
        <SupplierDialog titleId="supplier-return-dialog-title" onDismiss={returnSaving ? undefined : onCancelReturn}>
          <SupplyDialogTitle id="supplier-return-dialog-title" title={`برگرداندن ${returning.title}`} onClose={onCancelReturn} busy={returnSaving} />
          <form onSubmit={onSubmitReturn} className="supply-form">
            {returning.schemaVersion === 2 && variantSellableRows(locations, returning.id).length > 0 && (
              <ul className="supply-rows">
                {variantSellableRows(locations, returning.id).map(row => (
                  <li key={row.variantId} className="supply-between">
                    <span>{row.label}</span>
                    <span>آماده برگشت: <b>{fa(returnableOf(returning.id, row.variantId, true))}</b></span>
                  </li>
                ))}
              </ul>
            )}
            {returning.schemaVersion === 2 && <SupplierSKUSelect product={returning} rows={returnVariants.rows} selectedId={returnVariantId}
              label="تنوع کالای برگشتی" loading={returnVariants.loading} error={returnVariants.error} retry={returnVariants.reload} disabled={returnSaving}
              available={id => returnableOf(returning.id, id, true)} onSelect={id => onReturnVariantChange(id)} />}
            <p className="merchant-meta">آماده برگشت: {fa(returnableOf(returning.id, returnVariantId || undefined, returning.schemaVersion === 2))} عدد</p>
            <label className="supply-field">چند عدد برمی‌گردد؟
              <input aria-label="تعداد برگشتی" dir="ltr" inputMode="numeric" value={formatNumber(returnQuantity)}
                onChange={event => onReturnQuantityChange(parseDigits(event.target.value))} />
            </label>
            <label className="supply-field">چطور برمی‌گردد؟
              <select value={returnMethod} onChange={event => onReturnMethodChange(event.target.value as 'supplier_collect' | 'postal')}>
                <option value="supplier_collect">خودم می‌آیم تحویل می‌گیرم</option>
                <option value="postal">با پست برمی‌گردد</option>
              </select>
            </label>
            <label className="supply-field">چرا برمی‌گردد؟
              <textarea aria-label="علت برگرداندن" value={returnReason} onChange={event => onReturnReasonChange(event.target.value)} />
            </label>
            <PanelAction type="submit" pending={returnSaving}
              reason={returning.schemaVersion === 2 && (returnVariants.loading || !!returnVariants.error) ?
                'ابتدا فهرست تنوع‌ها را دریافت کنید.' : returnReasonText ?? undefined}>ثبت برگرداندن</PanelAction>
            <PanelAction secondary disabled={returnSaving} title={returnSaving ? 'در حال ثبت…' : undefined} onClick={onCancelReturn}>انصراف</PanelAction>
          </form>
        </SupplierDialog>
      )}
    </div>
  );
};

// --- Container: data + state, unchanged API surface -------------------------

export const SupplierInventoryTab: React.FC<{ onPropose?: () => void; onProduct?: (id: string) => void }> = ({ onPropose, onProduct }) => {
  const { success, error } = useToast();
  const resource = useSupplierResource(supplierApi.getProducts);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<InventoryStatusFilter>('all');
  const [editing, setEditing] = useState<SupplierProductDto | null>(null);
  const [stock, setStock] = useState('');
  const [stockReason, setStockReason] = useState('');
  const [stockVariantId, setStockVariantId] = useState('');
  const [saving, setSaving] = useState(false);
  const [retiredPrintedCodes, setRetiredPrintedCodes] = useState<string[]>([]);
  const [returns, setReturns] = useState<SupplierReturnRequestDto[]>([]);
  const [{ locations, shareData }, setInventory] = useState<{
    locations: SupplierInventoryLocationDto[];
    shareData: SupplierStockShareDto | null;
  }>({ locations: [], shareData: null });
  // E7: the locations fetch is a second, independent load — track it
  // explicitly so the view never renders data-looking zeros while either
  // fetch is still in flight.
  const [locationsLoading, setLocationsLoading] = useState(true);
  const [locationsError, setLocationsError] = useState('');
  const locationsRequest = useRef(0);
  const [returning, setReturning] = useState<SupplierProductDto | null>(null);
  const [returnQuantity, setReturnQuantity] = useState('');
  const [returnVariantId, setReturnVariantId] = useState('');
  const [returnSaving, setReturnSaving] = useState(false);
  const stockVariants = useSupplierVariants(editing);
  const returnVariants = useSupplierVariants(returning);
  const [returnMethod, setReturnMethod] = useState<'supplier_collect' | 'postal'>('supplier_collect');
  const [returnReason, setReturnReason] = useState('');
  const [returnIdempotencyKeys, setReturnIdempotencyKeys] = useState<Record<string, string>>({});

  // E7: one loader for the returns+locations pair, so retry re-triggers
  // both fetches. Settlement (success or error) always clears the loading
  // flag — a locations failure must surface as an error with retry, never
  // as silent all-zero stock.
  const loadLocations = useCallback(() => {
    const request = ++locationsRequest.current;
    setLocationsLoading(true);
    setLocationsError('');
    return Promise.all([supplierApi.getReturns(), supplierApi.getInventoryLocations()]).then(([returnItems, inventory]) => {
      if (request !== locationsRequest.current) return;
      setReturns(returnItems);
      setInventory({ locations: inventory.inventory || [], shareData: inventory.stockShare ?? null });
    }).catch((cause: unknown) => {
      if (request === locationsRequest.current) setLocationsError(cause instanceof Error ? cause.message : 'دریافت موجودی انبار انجام نشد.');
    }).finally(() => {
      if (request === locationsRequest.current) setLocationsLoading(false);
    });
  }, []);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  const editedByHand = useRef(false);
  // Variant pre-fill: opening "تغییر" on a variant row pre-selects the
  // variant, but its stock only arrives with the variant rows — fill the
  // input as soon as the rows land, unless the user already typed.
  useEffect(() => {
    if (editedByHand.current || !editing || editing.schemaVersion !== 2 || !stockVariantId || stock !== '') return;
    const prefill = variantPrefillStock(stockVariants.rows, stockVariantId);
    if (prefill !== '') setStock(prefill);
  }, [editing, stockVariantId, stock, stockVariants.rows]);

  const openEdit = (item: SupplierProductDto, variantId?: string) => {
    editedByHand.current = false;
    setEditing(item);
    setStockReason('');
    setStockVariantId(variantId || '');
    // v2 stock comes from the variant row (pre-filled by the effect above
    // once rows load, or by the picker below); v1 pre-fills immediately.
    setStock(item.schemaVersion === 2 ? '' : String(item.stock));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing || saving || retiredPrintedCodes.length > 0) return;
    setSaving(true);
    try {
      const response = await saveStockEdit(supplierApi, editing, stock, stockVariantId, stockVariants.rows, stockReason);
      if (response.delta < 0) {
        const codes = retiredPrintedCodesOf(response);
        if (codes.length > 0) setRetiredPrintedCodes(codes);
      }
      setEditing(null);
      success(isAmendment(response) ? pendingAmendmentMessage : 'موجودی ذخیره شد.');
      await Promise.all([resource.reload(), loadLocations()]);
    } catch (cause: unknown) {
      error(stockAdjustmentErrorMessage(cause, 'ذخیره انجام نشد.'));
    } finally {
      setSaving(false);
    }
  };

  const canonicalSellable = (productId: string, variantId?: string, requiresSKU = false) => supplierReturnQuantity(locations, productId, variantId, requiresSKU);

// crypto.randomUUID exists only in secure contexts (HTTPS/localhost); the live and preview origins are plain HTTP, so fall back instead of throwing. Uniqueness is all the call sites need.
const newUuid = (): string => {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* fall through to the fallback */ }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
};

  const openReturnForm = (item: SupplierProductDto) => {
    setReturning(item);
    setReturnQuantity('1');
    setReturnVariantId('');
    setReturnReason('');
  };

  const submitReturn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!returning || returnSaving) return;
    const quantity = Number(returnQuantity);
    const requiresSKU = returning.schemaVersion === 2;
    const validationError = validateReturnRequest({
      requiresSKU,
      variantId: returnVariantId,
      variantIds: returnVariants.rows.map(row => row.id),
      quantity,
      max: canonicalSellable(returning.id, requiresSKU ? returnVariantId : undefined, requiresSKU),
      reason: returnReason,
    });
    if (validationError) { error(validationError); return; }
    const selectedVariantId = requiresSKU ? returnVariantId : undefined;
    const scope = supplierReturnAttemptScope(returning.id, selectedVariantId, quantity, returnMethod, returnReason);
    const idempotencyKey = returnIdempotencyKeys[scope] || `return-${returning.id}-${selectedVariantId || 'unallocated'}-${newUuid()}`;
    setReturnIdempotencyKeys(current => ({ ...current, [scope]: idempotencyKey }));
    setReturnSaving(true);
    try {
      const created = await supplierApi.requestReturn(returning.id, quantity, returnMethod, returnReason.trim(), idempotencyKey, selectedVariantId);
      setReturns(current => [created, ...current.filter((item) => item.id !== created.id)]);
      setReturnIdempotencyKeys(current => { const next = { ...current }; delete next[scope]; return next; });
      void loadLocations();
      void resource.reload();
      setReturning(null);
      setReturnQuantity('');
      setReturnReason('');
      success('درخواست برگرداندن کالا ثبت شد.');
    } catch (cause) {
      error(cause instanceof Error ? cause.message : 'ثبت درخواست انجام نشد.');
    } finally { setReturnSaving(false); }
  };

  // E7 retry semantics: exactly one products reload (resource.reload) and
  // exactly one locations reload (loadLocations) per retry — the two
  // loaders are independent, so neither double-fires.
  const retryAll = () => {
    void resource.reload();
    loadLocations();
  };

  const allProducts = resource.data || [];
  const variantLabels: Record<string, string[]> = {};
  if (editing && stockVariants.rows.length) variantLabels[editing.id] = stockVariants.rows.flatMap(row => [row.variant_name, row.spnc]);
  if (returning && returnVariants.rows.length) variantLabels[returning.id] = [...(variantLabels[returning.id] || []), ...returnVariants.rows.flatMap(row => [row.variant_name, row.spnc])];
  const queryFiltered = filterInventoryItems(allProducts, query, 'all', locations, variantLabels);
  const statusCounts = countByStockStatus(queryFiltered, locations);
  const items = statusFilter === 'all' ? queryFiltered : queryFiltered.filter(item => stockStatus(sellableOf(locations, item.id)) === statusFilter);
  const productsById = Object.fromEntries(allProducts.map(item => [item.id, item]));

  return (
    <div className="merchant-stack">
      {retiredPrintedCodes.length > 0 && <RetiredPrintedCodesPanel codes={retiredPrintedCodes} onAcknowledge={() => setRetiredPrintedCodes([])} />}
      <SupplierInventoryView onProduct={onProduct} onPropose={onPropose}
      warehouseTools={<SupplierStorageAging />}
      items={items}
      totalCount={allProducts.length}
      locations={locations}
      returns={returns}
      productsById={productsById}
      shareData={shareData}
      loading={resource.loading || locationsLoading}
      error={resource.error || locationsError}
      retry={retryAll}
      query={query}
      onQueryChange={setQuery}
      statusFilter={statusFilter}
      onStatusFilterChange={setStatusFilter}
      statusCounts={statusCounts}
      editing={editing ? { product: editing, variantId: stockVariantId, stock, reason: stockReason } : null}
      editVariants={stockVariants}
      saving={saving}
      onEditVariantChange={id => { editedByHand.current = false; setStockVariantId(id); setStock(variantPrefillStock(stockVariants.rows, id)); }}
      onEditStockChange={value => { editedByHand.current = true; setStock(value); }}
      onEditReasonChange={setStockReason}
      onSaveEdit={save}
      onCancelEdit={() => setEditing(null)}
      onOpenEdit={openEdit}
      onOpenReturn={openReturnForm}
      returning={returning}
      returnVariants={returnVariants}
      returnQuantity={returnQuantity}
      returnVariantId={returnVariantId}
      returnMethod={returnMethod}
      returnReason={returnReason}
      returnSaving={returnSaving}
      onReturnVariantChange={setReturnVariantId}
      onReturnQuantityChange={setReturnQuantity}
      onReturnMethodChange={setReturnMethod}
      onReturnReasonChange={setReturnReason}
      onSubmitReturn={submitReturn}
      onCancelReturn={() => setReturning(null)}
      returnableOf={canonicalSellable}
      />
    </div>
  );
};
