import { PanelLoading } from '../common/MerchantUI';
import React, { useEffect, useState } from 'react';
import { supplierApi } from '../../services/supplierApi';
import type { SupplierProductDto, SupplierProductVariantDto } from '../../services/supplierApi';
import { skuReviewLabel } from '../../utils/productReview';

export function useSupplierVariants(product: SupplierProductDto | null) {
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ productId: string; rows: SupplierProductVariantDto[]; loading: boolean; error: string }>({ productId: '', rows: [], loading: false, error: '' });
  useEffect(() => {
    if (!product || product.schemaVersion !== 2) return;
    let cancelled = false;
    setState({ productId: product.id, rows: [], loading: true, error: '' });
    supplierApi.getVariants(product.id).then(rows => {
      if (!cancelled) setState({ productId: product.id, rows, loading: false, error: '' });
    }).catch(cause => {
      if (!cancelled) setState({ productId: product.id, rows: [], loading: false, error: cause instanceof Error ? cause.message : 'دریافت تنوع‌ها ناموفق بود.' });
    });
    return () => { cancelled = true; };
  }, [product?.id, product?.schemaVersion, retry]);
  const current = state.productId === product?.id ? state : { rows: [], loading: product?.schemaVersion === 2, error: '' };
  return { ...current, reload: () => setRetry(attempt => attempt + 1) };
}

interface Props {
  product: SupplierProductDto;
  rows: SupplierProductVariantDto[];
  selectedId: string;
  onSelect: (id: string) => void;
  label: string;
  loading?: boolean;
  error?: string;
  retry?: () => void;
  disabled?: boolean;
  available?: (id: string) => number;
}
export function SupplierSKUSelect({ product, rows, selectedId, onSelect, label, loading, error, retry, disabled, available }: Props) {
  // Older products can have a schema without axes. Keep the actual SKU name and code usable.
  const attributes = product.productSchema?.attributes;
  const labelSource = Array.isArray(attributes) && attributes.every(attribute =>
    attribute && (attribute.role !== 'axis' || (Array.isArray(attribute.values) && attribute.values.every(Boolean)))
  ) ? product : undefined;
  return <div className="w-full space-y-2">
    <label className="block text-xs font-bold text-slate-700">{label}
      <select aria-label={label} required value={selectedId} disabled={disabled || loading || !!error}
        title={loading ? 'در حال دریافت تنوع‌ها' : error || (disabled ? 'در حال ثبت تغییرات' : undefined)}
        onChange={event => onSelect(event.target.value)} className="supply-input">
        <option value="">تنوع دقیق کالا را انتخاب کنید</option>
        {rows.map(row => <option key={row.id} value={row.id} disabled={available ? available(row.id) <= 0 : false}>
          {skuReviewLabel(labelSource, row)}{row.spnc ? ` · ${row.spnc}` : ''}{row.is_active === false ? ' (غیرفعال)' : ''}{available ? ` — ${available(row.id).toLocaleString('fa-IR')} عدد آماده برگشت` : ''}
        </option>)}
      </select>
    </label>
    {loading && <PanelLoading rows={1} label="در حال دریافت تنوع‌ها…" />}
    {error && <p role="alert" className="text-xs text-rose-700">{error} <button type="button" onClick={retry} className="underline">تلاش دوباره</button></p>}
    {!loading && !error && rows.length === 0 && <p className="text-xs text-amber-800">تنوع قابل انتخابی دریافت نشد. {retry && <button type="button" onClick={retry}>بررسی دوباره</button>}</p>}
  </div>;
}
