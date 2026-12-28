import { ProposalSearch, ProposalSelect } from './ProposalSelect';
import { SHIPPING_CLASS_OPTIONS, TAX_CLASS_OPTIONS } from './SupplierProductDefinitionEditor';
import { MerchantDateTime } from '../common/MerchantDateTime';
import { FallbackImage } from '../common/FallbackImage';
import { SupplierUnitPrint } from './SupplierUnitPrint';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { isAmendment, pendingAmendmentMessage, supplierApi, SupplierPriceIncreaseDto } from '../../services/supplierApi';
import { GroupedInput, MerchantImage, fa, faText, inputAmount, PanelAction, PanelIssue, PanelLoading } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { SupplierDialog } from './SupplierDialog';
import { SupplierEmptyState, SupplierResourceState, SupplyDialogTitle } from './SupplierPanel';
import { extractSpncxErrorCode } from '../../services/spncxAdminApi';
import type { UnitLabelListResponse } from '../../services/unitsApi';
import { renderGenericCode128Svg } from '../../vendor/code128';
import { LABEL_SPECS, normalizeLabelBrand } from '../../utils/labelSpecs';
import { encodeQrMatrix } from '../seller/SellerLinksTab';
import { Plus, Trash2, Printer } from 'lucide-react';

// Live variants modal (Fl) + cart-limits editor (Ul) + label print
// preview (Ol). Variant labels are distinct from serialized unit labels:
// their QR and Code128 encode the SPNC (the variant), never a stock unit.
const MAX_BULK = 24;
const ATTR_KEYS = ['رنگ', 'سایز'];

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

function ModelEditor({ productId, model }: { productId: string; model: VariantRow }) {
  const [name, setName] = useState(model.variant_name);
  const [active, setActive] = useState(model.is_active !== false);
  const [isDefault, setDefault] = useState(!!model.is_default);
  const [shippingClass, setShipping] = useState(model.shipping_class ?? '');
  const [taxClass, setTax] = useState(model.tax_class ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const save = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const receipt = await supplierApi.requestModelEdit(productId, model.id, { name, active, isDefault, shippingClass, taxClass });
      if (!isAmendment(receipt)) throw new Error('رسید درخواست دریافت نشد.');
      setPending(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'درخواست ارسال نشد.'); }
    finally { setBusy(false); }
  };
  return <details className="supply-detail">
    <summary>ویرایش مشخصات مدل</summary>
    {pending ? <p role="status">{pendingAmendmentMessage}</p> : <ProposalSearch.Provider value>
      <fieldset className="supply-form" disabled={busy}>
        <label className="supply-field">نام مدل<input className="supply-input" value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="merchant-line"><input type="checkbox" checked={active} disabled={isDefault}
          title={isDefault ? 'ابتدا مدل پیش‌فرض دیگری انتخاب کنید.' : undefined} onChange={e => setActive(e.target.checked)} />فعال</label>
        <label className="merchant-line"><input type="checkbox" checked={isDefault} disabled={!!model.is_default || !active}
          title={model.is_default ? 'این مدل پیش‌فرض است.' : !active ? 'ابتدا مدل را فعال کنید.' : undefined}
          onChange={e => setDefault(e.target.checked)} />مدل پیش‌فرض</label>
        <label className="supply-field">کلاس حمل‌ونقل
          <ProposalSelect aria-label="کلاس حمل‌ونقل" value={shippingClass} onPick={setShipping}>
            {SHIPPING_CLASS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </ProposalSelect>
        </label>
        <label className="supply-field">کلاس مالیاتی
          <ProposalSelect aria-label="کلاس مالیاتی" value={taxClass} onPick={setTax}>
            {TAX_CLASS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </ProposalSelect>
        </label>
        {error && <p role="alert">{error}</p>}
        <PanelAction secondary pending={busy} reason={!name.trim() ? 'نام مدل لازم است.' : undefined} onClick={save}>ارسال برای تأیید سوپرادمین</PanelAction>
      </fieldset>
    </ProposalSearch.Provider>}
  </details>;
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

interface CustomAttr {
  key: string;
  value: string;
}

const emptyBulkRow = () => ({ name: '', color: '', size: '', custom: [] as CustomAttr[] });

const VariantCartLimits: React.FC<{
  productId: string;
  variant: VariantRow;
  onSaved: (v: VariantRow) => void;
}> = ({ productId, variant, onSaved }) => {
  const { error, success } = useToast();
  const [minQty, setMinQty] = useState(String(variant.min_cart_qty ?? 1));
  const [maxQty, setMaxQty] = useState(variant.max_cart_qty != null ? String(variant.max_cart_qty) : '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMinQty(String(variant.min_cart_qty ?? 1));
    setMaxQty(variant.max_cart_qty != null ? String(variant.max_cart_qty) : '');
  }, [variant.min_cart_qty, variant.max_cart_qty]);

  const parseNum = (s: string): number | null => {
    const d = inputAmount(s);
    if (!/^\d+$/.test(d)) return null;
    return parseInt(d, 10);
  };

  const save = async () => {
    const min = parseNum(minQty.trim());
    if (min === null || min < 1) {
      error('حداقل تعداد خرید باید عددی حداقل ۱ باشد.');
      return;
    }
    let max: number | null = null;
    if (maxQty.trim() !== '') {
      max = parseNum(maxQty);
      if (max === null || max < 1) {
        error('حداکثر تعداد خرید باید عددی حداقل ۱ باشد.');
        return;
      }
      if (max < min) {
        error('حداکثر تعداد خرید نمی‌تواند کمتر از حداقل تعداد خرید باشد.');
        return;
      }
    }
    setSaving(true);
    try {
      const updated: any = await supplierApi.updateVariantCartLimits(productId, variant.id, min, max);
      if (isAmendment(updated)) { success(pendingAmendmentMessage); return; }
      success('محدودیت خرید این تنوع ذخیره شد.');
      onSaved({ ...variant, min_cart_qty: updated.min_cart_qty, max_cart_qty: updated.max_cart_qty });
    } catch (e: any) {
      error(e?.message || 'ذخیره محدودیت خرید انجام نشد.');
    } finally {
      setSaving(false);
    }
  };

  const stock = variant.stock ?? 0;
  const minParsed = parseNum(minQty.trim());
  return <details className="supply-detail">
    <summary>تعداد مجاز در سبد خرید</summary>
    <div className="supply-form">
      <div className="supply-pair">
        <label className="supply-field">حداقل خرید
          <GroupedInput value={minQty} onValueChange={setMinQty} aria-label="حداقل تعداد خرید" />
        </label>
        <label className="supply-field">حداکثر خرید
          <GroupedInput value={maxQty} onValueChange={setMaxQty} placeholder="تا سقف موجودی" aria-label="حداکثر تعداد خرید" />
        </label>
      </div>
      {minParsed !== null && minParsed > stock && <p role="alert">موجودی فعلی از حداقل خرید کمتر است. خرید این مدل ممکن نیست.</p>}
      <PanelAction secondary onClick={save} pending={saving}>ذخیرهٔ محدودیت خرید</PanelAction>
    </div>
  </details>;
};

const VariantCostEditor: React.FC<{
  productId: string;
  variant: VariantRow;
  productBaseCost?: number | null;
  onSaved: (v: VariantRow) => void;
  pendingReview?: boolean;
  onReviewQueued?: () => void;
}> = ({ productId, variant, productBaseCost, onSaved, pendingReview, onReviewQueued }) => {
  const { error, success, warning } = useToast();
  const [cost, setCost] = useState(variant.supplier_base_cost != null ? String(variant.supplier_base_cost) : '');
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    setCost(variant.supplier_base_cost != null ? String(variant.supplier_base_cost) : '');
  }, [variant.supplier_base_cost]);

  const parseNum = (s: string): number | null => {
    const d = inputAmount(s);
    if (!/^\d+$/.test(d)) return null;
    return parseInt(d, 10);
  };

  const ownCost = variant.supplier_base_cost ?? null;
  const effective = ownCost ?? productBaseCost ?? null;

  const save = async () => {
    const n = parseNum(cost.trim());
    if (n === null || n <= 0) {
      error('قیمت عمده تنوع باید عددی مثبت به تومان باشد.');
      return;
    }
    setSaving(true);
    try {
      const res = await supplierApi.updateVariantPricing(productId, variant.id, { supplierBaseCost: n });
      if (isAmendment(res)) { success(pendingAmendmentMessage); return; }
      if (res && res.status === 'pending_review') {
        // Governed increase queued for management review (HTTP 202):
        // the stored cost has NOT changed, so warn with the server's
        // own message and let the parent refresh the pending chip
        // instead of reporting a save.
        warning(res.message || 'درخواست افزایش قیمت برای بررسی مدیریت ثبت شد.');
        onReviewQueued?.();
        return;
      }
      success('قیمت عمده این تنوع ذخیره شد.');
      onSaved({ ...variant, supplier_base_cost: res?.supplier_base_cost ?? n });
    } catch (e: any) {
      error(e?.message || 'ذخیره قیمت عمده تنوع انجام نشد.');
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    setClearing(true);
    try {
      const updated = await supplierApi.updateVariantPricing(productId, variant.id, { clear: true });
      if (isAmendment(updated)) { success(pendingAmendmentMessage); return; }
      success('قیمت اختصاصی حذف شد؛ این تنوع از قیمت عمده کالا ارث می‌برد.');
      onSaved({ ...variant, supplier_base_cost: updated.supplier_base_cost ?? null });
    } catch (e: any) {
      error(e?.message || 'حذف قیمت اختصاصی انجام نشد.');
    } finally {
      setClearing(false);
    }
  };

  return <details className="supply-detail">
    <summary>قیمت عمده {pendingReview && <span className="supply-tag">در حال بررسی</span>}</summary>
    <div className="supply-form">
      <p className="merchant-meta">{effective !== null ?
        <>قیمت فعلی <strong>{fa(effective)} تومان</strong>{ownCost === null && ' (از کالا)'}</> : 'هنوز قیمتی ثبت نشده است.'}</p>
      <label className="supply-field">قیمت این مدل (تومان)
        <GroupedInput value={faText(cost)} onValueChange={setCost}
          placeholder={productBaseCost != null ? fa(productBaseCost) : '—'} aria-label="قیمت عمده تنوع" />
      </label>
      <div className="merchant-line">
        <PanelAction secondary onClick={save} pending={saving} disabled={clearing} title={clearing ? 'در حال حذف قیمت…' : undefined}>ذخیرهٔ قیمت</PanelAction>
        {ownCost !== null && <PanelAction secondary onClick={clear} pending={clearing} disabled={saving} title={saving ? 'در حال ثبت قیمت…' : undefined}>
          بازگشت به قیمت کالا
        </PanelAction>}
      </div>
    </div>
  </details>;
};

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

// P0/P1(c)/P2(b) per-variant details for a PUBLISHED variant. Physicals
// save via PUT .../variants/{vid}/physical and the sale via PUT
// .../variants/{vid}/sale (a sale is a price *decrease*, so it needs no
// price-increase governance). Images use the variant gallery endpoints.
// Classes have NO post-publication endpoint in v1 (P2(b) spec), so they
// render read-only here with that note — they are set at propose time.
const VariantPublishedDetails: React.FC<{
  productId: string;
  variant: VariantRow;
  onSaved: (v: VariantRow) => void;
}> = ({ productId, variant, onSaved }) => {
  const { error, success } = useToast();
  const [images, setImages] = useState<{ id: string; url: string }[] | null>(null);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [weight, setWeight] = useState(variant.weight_grams != null ? String(variant.weight_grams) : '');
  const [lenCm, setLenCm] = useState(variant.length_mm != null ? String(variant.length_mm / 10) : '');
  const [widCm, setWidCm] = useState(variant.width_mm != null ? String(variant.width_mm / 10) : '');
  const [heiCm, setHeiCm] = useState(variant.height_mm != null ? String(variant.height_mm / 10) : '');
  const [physicalSaving, setPhysicalSaving] = useState(false);
  const [sale, setSale] = useState(variant.sale_price != null ? String(variant.sale_price) : '');
  const [saleFrom, setSaleFrom] = useState(variant.sale_from ? variant.sale_from.slice(0, 16) : '');
  const [saleTo, setSaleTo] = useState(variant.sale_to ? variant.sale_to.slice(0, 16) : '');
  const [saleSaving, setSaleSaving] = useState(false);

  const [imagesError, setImagesError] = useState('');
  const [deleting, setDeleting] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const loadImages = async (refresh = false) => {
    if ((!refresh && images !== null) || imagesLoading) return;
    setImagesError('');
    setImagesLoading(true);
    try {
      const data = await supplierApi.getVariantImages(productId, variant.id);
      setImages(data.map((it: any) => typeof it === 'string' ? { id: it, url: it } : { id: String(it.id ?? it.imageUrl ?? it.image_url ?? ''), url: it.imageUrl ?? it.image_url ?? '' }).filter((r) => r.url));
    } catch {
      setImagesError('تصویرهای این مدل دریافت نشدند.');
    } finally {
      setImagesLoading(false);
    }
  };

  const parseNum = (s: string): number | null => {
    const d = inputAmount(s);
    if (!/^\d+$/.test(d)) return null;
    return parseInt(d, 10);
  };

  const savePhysical = async () => {
    const w = weight.trim() === '' ? null : parseNum(weight);
    if (weight.trim() !== '' && (w === null || w < 1 || w > 100000)) { error('وزن تنوع باید عدد صحیح بین ۱ تا ۱۰۰٬۰۰۰ گرم باشد.'); return; }
    const dims = [lenCm, widCm, heiCm];
    const filled = dims.filter((d) => d.trim() !== '').length;
    if (filled > 0 && filled < 3) { error('ابعاد تنوع را کامل وارد کنید: طول، عرض و ارتفاع (سانتی‌متر).'); return; }
    const mms: (number | null)[] = [null, null, null];
    if (filled === 3) {
      for (let i = 0; i < 3; i++) {
        const n = parseNum(dims[i]);
        if (n === null || n < 1 || n > 300) { error('ابعاد تنوع را کامل وارد کنید: طول، عرض و ارتفاع (سانتی‌متر).'); return; }
        mms[i] = n * 10;
      }
    }
    setPhysicalSaving(true);
    try {
      const receipt = await supplierApi.updateVariantPhysical(productId, variant.id, { weightGrams: w, lengthMm: mms[0], widthMm: mms[1], heightMm: mms[2] });
      if (isAmendment(receipt)) { success(pendingAmendmentMessage); return; }
      success('وزن و ابعاد این تنوع ذخیره شد.');
      onSaved({ ...variant, weight_grams: w, length_mm: mms[0], width_mm: mms[1], height_mm: mms[2] });
    } catch (e: any) {
      error(e?.message || 'ذخیره وزن و ابعاد انجام نشد.');
    } finally {
      setPhysicalSaving(false);
    }
  };

  const saveSale = async () => {
    const s = sale.trim() === '' ? null : parseNum(sale);
    if (sale.trim() !== '' && (s === null || s <= 0)) { error('قیمت حراج تنوع را درست وارد کنید.'); return; }
    const from = saleFrom ? new Date(saleFrom).getTime() : NaN;
    const to = saleTo ? new Date(saleTo).getTime() : NaN;
    if (saleFrom && !Number.isFinite(from)) { error('تاریخ شروع حراج معتبر نیست.'); return; }
    if (saleTo && !Number.isFinite(to)) { error('تاریخ پایان حراج معتبر نیست.'); return; }
    if (Number.isFinite(from) && Number.isFinite(to) && !(from < to)) { error('تاریخ پایان حراج باید بعد از تاریخ شروع باشد.'); return; }
    setSaleSaving(true);
    try {
      const receipt = await supplierApi.updateVariantSale(productId, variant.id, {
        salePrice: s,
        saleFrom: saleFrom ? new Date(saleFrom).toISOString() : null,
        saleTo: saleTo ? new Date(saleTo).toISOString() : null,
      });
      if (isAmendment(receipt)) { success(pendingAmendmentMessage); return; }
      success(s === null ? 'حراج این تنوع حذف شد.' : 'حراج این تنوع ذخیره شد.');
      onSaved({ ...variant, sale_price: s, sale_from: saleFrom ? new Date(saleFrom).toISOString() : null, sale_to: saleTo ? new Date(saleTo).toISOString() : null });
    } catch (e: any) {
      error(e?.message || 'ذخیره حراج انجام نشد.');
    } finally {
      setSaleSaving(false);
    }
  };

  const upload = async (files: File[]) => {
    for (const file of files) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { error('فرمت تصویر نامعتبر است. فقط فرمت‌های JPG، PNG و WEBP مجاز هستند.'); return; }
      if (file.size > 2 * 1024 * 1024) { error('حجم هر فایل تصویر نباید بیشتر از ۲ مگابایت باشد.'); return; }
    }
    if ((images?.length ?? 0) + files.length > 4) { error('حداکثر ۴ تصویر برای هر تنوع مجاز است.'); return; }
    setUploading(true);
    try {
      const receipt = await supplierApi.uploadVariantImages(productId, variant.id, files);
      if (isAmendment(receipt)) { success(pendingAmendmentMessage); return; }
      success(`${fa(files.length)} تصویر تنوع بارگذاری شد.`);
      setImages(null);
      await loadImages(true);
    } catch (e: any) {
      error(e?.message || 'آپلود تصویر تنوع انجام نشد.');
    } finally {
      setUploading(false);
    }
  };

  async function removeImage(id: string) {
    setDeleting(id);
    try {
      const receipt = await supplierApi.deleteVariantImage(productId, variant.id, id);
      if (isAmendment(receipt)) { success(pendingAmendmentMessage); return; }
      setImages(prev => (prev ?? []).filter(r => r.id !== id));
    } catch (e: any) {
      error(e?.message || 'حذف تصویر انجام نشد.');
    } finally { setDeleting(''); }
  }

  return <>
    <details className="supply-detail" onToggle={event => { if (event.currentTarget.open) void loadImages(); }}>
      <summary>تصویرهای مدل</summary>
      <SupplierResourceState loading={imagesLoading} rows={1} media label="دریافت تصویرهای مدل…" error={imagesError} retry={() => void loadImages(true)} />
      {images && !imagesLoading && !imagesError && <div className="supply-form">
        {!images.length && <p>تصویر جداگانه‌ای ثبت نشده است. تصویر کالا نمایش داده می‌شود.</p>}
        {images.map((img, i) => <div key={img.id} className="supply-between">
          <MerchantImage src={img.url} alt={`تصویر مدل ${fa(i + 1)}`} className="supply-photo" />
          <span>{i === 0 ? 'تصویر شاخص' : `تصویر ${fa(i + 1)}`}</span>
          <PanelAction secondary onClick={() => void removeImage(img.id)} pending={deleting === img.id}
            disabled={!!deleting || uploading} title={deleting || uploading ? 'در حال تغییر تصویرها…' : undefined}
            aria-label={`حذف تصویر ${fa(i + 1)}`}><Trash2 aria-hidden size={16} />حذف</PanelAction>
        </div>)}
        <input hidden ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => {
          const files = Array.from(event.target.files ?? []);
          if (files.length) void upload(files);
          event.target.value = '';
        }} />
        <PanelAction secondary onClick={() => fileInput.current?.click()} pending={uploading}
          reason={deleting ? 'در حال حذف تصویر…' : images.length >= 4 ? 'برای افزودن تصویر تازه، یکی از چهار تصویر را حذف کنید.' : undefined}>
          افزودن تصویر
        </PanelAction>
      </div>}
    </details>
    <details className="supply-detail">
      <summary>وزن و ابعاد</summary>
      <div className="supply-form">
        <div className="merchant-line">
          <strong>مشخصات بسته‌بندی</strong>
          <HelpExplainer title="مشخصات بسته‌بندی" text="اگر وزن یا هر سه بُعد را خالی بگذارید، از مشخصات کالا استفاده می‌شود. کلاس حمل‌ونقل و مالیات فقط هنگام پیشنهاد مدل قابل تغییرند." />
        </div>
        <div className="supply-pair">
          <label className="supply-field">وزن (گرم)<GroupedInput value={weight} onValueChange={setWeight} placeholder="از کالا" /></label>
          <label className="supply-field">طول (سانتی‌متر)<GroupedInput value={lenCm} onValueChange={setLenCm} placeholder="از کالا" /></label>
          <label className="supply-field">عرض (سانتی‌متر)<GroupedInput value={widCm} onValueChange={setWidCm} placeholder="از کالا" /></label>
          <label className="supply-field">ارتفاع (سانتی‌متر)<GroupedInput value={heiCm} onValueChange={setHeiCm} placeholder="از کالا" /></label>
        </div>
        <p className="merchant-meta">حمل‌ونقل {variant.shipping_class || 'پیش‌فرض'} · مالیات {variant.tax_class || 'پیش‌فرض'}</p>
        <PanelAction secondary onClick={savePhysical} pending={physicalSaving}>ذخیرهٔ وزن و ابعاد</PanelAction>
      </div>
    </details>
    <details className="supply-detail">
      <summary>حراج</summary>
      <div className="supply-form">
        <label className="supply-field">قیمت نهایی مشتری (تومان)
          <GroupedInput value={faText(sale)} onValueChange={setSale} placeholder="بدون حراج" />
        </label>
        <div className="supply-pair">
          <MerchantDateTime label="شروع حراج" value={saleFrom} onChange={setSaleFrom} />
          <MerchantDateTime label="پایان حراج" value={saleTo} onChange={setSaleTo} />
        </div>
        <PanelAction secondary onClick={saveSale} pending={saleSaving}>{!sale && variant.sale_price != null ? 'حذف حراج' : 'ذخیرهٔ حراج'}</PanelAction>
      </div>
    </details>
  </>;
};

function ModelAttributes({ attrs, change }: { attrs: CustomAttr[]; change: (attrs: CustomAttr[]) => void }) {
  function update(index: number, patch: Partial<CustomAttr>) {
    change(attrs.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  return <>
    {attrs.map((attr, index) => <div key={index} className="supply-between">
      <div className="supply-pair">
        <label className="supply-field">ویژگی<input value={attr.key} onChange={e => update(index, { key: e.target.value })} /></label>
        <label className="supply-field">مقدار<input value={attr.value} onChange={e => update(index, { value: e.target.value })} /></label>
      </div>
      <button type="button" aria-label={`حذف ویژگی ${fa(index + 1)}`} onClick={() => change(attrs.filter((_, i) => i !== index))}>
        <Trash2 aria-hidden size={20} />
      </button>
    </div>)}
    <div className="merchant-links">
      <button type="button" onClick={() => change([...attrs, { key: '', value: '' }])}>افزودن ویژگی دلخواه</button>
    </div>
  </>;
}

export const SupplierVariantsModal: React.FC<{
  productId: string;
  productTitle: string;
  productBaseCost?: number | null;
  onClose: () => void;
  onChanged?: () => void;
  onUnitCountsLoaded?: (productId: string, counts: Record<string, number>) => void;
}> = ({ productId, productTitle, productBaseCost, onClose, onChanged, onUnitCountsLoaded }) => {
  const { success, error } = useToast();
  const [variants, setVariants] = useState<VariantRow[]>([]);
  const [unitCounts, setUnitCounts] = useState<VariantUnitCounts>({ counts: {}, errors: {} });
  const loadVersion = useRef(0);
  const [spn, setSpn] = useState('');
  const [labels, setLabels] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [singleName, setSingleName] = useState('');
  const [singleAttrs, setSingleAttrs] = useState<Record<string, string>>({ رنگ: '', سایز: '' });
  const [singleCustom, setSingleCustom] = useState<CustomAttr[]>([]);
  const [singleSaving, setSingleSaving] = useState(false);
  const [bulkRows, setBulkRows] = useState([emptyBulkRow(), emptyBulkRow()]);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [printSelection, setPrintSelection] = useState<VariantRow | 'all' | null>(null);
  const [priceIncreases, setPriceIncreases] = useState<SupplierPriceIncreaseDto[]>([]);
  const [loadError, setLoadError] = useState('');
  const [labelsError, setLabelsError] = useState(false);
  const [reviewsError, setReviewsError] = useState(false);
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const reloadPriceIncreases = useCallback(() => {
    setReviewsError(false);
    setReviewsLoading(true);
    supplierApi.getPriceIncreases().then(setPriceIncreases).catch(() => setReviewsError(true)).finally(() => setReviewsLoading(false));
  }, []);
  useEffect(() => { reloadPriceIncreases(); }, [reloadPriceIncreases]);
  const pendingVariantIds = new Set(
    priceIncreases
      .filter((row) => row.status === 'pending' && row.productId === productId && row.variantId)
      .map((row) => row.variantId as string),
  );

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

  const collectSingleAttrs = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const k of ATTR_KEYS) {
      const v = (singleAttrs[k] || '').trim();
      if (v) out[k] = v;
    }
    for (const c of singleCustom) {
      if (c.key.trim() && c.value.trim()) out[c.key.trim()] = c.value.trim();
    }
    return out;
  };

  const submitSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!singleName.trim()) {
      error('نام تنوع را وارد کنید.');
      return;
    }
    setSingleSaving(true);
    try {
      const res: any = await supplierApi.createVariant(productId, { variant_name: singleName.trim(), attributes: collectSingleAttrs() });
      if (res?.pendingReview) {
        success('درخواست ثبت تنوع در صف بازبینی قرار گرفت؛ پس از تأیید، کد SPNC صادر می‌شود.');
      } else {
        success(`تنوع «${res.variant_name}» با SPNC ‏${res.spnc}‏ ثبت شد.`);
      }
      setSingleName('');
      setSingleAttrs({ رنگ: '', سایز: '' });
      setSingleCustom([]);
      setFormOpen(false);
      onChanged?.();
      await load();
    } catch (err: any) {
      error(err?.message || 'ثبت تنوع انجام نشد.');
    } finally {
      setSingleSaving(false);
    }
  };

  const submitBulk = async (e: React.FormEvent) => {
    e.preventDefault();
    const rows = bulkRows.filter((r) => r.name.trim() !== '');
    if (rows.length === 0) {
      error('حداقل نام یک تنوع را وارد کنید.');
      return;
    }
    if (rows.length > MAX_BULK) {
      error(`در هر درخواست حداکثر ${fa(MAX_BULK)} تنوع می‌توانید ثبت کنید.`);
      return;
    }
    const seen = new Set<string>();
    for (const r of rows) {
      const name = r.name.trim();
      if (seen.has(name)) {
        error(`نام تنوع «${name}» در همین فهرست تکرار شده است.`);
        return;
      }
      seen.add(name);
      if (variants.some((v) => v.variant_name === name)) {
        error(`تنوع «${name}» از قبل برای این محصول ثبت شده است.`);
        return;
      }
    }
    setBulkSaving(true);
    try {
      const res: any = await supplierApi.createVariantsBulk(productId, rows.map((r) => {
        const attrs: Record<string, string> = {};
        if (r.color.trim()) attrs['رنگ'] = r.color.trim();
        if (r.size.trim()) attrs['سایز'] = r.size.trim();
        for (const c of r.custom) {
          if (c.key.trim() && c.value.trim()) attrs[c.key.trim()] = c.value.trim();
        }
        return { variant_name: r.name.trim(), attributes: attrs };
      }));
      if (isAmendment(res)) { success(pendingAmendmentMessage); return; }
      success(`${fa(res.count || rows.length)} تنوع ثبت شد؛ کد SPNC همه با هم صادر شد.`);
      setBulkRows([emptyBulkRow(), emptyBulkRow()]);
      setFormOpen(false);
      onChanged?.();
      await load();
    } catch (err: any) {
      error(err?.message || 'ثبت گروهی تنوع‌ها انجام نشد.');
    } finally {
      setBulkSaving(false);
    }
  };

  const saving = singleSaving || bulkSaving;
  const updateVariant = (updated: VariantRow) => setVariants(prev => prev.map(row => row.id === updated.id ? updated : row));
  function updateBulk(index: number, patch: Partial<ReturnType<typeof emptyBulkRow>>) {
    setBulkRows(prev => prev.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  const add = <PanelAction onClick={() => setFormOpen(true)}><Plus aria-hidden size={20} />مدل تازه</PanelAction>;

  return (
    <>
      <SupplierDialog wide titleId="supply-model-title" onDismiss={saving ? undefined : onClose}>
        <SupplyDialogTitle id="supply-model-title" title={formOpen ? 'مدل تازه' : 'مدل‌های این کالا'}
          detail={productTitle} onClose={onClose} busy={saving}
          help="برای رنگ یا اندازهٔ متفاوت یک مدل بسازید. در ثبت گروهی، مدیر همهٔ مدل‌ها را با هم بررسی می‌کند. پس از تأیید، موجودی هر مدل با ارسال محموله به انبار ثبت می‌شود." />
        <div className="supply-form">
          {formOpen ? <>
            <div className="merchant-tabs">
              <button type="button" aria-pressed={mode === 'single'} disabled={saving} title={saving ? 'در حال ثبت…' : undefined} onClick={() => setMode('single')}>ثبت تکی</button>
              <button type="button" aria-pressed={mode === 'bulk'} disabled={saving} title={saving ? 'در حال ثبت…' : undefined} onClick={() => setMode('bulk')}>ثبت گروهی</button>
            </div>
            {mode === 'single' ? <form onSubmit={submitSingle} className="supply-form">
              <label className="supply-field">نام مدل<input value={singleName} onChange={e => setSingleName(e.target.value)} required /></label>
              <div className="supply-pair">
                {ATTR_KEYS.map(k => <label key={k} className="supply-field">{k}
                  <input value={singleAttrs[k] || ''} onChange={e => setSingleAttrs(prev => ({ ...prev, [k]: e.target.value }))} />
                </label>)}
              </div>
              <ModelAttributes attrs={singleCustom} change={setSingleCustom} />
              <PanelAction type="submit" pending={singleSaving} reason={!singleName.trim() ? 'نام مدل را وارد کنید.' : undefined}>ثبت تنوع</PanelAction>
            </form> : <form onSubmit={submitBulk} className="supply-form">
              <ol className="supply-rows">
                {bulkRows.map((row, idx) => <li key={idx} className="supply-form">
                  <div className="supply-between">
                    <strong>مدل {fa(idx + 1)}</strong>
                    {bulkRows.length > 1 && <button type="button" onClick={() => setBulkRows(prev => prev.filter((_, j) => j !== idx))}
                      aria-label={`حذف ردیف ${fa(idx + 1)}`}><Trash2 aria-hidden size={20} /></button>}
                  </div>
                  <label className="supply-field">نام مدل<input value={row.name} onChange={e => updateBulk(idx, { name: e.target.value })} /></label>
                  <div className="supply-pair">
                    <label className="supply-field">رنگ<input value={row.color} onChange={e => updateBulk(idx, { color: e.target.value })} /></label>
                    <label className="supply-field">سایز<input value={row.size} onChange={e => updateBulk(idx, { size: e.target.value })} /></label>
                  </div>
                  <ModelAttributes attrs={row.custom} change={custom => updateBulk(idx, { custom })} />
                </li>)}
              </ol>
              <PanelAction secondary reason={bulkRows.length >= MAX_BULK ? 'فهرست به حداکثر تعداد مدل رسیده است.' : undefined}
                onClick={() => setBulkRows(prev => [...prev, emptyBulkRow()])}>
                افزودن ردیف تنوع ({fa(bulkRows.length)} از {fa(MAX_BULK)})
              </PanelAction>
              <PanelAction type="submit" pending={bulkSaving} reason={bulkRows.some(row => row.name.trim()) ? undefined : 'نام یک مدل را وارد کنید.'}>
                ارسال گروهی برای بازبینی
              </PanelAction>
            </form>}
            <PanelAction secondary onClick={() => setFormOpen(false)} disabled={saving} title={saving ? 'در حال ثبت…' : undefined}>بازگشت به مدل‌ها</PanelAction>
          </> : <>
            <SupplierResourceState loading={loading} label="دریافت مدل‌ها…" error={loadError} retry={() => void load()} />
            {!loading && !loadError && <>
              <div className="supply-between">
                <strong>{fa(variants.length)} مدل ثبت‌شده</strong>
                {spn && <span className="merchant-meta">کد کالا <bdi dir="ltr">{spn}</bdi></span>}
              </div>
              <div className="merchant-line">
                {variants.length > 0 && add}
                <PanelAction secondary onClick={() => setPrintSelection('all')}>
                  <Printer aria-hidden size={20} />چاپ برچسب
                </PanelAction>
              </div>
              {labelsError && <PanelIssue retry={() => void load()}>برچسب‌های مدل‌ها دریافت نشدند.</PanelIssue>}
              {reviewsLoading ? <PanelLoading rows={1} label="دریافت وضعیت قیمت‌ها…" /> :
                reviewsError && <PanelIssue retry={reloadPriceIncreases}>وضعیت درخواست‌های قیمت دریافت نشد.</PanelIssue>}
              {!variants.length ? <SupplierEmptyState title="هنوز مدلی ثبت نشده است." description="برای هر رنگ یا اندازه، یک مدل بسازید." action={add} /> :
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
                    <ModelEditor productId={productId} model={v} />
                    <VariantCostEditor productId={productId} variant={v} productBaseCost={productBaseCost} pendingReview={pendingVariantIds.has(v.id)}
                      onReviewQueued={reloadPriceIncreases} onSaved={updateVariant} />
                    <VariantCartLimits productId={productId} variant={v} onSaved={updateVariant} />
                    <VariantPublishedDetails productId={productId} variant={v} onSaved={updateVariant} />
                  </article>)}
                </div>}
            </>}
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
