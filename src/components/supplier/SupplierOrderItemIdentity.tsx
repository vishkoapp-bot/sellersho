import React, { useCallback, useEffect, useState } from 'react';
import type { SupplierOrderItemDto } from '../../services/supplierApi';
import { toPersianDigits } from '../../utils/formatters';
import { ApiError } from '../../services/apiClient';
import { extractSpncxErrorCode } from '../../services/spncxAdminApi';
import { unitsApi, type ListUnitsParams, type ListUnitsResponse } from '../../services/unitsApi';
import { FallbackImage } from '../common/FallbackImage';

export function loadOrderItemUnits(
  listUnits: (params: ListUnitsParams) => Promise<ListUnitsResponse>,
  orderItemId: string,
  cursor?: string,
): Promise<ListUnitsResponse> {
  return listUnits({ order_item_id: orderItemId, limit: 200, ...(cursor ? { cursor } : {}) });
}

interface OrderUnitCodesListProps {
  codes: string[];
  nextCursor?: string | null;
  expanded?: boolean;
  loadingMore?: boolean;
  error?: string;
  onToggle?: () => void;
  onLoadMore?: () => void;
}

export function OrderUnitCodesList({
  codes, nextCursor, expanded, loadingMore, error, onToggle, onLoadMore,
}: OrderUnitCodesListProps) {
  if (!codes.length && nextCursor == null && !error) return null;
  const collapsible = codes.length > 3;
  const count = `${toPersianDigits(codes.length)}${nextCursor != null ? '+' : ''} واحد`;
  return (
    <div className="text-[10px] text-slate-600">
      {collapsible ? (
        <button type="button" aria-expanded={!!expanded} onClick={onToggle} className="font-bold text-brand-deep underline">
          {`${count}: ${expanded ? 'پنهان کردن کدها' : 'نمایش کدها'}`}
        </button>
      ) : nextCursor != null && <p>{count}</p>}
      {(!collapsible || expanded) && (
        <>
          {codes.length > 0 && <ul className="flex flex-wrap gap-x-2">
            {codes.map((code, index) => <li key={index} dir="ltr" className="font-mono break-all">{code}</li>)}
          </ul>}
          {nextCursor != null && <button type="button" disabled={loadingMore} onClick={onLoadMore} className="font-bold text-brand-deep underline">
            {loadingMore ? 'در حال دریافت…' : 'نمایش بیشتر'}
          </button>}
        </>
      )}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
    </div>
  );
}

function CapturedOrderItemUnits({ orderItemId }: { orderItemId: string }) {
  const [page, setPage] = useState<ListUnitsResponse>();
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const fetchPage = useCallback(async (cursor?: string, isActive: () => boolean = () => true) => {
    setError('');
    if (cursor) setLoadingMore(true);
    try {
      const result = await loadOrderItemUnits(unitsApi.listUnits, orderItemId, cursor);
      if (isActive()) setPage(previous => cursor && previous ? { ...result, units: [...previous.units, ...result.units] } : result);
    } catch (cause) {
      if (!isActive()) return;
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 501)) return;
      const code = extractSpncxErrorCode(cause);
      setError(code ? `دریافت کدهای واحد انجام نشد. (${code})` : 'دریافت کدهای واحد انجام نشد.');
    } finally {
      if (isActive()) {
        if (cursor) setLoadingMore(false);
        else setLoading(false);
      }
    }
  }, [orderItemId]);

  useEffect(() => {
    let active = true;
    void fetchPage(undefined, () => active);
    return () => { active = false; };
  }, [fetchPage]);

  if (loading) return <p role="status" className="text-xs text-slate-600">در حال دریافت کدهای واحد…</p>;
  if (!error && !page?.units.length && page?.next_cursor == null) {
    return <p className="text-xs text-slate-600">برای این قلم کد واحدی ثبت نشده است.</p>;
  }
  return <OrderUnitCodesList codes={page?.units.map(unit => unit.code) ?? []} nextCursor={page?.next_cursor}
    expanded={expanded} loadingMore={loadingMore} error={error} onToggle={() => setExpanded(value => !value)}
    onLoadMore={() => {
      if (!loadingMore && page?.next_cursor != null) {
        setExpanded(true);
        void fetchPage(page.next_cursor);
      }
    }} />;
}

const orderAmount = new Intl.NumberFormat('fa-IR');

export function SupplierOrderItemIdentity({ item, showQuantity = true }: { item: SupplierOrderItemDto; showQuantity?: boolean }) {
  const [showUnits, setShowUnits] = useState(false);
  return <div className="flex min-w-0 items-start gap-3 text-sm leading-6">
    {item.imageUrl && <FallbackImage srcs={[item.imageUrl]} alt="" loading="lazy" width={52} height={52} className="size-[52px] shrink-0 rounded-lg bg-white object-cover" fallback={null} />}
    <div className="min-w-0">
      <p className="font-bold text-slate-700 break-words">{item.productTitle}</p>
      {(item.variantId || item.variantName || item.variantSpnc) && <p className="text-slate-500 break-words">
        {item.variantName || 'تنوع خریداری‌شده'}{item.variantSpnc && <> · <span dir="ltr" className="font-mono">{item.variantSpnc}</span></>}
      </p>}
      {showQuantity && <p className="text-slate-600">{toPersianDigits(item.quantity)} عدد
        {item.wholesaleCost != null && item.wholesaleCost > 0 && <> · واحد {orderAmount.format(item.wholesaleCost)} تومان</>}
        {item.lineTotal != null && item.lineTotal > 0 && <> · جمع {orderAmount.format(item.lineTotal)} تومان</>}
      </p>}
      {item.orderItemId && <details onToggle={event => { if (event.currentTarget.open) setShowUnits(true); }}>
        <summary className="min-h-8 cursor-pointer text-xs font-bold text-brand-deep">کدهای واحد کالا</summary>
        {showUnits && <CapturedOrderItemUnits key={item.orderItemId} orderItemId={item.orderItemId} />}
      </details>}
    </div>
  </div>;
}

export function SupplierOrderLines({ items }: { items?: SupplierOrderItemDto[] }) {
  if (!items?.length) return <p className="text-sm text-slate-600">قلمی برای این ارسال ثبت نشده است.</p>;
  return <ul aria-label="کالاها و تنوع‌های خریداری‌شده" className="space-y-2">
    {items.map((item, index) => <li key={item.orderItemId || `${item.productId}:${item.variantId || ''}:${index}`} className="bg-slate-50 rounded-xl p-2.5"><SupplierOrderItemIdentity item={item} /></li>)}
  </ul>;
}
