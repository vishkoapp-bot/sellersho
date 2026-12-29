import { FallbackImage } from '../common/FallbackImage';
import { SupplierUnitPrint } from './SupplierUnitPrint';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { supplierApi } from '../../services/supplierApi';
import { fa, faText, PanelAction, PanelIssue } from '../common/MerchantUI';
import { SupplierDialog } from './SupplierDialog';
import { SupplierEmptyState, SupplierResourceState, SupplyDialogTitle } from './SupplierPanel';
import { extractSpncxErrorCode } from '../../services/spncxAdminApi';
import type { UnitLabelListResponse } from '../../services/unitsApi';
import { renderGenericCode128Svg } from '../../vendor/code128';
import { LABEL_SPECS, normalizeLabelBrand } from '../../utils/labelSpecs';
import { encodeQrMatrix } from '../seller/SellerLinksTab';
import { Printer } from 'lucide-react';


function VariantQrCode({ value }: { value: string }) {
  const matrix = encodeQrMatrix(value);
  const size = matrix.length;
  const path = matrix.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x},${y}h1v1h-1z` : ''))).join('');
  return (
    <svg className="variant-print-label__qr shrink-0 bg-white p-px" data-variant-qr={value}
      viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`کد QR تنوع ${value}`}>
      <title>{`کد QR تنوع ${value}`}</title>
      <path d={path} fill="black" />
    </svg>
  );
}

function VariantPrintLabel({ spn, productTitle, label, brandName, brandLogo }: { spn: string; productTitle: string; label: { spnc: string; variant_name?: string; qr_payload?: string }; brandName?: string; brandLogo?: string }) {
  // A variant QR must resolve to the same SPNC shown in human text and Code128.
  // Ignore old payloads that may have contained a presentation-only value.
  const qrPayload = label.spnc;
  const brand = normalizeLabelBrand({ name: brandName, logoUrl: brandLogo });
  let barcode = '';
  try { barcode = renderGenericCode128Svg(label.spnc, { heightPx: 34 }); } catch { /* the human-readable SPNC remains printable */ }
  return (
    <article data-label-kind="variant" data-variant-spnc={label.spnc}
      className="variant-print-label box-border border border-slate-200 bg-white p-0 text-center"
      style={{ width: `${LABEL_SPECS.unit.widthMm}mm`, height: `${LABEL_SPECS.unit.heightMm}mm` }}>
      <div className="variant-print-label__header flex items-start gap-2 text-start">
        <VariantQrCode value={qrPayload} />
        <div className="min-w-0 flex-1">
          {(brand.logoUrl || brand.name) && <div className="flex items-center gap-1 text-xs leading-3 text-slate-500">
            {brand.logoUrl && <FallbackImage srcs={[brand.logoUrl]} fallback={null} alt="" className="size-3 object-contain" />}
            {brand.name && <span className="truncate">{brand.name}</span>}
          </div>}
          <p className="text-xs font-bold leading-3 text-slate-500">کد محصول: <bdi dir="ltr">{spn}</bdi></p>
          <h3 className="line-clamp-2 break-words text-xs font-bold leading-none text-slate-900">{productTitle}</h3>
          {label.variant_name && <p className="truncate text-xs font-bold leading-3 text-slate-600">{label.variant_name}</p>}
        </div>
      </div>
      <p className="variant-print-label__code text-xs font-bold text-slate-900" dir="ltr">{label.spnc}</p>
      {barcode && <div className="variant-label-barcode" dir="ltr" role="img" aria-label={`بارکد ${label.spnc}`} dangerouslySetInnerHTML={{ __html: barcode }} />}
    </article>
  );
}

interface VariantRow {
  id: string;
  variant_name: string;
  spnc: string;
  stock: number;
  attributes?: Record<string, string>;
  is_active?: boolean;
  is_default?: boolean;
  min_cart_qty?: number | null;
  max_cart_qty?: number | null;
  supplier_base_cost?: number | null;
  // Variant systems P0/P1(c)/P2(b) (served by the supplier variant DTO
  // once the parallel backend workers land; all optional).
  images?: string[];
  image_url?: string | null;
  weight_grams?: number | null;
  length_mm?: number | null;
  width_mm?: number | null;
  height_mm?: number | null;
  sale_price?: number | null;
  sale_from?: string | null;
  sale_to?: string | null;
  shipping_class?: string | null;
  tax_class?: string | null;
}

interface VariantUnitCounts {
  counts: Record<string, number>;
  errors: Record<string, string | null>;
}

export async function fetchVariantUnitCounts(
  getUnitLabels: (productId: string, filters: { variant_id: string; status: 'in_stock'; limit: 1 }) =>
    Promise<Pick<UnitLabelListResponse, 'total_for_filter'>>,
  productId: string,
  variants: Array<{ id: string }>,
): Promise<VariantUnitCounts> {
  const counts: VariantUnitCounts['counts'] = {};
  const errors: VariantUnitCounts['errors'] = {};
  await Promise.all(variants.map(async ({ id }) => {
    try {
      const result = await getUnitLabels(productId, { variant_id: id, status: 'in_stock', limit: 1 });
      counts[id] = result.total_for_filter;
    } catch (cause) {
      errors[id] = extractSpncxErrorCode(cause);
    }
  }));
  return { counts, errors };
}

export function unitCountDiscrepancy(unitCount: number, stock: number): string {
  return `مغایرت: ${fa(unitCount)} واحد در برابر ${fa(stock)} عدد`;
}

export function VariantUnitCountLine({ stock, unitCount, errorCode }: {
  stock: number; unitCount?: number; errorCode?: string | null;
}) {
  const mismatch = unitCount !== undefined && unitCount !== stock;
  return (
    <div className={mismatch ? 'supply-amber merchant-meta font-medium' : 'merchant-meta'}>
      <p>{`موجودی: ${fa(stock)} عدد • ${unitCount === undefined ? '—' : fa(unitCount)} واحد سریال‌دار`}</p>
      {mismatch && <p className="font-bold">{unitCountDiscrepancy(unitCount, stock)}</p>}
      {errorCode !== undefined && (
        <p role="alert">
          دریافت تعداد واحدها انجام نشد.{errorCode && <> <code dir="ltr">{errorCode}</code></>}
        </p>
      )}
    </div>
  );
}

const LabelPrintPreview: React.FC<{
  productId: string;
  variants: VariantRow[];
  spn: string;
  productTitle: string;
  labels: any[];
  labelsError: boolean;
  retry: () => void;
  onClose: () => void;
  initialMode?: 'unit' | 'variant';
}> = ({ productId, variants, spn, productTitle, labels, labelsError, retry, onClose, initialMode }) => {
  const { supplierSession } = useStore();
  const [mode, setMode] = useState<'loading' | 'variant' | 'unit'>(initialMode ?? 'loading');
  const applyAvailability = useCallback((available: boolean) => {
    setMode(previous => previous === 'loading' ? (available ? 'unit' : 'variant') : previous);
  }, []);
  return <SupplierDialog wide titleId="supply-print-title" onDismiss={onClose}>
    <SupplyDialogTitle id="supply-print-title" title="پیش‌نمایش چاپ برچسب" detail={productTitle} onClose={onClose}
      help="برچسب تنوع برای شناسایی مدل کالا است. هر برچسب واحد یک شمارهٔ سریال جداگانه دارد." />
    <div className="supply-form">
      <div className="merchant-tabs">
        <button type="button" aria-pressed={mode === 'variant'} onClick={() => setMode('variant')}>برچسب تنوع</button>
        <button type="button" aria-pressed={mode === 'unit'} onClick={() => setMode('unit')}>برچسب واحد</button>
      </div>
      {mode !== 'variant' ? <SupplierUnitPrint productId={productId} variants={variants} onInitialAvailability={applyAvailability} /> :
        labelsError ? <PanelIssue retry={retry}>برچسب‌های مدل‌ها دریافت نشدند.</PanelIssue> : labels.length === 0 ? <SupplierEmptyState title="برچسبی برای چاپ وجود ندارد." description="ابتدا مدل کالا را ثبت کنید."
          action={<PanelAction onClick={onClose}>بازگشت به مدل‌ها</PanelAction>} /> : <>
          <div className="supply-between">
            <strong>{fa(labels.length)} برچسب</strong>
            <PanelAction onClick={() => window.print()}><Printer aria-hidden size={20} />چاپ</PanelAction>
          </div>
          <div className="variant-label-print-sheet supply-labels">
            {labels.map((label: { spnc: string; variant_name?: string; qr_payload?: string }) => (
              <VariantPrintLabel key={label.spnc} spn={spn} productTitle={productTitle} label={label}
                brandName={supplierSession?.companyName} brandLogo={supplierSession?.logoUrl} />
            ))}
          </div>
        </>}
    </div>
  </SupplierDialog>;
};

// Only serialized units and printing belong here. Product changes use the revision form.
export const SupplierVariantsModal: React.FC<{
  productId: string;
  productTitle: string;
  onClose: () => void;
  onUnitCountsLoaded?: (productId: string, counts: Record<string, number>) => void;
}> = ({ productId, productTitle, onClose, onUnitCountsLoaded }) => {
  const [variants, setVariants] = useState<VariantRow[]>([]);
  const [unitCounts, setUnitCounts] = useState<VariantUnitCounts>({ counts: {}, errors: {} });
  const loadVersion = useRef(0);
  const [spn, setSpn] = useState('');
  const [labels, setLabels] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [printSelection, setPrintSelection] = useState<VariantRow | 'all' | null>(null);
  const [loadError, setLoadError] = useState('');
  const [labelsError, setLabelsError] = useState(false);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true);
    setLoadError('');
    setUnitCounts({ counts: {}, errors: {} });
    try {
      const [vs, lb] = await Promise.all([
        supplierApi.getVariants(productId),
        supplierApi.getLabels(productId).catch(() => null),
      ]);
      if (version !== loadVersion.current) return;
      setVariants(vs || []);
      void fetchVariantUnitCounts(supplierApi.getUnitLabels, productId, vs || []).then(result => {
        if (version !== loadVersion.current) return;
        setUnitCounts(result);
        if (Object.keys(result.errors).length === 0) onUnitCountsLoaded?.(productId, result.counts);
      });
      setLabelsError(!lb);
      setSpn(lb?.spn || '');
      setLabels(lb?.labels || []);
    } catch {
      if (version === loadVersion.current) setLoadError('مدل‌های این کالا دریافت نشدند.');
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [productId, onUnitCountsLoaded]);

  useEffect(() => {
    void load();
    return () => { loadVersion.current += 1; };
  }, [load]);

  return (
    <>
      <SupplierDialog wide titleId="supply-model-title" onDismiss={onClose}>
        <SupplyDialogTitle id="supply-model-title" title="واحدها و برچسب‌ها"
          detail={productTitle} onClose={onClose}
          help="برای چاپ برچسب یک مدل، واحدهای همان مدل را باز کنید." />
        <div className="supply-form">
            <SupplierResourceState loading={loading} label="دریافت مدل‌ها…" error={loadError} retry={() => void load()} />
            {!loading && !loadError && <>
              <div className="supply-between">
                <strong>{fa(variants.length)} مدل ثبت‌شده</strong>
                {spn && <span className="merchant-meta">کد کالا <bdi dir="ltr">{spn}</bdi></span>}
              </div>
              <div className="merchant-line">
                <PanelAction secondary onClick={() => setPrintSelection('all')}>
                  <Printer aria-hidden size={20} />چاپ برچسب
                </PanelAction>
              </div>
              {labelsError && <PanelIssue retry={() => void load()}>برچسب‌های مدل‌ها دریافت نشدند.</PanelIssue>}
              {!variants.length ? <SupplierEmptyState title="هنوز مدلی ثبت نشده است." description="از ویرایش کالا مدل اضافه کنید." action={<PanelAction onClick={onClose}>بازگشت به کالاها</PanelAction>} /> :
                <div className="supply-rows">
                  {variants.map(v => <article key={v.id} className="supply-model">
                    <div className="supply-between">
                      <strong>{faText(v.variant_name)}</strong>
                      {v.is_default && <span className="supply-tag">پیش‌فرض</span>}
                      <bdi dir="ltr" className="merchant-meta">{v.spnc}</bdi>
                    </div>
                    {v.attributes && <div className="merchant-meta">{Object.entries(v.attributes).map(([k, val]) => `${k} ${faText(val)}`).join(' · ')}</div>}
                    <VariantUnitCountLine stock={v.stock ?? 0} unitCount={unitCounts.counts[v.id]} errorCode={unitCounts.errors[v.id]} />
                    <div className="merchant-links">
                      <button type="button" onClick={() => setPrintSelection(v)}>مشاهده واحدها</button>
                      {unitCounts.errors[v.id] !== undefined && <button type="button" onClick={() => void load()}>تلاش دوباره</button>}
                    </div>
                  </article>)}
                </div>}
            </>}
        </div>
      </SupplierDialog>
      {printSelection && (
        <LabelPrintPreview productId={productId} labelsError={labelsError} retry={() => { setPrintSelection(null); void load(); }} variants={printSelection === 'all' ? variants : [printSelection]}
          initialMode={printSelection === 'all' ? undefined : 'unit'} spn={spn} productTitle={productTitle}
          labels={printSelection === 'all' ? labels : labels.filter(label => label.spnc === printSelection.spnc)}
          onClose={() => setPrintSelection(null)} />
      )}
    </>
  );
};
