import { ProposalSelect } from './ProposalSelect';
import { MerchantDateTime } from '../common/MerchantDateTime';
import React, { useEffect, useId, useState } from 'react';
import { catalogApi } from '../../services/catalogApi';
import { supplierApi } from '../../services/supplierApi';
import type { CatalogProductAttribute, ProductAttribute, ProductSchema } from '../../types/productSchema';
import { MAX_PRODUCT_COMBINATIONS, MAX_MATRIX_ROWS } from '../../types/productSchema';
import { buildProductMatrix, DraftProductSKU, newUuid, selectionKey } from '../../services/productModel';
import { normalizePersian } from '../../services/categorySuggest';
import { Search, Trash2 } from 'lucide-react';
import { MerchantImage, fa, faText, inputDigits, PanelAction, PanelIssue, PanelLoading } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';

const lockedField = 'فقط موارد ردشده در بازبینی قابل ویرایش‌اند.';

// Grouped digits are only for display.
// state stays raw Latin digits; only the DISPLAYED value is grouped
// with ٬ (U+066C) and Persian digits. serializeProductDraft expects
// raw digits, so nothing downstream ever sees the separators.
export const formatSep = (raw: string): string => {
  const digits = parseSep(raw);
  return faText(digits.replace(/\B(?=(\d{3})+(?!\d))/g, '٬'));
};

export const parseSep = (raw: string): string => inputDigits(raw).replace(/[^0-9]/g, '');

type SaleDraft = Pick<DraftProductSKU, 'saleEnabled' | 'salePrice' | 'saleFrom' | 'saleTo'>;

export function SupplierSaleFields({ sale, onChange, model, disabled, storedDates }: {
  sale: SaleDraft;
  onChange: (patch: Partial<SaleDraft>) => void;
  model?: string;
  disabled?: boolean;
  storedDates?: boolean;
}) {
  const enabled = !!(sale.saleEnabled || sale.salePrice);
  const suffix = model ? ' تنوع ' + model : '';
  const title = disabled ? lockedField : undefined;
  const displayedDate = (value: string) => {
    if (!storedDates || !value) return value;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  return <div className="supply-form">
    <label className="merchant-line">
      <input type="checkbox" checked={enabled} disabled={disabled} title={title} aria-label={'فعال کردن حراج' + suffix}
        onChange={event => onChange(event.target.checked ? { saleEnabled: true } :
          { saleEnabled: false, salePrice: '', saleFrom: '', saleTo: '' })} />
      فعال کردن حراج
    </label>
    {enabled && <>
      <p className="merchant-meta">قیمت نهایی خریدار باید مضرب ۱۰۰ تومان، بالاتر از قیمت مرجع و کمتر از قیمت عادی فروشگاه مرکزی باشد.</p>
      <div className="supply-pair">
        <label className="supply-field">قیمت تخفیف‌دار (تومان)
          <input aria-label={'قیمت حراج' + suffix} disabled={disabled} title={title} inputMode="numeric"
            className="supply-input" value={formatSep(sale.salePrice)} onChange={event => onChange({ saleEnabled: true, salePrice: parseSep(event.target.value) })} />
        </label>
        {(['saleFrom', 'saleTo'] as const).map(key => {
          const label = key === 'saleFrom' ? 'شروع حراج' : 'پایان حراج';
          return <MerchantDateTime key={key} label={label} name={label + suffix} disabled={disabled} title={title}
            value={displayedDate(sale[key])} onChange={value => onChange({ [key]: storedDates && value ? new Date(value).toISOString() : value })} />;
        })}
      </div>
    </>}
  </div>;
}

// P2(b) class vocabularies — the backend enum (P2(b) spec). Until the
// backend serves a list, these fixed options are what is stored; the
// classes are never displayed on the PDP.
export const SHIPPING_CLASS_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'پیش‌فرض (ارث از کالا)' },
  { value: 'standard', label: 'استاندارد' },
  { value: 'fragile', label: 'شکننده' },
  { value: 'oversized', label: 'بزرگ‌ابعاد' },
  { value: 'heavy', label: 'سنگین' },
  { value: 'cold_chain', label: 'یخچالی' },
];
export const TAX_CLASS_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'پیش‌فرض (ارث از کالا)' },
  { value: 'standard', label: 'استاندارد' },
  { value: 'reduced', label: 'کاهش‌یافته' },
  { value: 'zero', label: 'صفر' },
  { value: 'exempt', label: 'معاف' },
];

type SKUDetailField = 'stock' | 'supplier_base_cost' | 'weight_grams' | 'dimensions' | 'sale_price' | 'image' | 'shipping_class' | 'tax_class';

export function applyDraftBulkValues(
  rows: DraftProductSKU[], field: SKUDetailField, patch: Partial<DraftProductSKU>,
  canEdit: (id: string, field: SKUDetailField) => boolean,
): DraftProductSKU[] {
  return rows.map(row => row.active && row.selected !== false && canEdit(row.id, field) ? { ...row, ...patch } : row);
}

const BULK_FIELDS = {
  supplier_base_cost: { label: 'قیمت پیشنهادی شما (تومان)', inputs: { cost: 'قیمت پیشنهادی شما (تومان)' } },
  stock: { label: 'موجودی', inputs: { stock: 'تعداد موجودی' } },
  weight_grams: { label: 'وزن (گرم)', inputs: { weightGrams: 'وزن (گرم)' }, inherits: true, max: 100000 },
  dimensions: { label: 'ابعاد (سانتی‌متر)', inputs: { lengthCm: 'طول', widthCm: 'عرض', heightCm: 'ارتفاع' }, inherits: true, max: 300 },
  shipping_class: { label: 'کلاس حمل‌ونقل', inputs: { shippingClass: 'کلاس حمل‌ونقل' }, options: SHIPPING_CLASS_OPTIONS },
  tax_class: { label: 'کلاس مالیاتی', inputs: { taxClass: 'کلاس مالیاتی' }, options: TAX_CLASS_OPTIONS },
};

function BulkSKUDetails({ rows, onRows, canEdit }: {
  rows: DraftProductSKU[];
  onRows: (rows: DraftProductSKU[]) => void;
  canEdit: (id: string, field: SKUDetailField) => boolean;
}) {
  type Field = keyof typeof BULK_FIELDS;
  const [choice, setChoice] = useState<Field | ''>('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [inherit, setInherit] = useState(false);
  const [applied, setApplied] = useState(0);
  const selected = rows.filter(row => row.active && row.selected !== false);
  const fields = (Object.keys(BULK_FIELDS) as Field[]).filter(field => selected.some(row => canEdit(row.id, field)));
  if (!fields.length) return null;

  const field = choice && fields.includes(choice) ? choice : '';
  const config = field ? BULK_FIELDS[field] : null;
  const inputs = Object.entries(config?.inputs ?? {});
  const count = field ? selected.filter(row => canEdit(row.id, field)).length : 0;
  const inherited = !!(config && 'inherits' in config && inherit);
  const options = config && 'options' in config ? config.options : null;
  const limit = config && 'max' in config ? config.max : Number.MAX_SAFE_INTEGER;
  const valid = !!config && (inherited || !!options || inputs.every(([key]) => {
    const value = values[key];
    const number = Number(value);
    return !!value && Number.isSafeInteger(number) && number >= (field === 'stock' ? 0 : 1) && number <= limit;
  }));
  const apply = () => {
    if (!field || !valid) return;
    const patch = Object.fromEntries(inputs.map(([key]) => [key, inherited ? '' : values[key] ?? '']));
    onRows(applyDraftBulkValues(rows, field, patch, canEdit));
    setApplied(count);
  };
  const inputClass = 'supply-input';
  return <div className="supply-form">
    <label className="supply-field">ویرایش گروهی تنوع‌ها
      <ProposalSelect aria-label="فیلد ویرایش گروهی" value={field} onPick={next => {
        setChoice(next as Field | '');
        setValues({});
        setInherit(false);
        setApplied(0);
      }} className={inputClass}>
        <option value="">انتخاب فیلد</option>
        {fields.map(key => <option key={key} value={key}>{BULK_FIELDS[key].label}</option>)}
      </ProposalSelect>
    </label>
    {field && config && <>
      {'inherits' in config && <label className="merchant-line">
        <input type="checkbox" checked={inherit} onChange={event => { setInherit(event.target.checked); setApplied(0); }} />
        استفاده از مقدار مشترک کالا
      </label>}
      {!inherited && <div className="merchant-fields">{inputs.map(([key, label]) => (
        <label key={key} className="supply-field">{label}
          {options ? <ProposalSelect aria-label={label} value={values[key] ?? ''} className={inputClass} onPick={next => { setValues({ [key]: next }); setApplied(0); }}>
            {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </ProposalSelect> : <input inputMode="numeric" className={inputClass} value={formatSep(values[key] ?? '')}
            onChange={event => { setValues({ ...values, [key]: parseSep(event.target.value) }); setApplied(0); }} />}
        </label>
      ))}</div>}
      <div className="supply-between">
        <p className="merchant-meta" role="status">{applied > 0 ? 'برای ' + applied.toLocaleString('fa-IR') + ' تنوع اعمال شد.' : count.toLocaleString('fa-IR') + ' تنوع فعال و قابل ویرایش'}</p>
        <PanelAction secondary reason={!valid ? 'مقدار معتبر را وارد کنید.' : undefined} onClick={apply}>اعمال گروهی</PanelAction>
      </div>
    </>}
  </div>;
}

// P0/P1(c)/P2(b) per-variant details, collapsed by default so matrix
// rows stay as compact as today. Shared by the propose form (draft
// rows) and the published-variants modal (via the same field names).
export function VariantDetailsEditor({ row, onChange, sessionToken, canEdit, onError }: {
  row: DraftProductSKU;
  onChange: (patch: Partial<DraftProductSKU>) => void;
  sessionToken?: string;
  canEdit: (field: SKUDetailField) => boolean;
  onError: (message: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const toLatin = inputDigits;
  const fileInput = React.useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState('');
  const numInput = (value: string, patch: (v: string) => void) => ({
    value: formatSep(value), inputMode: 'numeric' as const,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => patch(toLatin(e.target.value).replace(/[^0-9]/g, '')),
  });
  const uploadFiles = async (files: File[]) => {
    if (!canEdit('image')) return;
    if (row.imageUrl && row.images.length >= 3) { onError('هر تنوع حداکثر ۱ تصویر اصلی و ۳ تصویر گالری دارد.'); return; }
    for (const file of files) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { onError('فرمت تصویر نامعتبر است. فقط فرمت‌های JPG، PNG و WEBP مجاز هستند.'); return; }
      if (file.size > 2 * 1024 * 1024) { onError('حجم هر فایل تصویر نباید بیشتر از ۲ مگابایت باشد.'); return; }
    }
    setUploadError('');
    setUploading(true);
    try {
      let hero = row.imageUrl;
      const gallery = [...row.images];
      for (const file of files) {
        const { imageUrl } = await supplierApi.uploadVariantImage(file, sessionToken);
        if (!hero) hero = imageUrl;
        else if (gallery.length < 3) gallery.push(imageUrl);
      }
      onChange({ imageUrl: hero, images: gallery });
    } catch (cause: unknown) {
      setUploadError(cause instanceof Error ? cause.message : 'خطا در آپلود تصویر');
    } finally {
      setUploading(false);
    }
  };
  const canImage = canEdit('image');
  const inputCls = 'supply-input';
  const imageTitle = !canImage ? lockedField : uploading ? 'در حال بارگذاری…' : undefined;
  return (
    <details className="supply-detail">
      <summary>تصویر، وزن و مشخصات این تنوع</summary>
      <div className="supply-form">
        <div className="merchant-line">
          <strong>تصویر تنوع</strong>
          <HelpExplainer title="تصویر تنوع" text="هر مدل یک تصویر شاخص و حداکثر سه تصویر دیگر دارد. اگر تصویری انتخاب نکنید، تصویر کالا نمایش داده می‌شود." />
        </div>
        {!row.imageUrl && !row.images.length && <p className="merchant-meta">تصویر جداگانه‌ای انتخاب نشده است.</p>}
        {row.imageUrl && <div className="supply-between">
          <MerchantImage className="supply-photo" src={row.imageUrl} alt="تصویر اصلی تنوع" />
          <span className="supply-tag">شاخص</span>
          <button type="button" disabled={!!imageTitle} title={imageTitle} onClick={() => onChange({ imageUrl: row.images[0] ?? '', images: row.images.slice(1) })}
            aria-label="حذف تصویر اصلی تنوع"><Trash2 aria-hidden size={20} /></button>
        </div>}
        {row.images.map((src, i) => <div key={i} className="supply-between">
          <MerchantImage className="supply-photo" src={src} alt={`تصویر گالری ${fa(i + 1)} تنوع`} />
          <button type="button" disabled={!!imageTitle} title={imageTitle} onClick={() => onChange({
            imageUrl: src, images: [row.imageUrl, ...row.images.filter((_, j) => j !== i)].filter(Boolean)
          })}>شاخص شود</button>
          <button type="button" disabled={!!imageTitle} title={imageTitle} onClick={() => onChange({ images: row.images.filter((_, j) => j !== i) })}
            aria-label={`حذف تصویر گالری ${fa(i + 1)} تنوع`}><Trash2 aria-hidden size={20} /></button>
        </div>)}
        {uploadError && <p role="alert">{uploadError}</p>}
        <input hidden ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={!!imageTitle}
          onChange={event => {
            const files = Array.from(event.target.files ?? []);
            if (files.length) void uploadFiles(files);
            event.target.value = '';
          }} />
        <PanelAction secondary pending={uploading} reason={!canImage ? lockedField :
          row.imageUrl && row.images.length >= 3 ? 'برای تصویر جدید، یکی از تصویرهای فعلی را حذف کنید.' : undefined}
          onClick={() => fileInput.current?.click()}>{uploadError ? 'تلاش دوباره' : 'افزودن تصویر تنوع'}</PanelAction>
        <div className="supply-form supply-rule">
          <strong>وزن و ابعاد این تنوع</strong>
          <div className="supply-pair">
            <label className="supply-field">وزن (گرم)<input aria-label={'وزن تنوع ' + row.name} disabled={!canEdit('weight_grams')} title={!canEdit('weight_grams') ? lockedField : undefined} placeholder="از کالا" className={inputCls} {...numInput(row.weightGrams, (v) => onChange({ weightGrams: v }))} /></label>
            <label className="supply-field">طول (سانتی‌متر)<input aria-label={'طول تنوع ' + row.name} disabled={!canEdit('dimensions')} title={!canEdit('dimensions') ? lockedField : undefined} placeholder="از کالا" className={inputCls} {...numInput(row.lengthCm, (v) => onChange({ lengthCm: v }))} /></label>
            <label className="supply-field">عرض (سانتی‌متر)<input aria-label={'عرض تنوع ' + row.name} disabled={!canEdit('dimensions')} title={!canEdit('dimensions') ? lockedField : undefined} placeholder="از کالا" className={inputCls} {...numInput(row.widthCm, (v) => onChange({ widthCm: v }))} /></label>
            <label className="supply-field">ارتفاع (سانتی‌متر)<input aria-label={'ارتفاع تنوع ' + row.name} disabled={!canEdit('dimensions')} title={!canEdit('dimensions') ? lockedField : undefined} placeholder="از کالا" className={inputCls} {...numInput(row.heightCm, (v) => onChange({ heightCm: v }))} /></label>
          </div>

        </div>
        <div className="supply-pair">
          <label className="supply-field">کلاس حمل‌ونقل<ProposalSelect aria-label={'کلاس حمل‌ونقل تنوع ' + row.name} disabled={!canEdit('shipping_class')} title={!canEdit('shipping_class') ? lockedField : undefined} value={row.shippingClass} onPick={next => onChange({ shippingClass: next })} className={inputCls}>{SHIPPING_CLASS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</ProposalSelect></label>
          <label className="supply-field">کلاس مالیاتی<ProposalSelect aria-label={'کلاس مالیاتی تنوع ' + row.name} disabled={!canEdit('tax_class')} title={!canEdit('tax_class') ? lockedField : undefined} value={row.taxClass} onPick={next => onChange({ taxClass: next })} className={inputCls}>{TAX_CLASS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</ProposalSelect></label>
        </div>
      </div>
    </details>
  );
}
interface Props {
    categorySlug: string | null;
    productType: 'simple' | 'variable';
    schema: ProductSchema;
    onSchema: (schema: ProductSchema) => void;
    rows: DraftProductSKU[];
    onRows: (rows: DraftProductSKU[]) => void;
    brand: string;
    noBrand: boolean;
    onBrand: (brand: string) => void;
    onNoBrand: (value: boolean) => void;
    schemaEditable?: boolean;
    hideBrand?: boolean;
    compactSimple?: boolean;
    skuStructureEditable?: boolean;
    attributeListEditable?: boolean;
    canEditAttribute?: (id: string) => boolean;
    canEditSKUValue?: (id: string, field: SKUDetailField) => boolean;
    canEditSKUSelection?: (id: string, attributeID: string) => boolean;
    // Supplier session token for variant-image uploads (the propose form
    // already holds it; the editor must not fetch() the upload itself).
    sessionToken?: string;
}
// Attribute picker (checkbox list, the primary path): ticking a box
// adds the attribute at once — as a variant axis for variable
// products (so it builds combinations), as a fixed attribute for
// simple products (today's behaviour there). Unticking removes it,
// exactly like the per-attribute «حذف ویژگی» button. Pure so the
// tick-two-at-once flow is unit-testable without a DOM.
export function toggleSchemaAttribute(schema: ProductSchema, definition: CatalogProductAttribute, productType: 'simple' | 'variable', checked: boolean): ProductSchema {
    if (checked) {
        if (schema.attributes.some(a => a.id === definition.id)) return schema;
        return { version: 2, type: productType, attributes: [...schema.attributes, { ...definition, role: productType === 'variable' ? 'axis' : 'fixed', values: [] }] };
    }
    return { version: 2, type: productType, attributes: schema.attributes.filter(a => a.id !== definition.id) };
}
export function SupplierProductDefinitionEditor({ categorySlug, productType, schema, onSchema, rows, onRows, brand, noBrand, onBrand, onNoBrand, schemaEditable = true, hideBrand = false, compactSimple = false, skuStructureEditable = true, attributeListEditable = true, canEditAttribute = () => true, canEditSKUValue = () => true, canEditSKUSelection, sessionToken }: Props) {
    const [catalog, setCatalog] = useState<CatalogProductAttribute[]>([]);
    const [brands, setBrands] = useState<{
        id: number;
        titleFa: string;
        titleEn: string;
    }[]>([]);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [failure, setFailure] = useState('');
    const [retry, setRetry] = useState(0);
    const [requesting, setRequesting] = useState(false);
    const [requestName, setRequestName] = useState('');
    const [requestValues, setRequestValues] = useState('');
    const [requestRole, setRequestRole] = useState<'fixed' | 'axis'>('axis');
    const [newOptions, setNewOptions] = useState<Record<string, string>>({});
    const [page, setPage] = useState(0);
    // P1(b) manual subset: false = build every combination (today's
    // behaviour); true = only the checked rows are created.
    const [attributeQuery, setAttributeQuery] = useState('');
    useEffect(() => setAttributeQuery(''), [categorySlug]);
    const [manualMode, setManualMode] = useState(false);
    // B2: radio group for the product-level default variant (one per
    // product); useId so two mounted editors never share a group.
    const defaultGroupId = useId();
    useEffect(() => { let active = true; setCatalog([]); setBrands([]); setLoadError(''); setFailure(''); if (!categorySlug) {
        setLoading(false);
        return;
    } setLoading(true); catalogApi.getProductAttributes(categorySlug).then(data => { if (active) {
        setCatalog(data.attributes);
        setBrands(data.brands);
    } }).catch(e => { if (active)
        setLoadError(e.message || 'بارگذاری ویژگی‌ها ناموفق بود.'); }).finally(() => { if (active)
        setLoading(false); }); return () => { active = false; }; }, [categorySlug, retry]);
    const definitions = catalog.map(a => ({ ...a, values: [...a.values] }));
    for (const draft of schema.attributes) {
        const existing = definitions.find(a => a.id === draft.id);
        if (existing) {
            const values = new Map(existing.values.map(value => [value.id, value]));
            for (const value of draft.values)
                values.set(value.id, value);
            existing.values = [...values.values()];
        }
        else
            definitions.push({ ...draft, values: [...draft.values] });
    }
    const update = (attributes: ProductAttribute[]) => onSchema({ version: 2, type: productType, attributes });
    const axes = schema.attributes.filter(a => a.role === 'axis');
    const count = axes.reduce((n, a) => n * a.values.length, 1);
    const pages = Math.max(1, Math.ceil(rows.length / 20));
    const toggleAttribute = (id: string, checked: boolean) => { const a = definitions.find(a => a.id === id); if (a)
        update(toggleSchemaAttribute(schema, a, productType, checked).attributes); };
    const setValues = (id: string, valueID: string) => update(schema.attributes.map(a => { if (a.id !== id)
        return a; const option = definitions.find(c => c.id === id)?.values.find(v => v.id === valueID) ?? a.values.find(v => v.id === valueID); if (!option)
        return a; return { ...a, values: a.role === 'fixed' ? [option] : a.values.some(v => v.id === valueID) ? a.values.filter(v => v.id !== valueID) : [...a.values, option] }; }));
    const generate = () => { try {
        onRows(buildProductMatrix({ ...schema, type: productType }, rows));
        setFailure('');
        setPage(0);
    }
    catch (e) {
        setFailure(e instanceof Error ? e.message : 'ساخت ترکیب‌ها ناموفق بود.');
    } };
    const addRequest = () => { const name = requestName.trim(); const values = [...new Set(requestValues.split(/[\n،,]/).map(v => v.trim()).filter(Boolean))]; if (!name || !values.length || schema.attributes.some(a => a.name.trim() === name)) {
        setFailure('نام یکتا و مقدارهای ویژگی را وارد کنید.');
        return;
    } if ((productType === 'simple' || requestRole === 'fixed') && values.length !== 1) {
        setFailure('ویژگی ثابت فقط یک مقدار دارد.');
        return;
    } const a: ProductAttribute = { id: 'requested:' + newUuid(), name, source: 'requested', role: productType === 'simple' ? 'fixed' : requestRole, values: values.map(label => ({ id: 'requestedv:' + newUuid(), label })) }; setCatalog(p => [...p, a]); update([...schema.attributes, a]); setRequestName(''); setRequestValues(''); setRequesting(false); setFailure(''); };
    const matrixCurrent = (() => { try {
        const generated = buildProductMatrix({ ...schema, type: productType }, rows);
        return generated.length === rows.length && generated.every(g => rows.some(v => selectionKey(v.selection) === selectionKey(g.selection)));
    }
    catch {
        return false;
    } })();
  const unavailable = loading ? 'در حال دریافت ویژگی‌ها…' : !schemaEditable || !attributeListEditable ? lockedField : undefined;
  const buildReason = !skuStructureEditable ? lockedField : loading ? 'در حال دریافت ویژگی‌ها…' :
    count > MAX_MATRIX_ROWS ? `تعداد ترکیب‌ها را به ${fa(MAX_MATRIX_ROWS)} یا کمتر برسانید.` : undefined;

  function patchAttribute(id: string, patch: Partial<ProductAttribute>) {
    update(schema.attributes.map(a => a.id === id ? { ...a, ...patch } : a));
  }
  function requestOption(a: ProductAttribute, options: ProductAttribute['values']) {
    const label = newOptions[a.id]?.trim();
    if (!label || options.some(v => v.label.trim() === label)) {
      setFailure('مقدار جدید و غیرتکراری بنویسید.');
      return;
    }
    const option = { id: 'requestedv:' + newUuid(), label };
    setCatalog(prev => prev.map(item => item.id === a.id ? { ...item, values: [...item.values, option] } : item));
    patchAttribute(a.id, { values: a.role === 'fixed' ? [option] : [...a.values, option] });
    setNewOptions(prev => ({ ...prev, [a.id]: '' }));
    setFailure('');
  }
  function patchRow(id: string, patch: Partial<DraftProductSKU>) {
    onRows(rows.map(row => row.id === id ? { ...row, ...patch } : row));
  }
  function updateSelection(row: DraftProductSKU, axisId: string, value: string) {
    const selection = { ...row.selection, [axisId]: value };
    const name = axes.map(attribute =>
      `${attribute.name}: ${attribute.values.find(option => option.id === selection[attribute.id])?.label ?? 'انتخاب نشده'}`
    ).join(' / ');
    patchRow(row.id, { selection, name });
  }

  const simpleProposal = compactSimple && productType === 'simple';
  const searchable = definitions.length > 6;
  const terms = searchable ? normalizePersian(attributeQuery).split(' ').filter(Boolean) : [];
  const matches = definitions.filter(a => {
    const name = normalizePersian(a.name);
    return terms.every(term => name.includes(term));
  });
  const attributes = <>
      {definitions.length > 0 ? <fieldset aria-label="انتخاب ویژگی‌های محصول" className="supply-attributes">
        <legend>{productType === 'variable' ? 'انتخاب ویژگی‌های متغیر' : 'انتخاب ویژگی‌های محصول'}</legend>
        <div className="supply-attribute-tools">
          {searchable && <label>
            <Search size={20} strokeWidth={1.5} aria-hidden />
            <input type="search" aria-label="جست‌وجوی ویژگی" placeholder="جست‌وجوی ویژگی"
              value={attributeQuery} onChange={event => setAttributeQuery(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
          </label>}
          <span role="status" className="merchant-meta">
            {terms.length > 0 && fa(matches.length) + ' نتیجه · '}{fa(schema.attributes.length)} از {fa(definitions.length)} ویژگی انتخاب شده
          </span>
        </div>
        {!matches.length && <div className="merchant-line">
          <span>ویژگی پیدا نشد.</span>
          <button type="button" className="merchant-button merchant-secondary" onClick={() => setAttributeQuery('')}>نمایش همه</button>
        </div>}
        <div className="supply-attribute-list">
        {matches.map(a => {
          const chosen = schema.attributes.find(v => v.id === a.id);
          const reason = unavailable || (!canEditAttribute(a.id) ? lockedField : undefined);
          return <label key={a.id} title={reason}>
            <input type="checkbox" title={reason} aria-label={'انتخاب ویژگی ' + a.name} disabled={!!reason}
              checked={!!chosen} onChange={e => toggleAttribute(a.id, e.target.checked)} />
            <span>{faText(a.name)}{chosen && <small>{chosen.role === 'axis' ? 'محور تنوع' : 'ثابت'}</small>}</span>
            <span className="merchant-meta">{fa(a.values.length)} مقدار</span>
          </label>;
        })}
        </div>
      </fieldset> : !loading && !loadError && <p className="merchant-meta">برای این دسته ویژگی‌ای ثبت نشده است. می‌توانید ویژگی تازه درخواست کنید.</p>}
      {schema.attributes.map(a => {
        const all = definitions.find(c => c.id === a.id)?.values ?? a.values;
        const editable = schemaEditable && canEditAttribute(a.id);
        const custom = a.source === 'requested' || a.source === 'local';
        return <fieldset disabled={!editable} key={a.id} data-attribute-id={a.id} title={editable ? undefined : lockedField} className="supply-form supply-rule">
          <legend>{a.name}{a.source === 'requested' && ' · درخواست جدید'}</legend>
          {custom && <label className="supply-field">نام ویژگی
            <input aria-label={'نام ویژگی ' + a.name} value={a.name} onChange={e => patchAttribute(a.id, { name: e.target.value })} />
          </label>}
          <div className="supply-options">
            <label className="merchant-line">
              <input type="radio" name={'role-' + a.id} checked={a.role === 'fixed'}
                onChange={() => patchAttribute(a.id, { role: 'fixed', values: a.values.slice(0, 1) })} />ویژگی ثابت
            </label>
            {productType === 'variable' && <label className="merchant-line">
              <input type="radio" name={'role-' + a.id} checked={a.role === 'axis'}
                onChange={() => patchAttribute(a.id, { role: 'axis' })} />محور تنوع
            </label>}
            <button type="button" disabled={!attributeListEditable} title={!attributeListEditable ? lockedField : undefined}
              onClick={() => update(schema.attributes.filter(v => v.id !== a.id))}>حذف ویژگی</button>
          </div>
          {a.role === 'fixed' ? <label className="supply-field">مقدار {a.name}
            <ProposalSelect aria-label={'مقدار ' + a.name} value={a.values[0]?.id ?? ''} onPick={next => setValues(a.id, next)}>
              <option value="">انتخاب یک مقدار</option>
              {all.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
            </ProposalSelect>
          </label> : <div className="supply-attribute-list supply-attribute-values" role="group" aria-label={'مقدارهای ' + a.name}>
            {all.map(v => <label key={v.id}>
              <input type="checkbox" checked={a.values.some(x => x.id === v.id)} onChange={() => setValues(a.id, v.id)} /><span>{faText(v.label)}</span>
            </label>)}
          </div>}
          {a.values.filter(value => custom || value.id.startsWith('requestedv:')).map(value => <label key={value.id} className="supply-field">نام مقدار پیشنهادی
            <input aria-label={'نام مقدار ' + value.label + ' در ' + a.name} value={value.label} onChange={e => patchAttribute(a.id, {
              values: a.values.map(option => option.id === value.id ? { ...option, label: e.target.value } : option)
            })} />
          </label>)}
          {editable && <details className="supply-detail">
            <summary>درخواست مقدار جدید برای {a.name}</summary>
            <div className="supply-form">
              <label className="supply-field">مقدار جدید
                <input aria-label={'درخواست مقدار جدید ' + a.name} value={newOptions[a.id] ?? ''}
                  onChange={e => setNewOptions(p => ({ ...p, [a.id]: e.target.value }))} />
              </label>
              <PanelAction secondary onClick={() => requestOption(a, all)}>درخواست و استفاده در محصول</PanelAction>
            </div>
          </details>}
        </fieldset>;
      })}
      <div className="merchant-links">
        <button type="button" disabled={!!unavailable} title={unavailable} aria-expanded={requesting}
          onClick={() => setRequesting(v => !v)}>{requesting ? 'بستن درخواست' : 'درخواست ویژگی تازه'}</button>
      </div>
      {requesting && <div className="supply-form">
        <label className="supply-field">نام ویژگی پیشنهادی
          <input value={requestName} onChange={e => setRequestName(e.target.value)} />
        </label>
        <label className="supply-field">مقدارهای ویژگی پیشنهادی
          <textarea value={requestValues} onChange={e => setRequestValues(e.target.value)} placeholder="هر مقدار در یک خط" />
        </label>
        {productType === 'variable' && <label className="supply-field">نقش ویژگی پیشنهادی
          <ProposalSelect aria-label="نقش ویژگی پیشنهادی" value={requestRole} onPick={next => setRequestRole(next as 'fixed' | 'axis')}>
            <option value="axis">محور تنوع</option>
            <option value="fixed">ویژگی ثابت</option>
          </ProposalSelect>
        </label>}
        <PanelAction secondary onClick={addRequest}>افزودن درخواست به محصول</PanelAction>
      </div>}
  </>;

  return <section className="supply-form supply-rule supply-definition" aria-label="تعریف یکپارچه محصول">
    <div className="merchant-line">
      <h4>{simpleProposal ? 'قیمت و موجودی' : 'ویژگی‌های محصول و تنوع‌ها'}</h4>
      {!simpleProposal && <HelpExplainer title="ویژگی‌های محصول و تنوع‌ها"
        text="ویژگی ثابت برای کل کالا یکسان است. برای چند مدل، ویژگی‌های متغیر مثل رنگ را انتخاب کنید و مقدارهایشان را مشخص کنید. هر ترکیب، قیمت و موجودی مستقل دارد." />}
    </div>
    {!categorySlug ? <p>ابتدا دسته و زیردستهٔ نهایی را انتخاب کنید.</p> : <>
      {loading && <PanelLoading rows={2} label="در حال دریافت ویژگی‌های همین دسته…" />}
      {loadError && <PanelIssue retry={() => setRetry(n => n + 1)}>{loadError}</PanelIssue>}
      {failure && <p role="alert">{failure}</p>}
      {!hideBrand && <>
        <label className="supply-field">برند
          <ProposalSelect aria-label="برند محصول" disabled={loading || noBrand}
            title={loading ? 'در حال دریافت برندها…' : noBrand ? 'کالا بدون برند است.' : undefined}
            value={brand} onPick={next => onBrand(next)}>
            <option value="">انتخاب برند همین دسته</option>
            {brands.map(b => <option key={b.id} value={b.titleFa}>{b.titleFa}{b.titleEn && b.titleEn !== b.titleFa ? ` (${b.titleEn})` : ''}</option>)}
          </ProposalSelect>
        </label>
        <label className="merchant-line"><input type="checkbox" checked={noBrand} onChange={e => onNoBrand(e.target.checked)} />بدون برند</label>
      </>}
      {!simpleProposal && attributes}
      {(productType === 'variable' || !matrixCurrent || !rows.length || !skuStructureEditable) && <div className="supply-form supply-rule">
        {productType === 'variable' && <>
          <div className="merchant-line">
            <strong>{fa(axes.length)} محور · {fa(count)} ترکیب</strong>
            <HelpExplainer title="ساخت ترکیب‌ها" text={`تا ${fa(MAX_MATRIX_ROWS)} ترکیب نمایش داده می‌شود. برای ثبت، حداکثر ${fa(MAX_PRODUCT_COMBINATIONS)} ترکیب را انتخاب کنید. قیمت و موجودی مدل‌های مشترک پس از به‌روزرسانی حفظ می‌شود.`} />
          </div>
          <div className="supply-options">
            <label className="merchant-line"><input type="radio" name="subset-mode" checked={!manualMode}
              onChange={() => setManualMode(false)} />همهٔ ترکیب‌ها</label>
            <label className="merchant-line"><input type="radio" name="subset-mode" checked={manualMode}
              onChange={() => setManualMode(true)} />انتخاب دستی</label>
          </div>
        </>}
        {rows.length > 0 && !matrixCurrent && <p role="status">ویژگی‌ها تغییر کرده‌اند. ترکیب‌ها را به‌روز کنید.</p>}
        {!rows.length && <p className="merchant-meta">هنوز مدلی ساخته نشده است. برای ثبت قیمت، ترکیب‌ها را بسازید.</p>}
        {(productType === 'variable' || !matrixCurrent || !rows.length || !skuStructureEditable) && <>
          <button type="button" className="merchant-button merchant-secondary" disabled={!!buildReason} title={buildReason}
            onClick={generate}>ساخت / به‌روزرسانی ترکیب‌ها</button>
          {buildReason && <p className="merchant-meta">{buildReason}</p>}
        </>}
      </div>}
      {rows.length > 0 && <>
        {manualMode && <div className="merchant-links">
          <button type="button" onClick={() => onRows(rows.map(v => ({ ...v, selected: true })))}>انتخاب همه</button>
          <button type="button" onClick={() => onRows(rows.map(v => ({ ...v, selected: false })))}>پاک کردن انتخاب</button>
          <span>{fa(rows.filter(r => r.selected !== false).length)} از {fa(rows.length)} ترکیب انتخاب شده است</span>
        </div>}
        {productType === 'variable' && <BulkSKUDetails rows={rows} onRows={onRows} canEdit={canEditSKUValue} />}
        <div className={simpleProposal ? 'supply-form' : 'supply-rows'}>
          {rows.slice(page * 20, page * 20 + 20).map(row => {
            const creating = simpleProposal || row.selected !== false;
            const reason = !skuStructureEditable ? lockedField : undefined;
            const defaultReason = reason || (!creating || !row.active ? 'ابتدا این ترکیب را انتخاب و فعال کنید.' : undefined);
            const fieldReason = (field: SKUDetailField) => !creating ? 'ابتدا این ترکیب را انتخاب کنید.' :
              !canEditSKUValue(row.id, field) ? lockedField : undefined;
            const availability = <div className="supply-options">
                <label className="merchant-line"><input type="checkbox" disabled={!!reason} title={reason}
                  checked={creating} aria-label={'ایجاد ترکیب ' + row.name} onChange={e => patchRow(row.id, { selected: e.target.checked })} />ایجاد شود</label>
                {productType === 'variable' && <label className="merchant-line">
                  <input type="radio" name={defaultGroupId} disabled={!!defaultReason} title={defaultReason}
                    checked={row.isDefault === true && creating && row.active} aria-label={'تنوع پیش‌فرض ' + row.name}
                    onChange={() => onRows(rows.map(v => ({ ...v, isDefault: v.id === row.id })))} />پیش‌فرض
                </label>}
                <label className="merchant-line"><input type="checkbox" disabled={!!reason} title={reason} checked={row.active}
                  onChange={e => patchRow(row.id, { active: e.target.checked })} />{simpleProposal ? 'فعال برای فروش' : 'این ترکیب موجود است'}</label>
              </div>;
            return <article key={row.id} data-sku-id={row.id} className="supply-form">
              {!simpleProposal && <strong>{row.name}</strong>}
              {!simpleProposal && availability}
              {canEditSKUSelection && axes.length > 0 && <div className="supply-pair">
                {axes.map(axis => <label key={axis.id} className="supply-field">{axis.name}
                  <ProposalSelect aria-label={'انتخاب ' + axis.name + ' برای ' + row.name} disabled={!canEditSKUSelection(row.id, axis.id)}
                    title={!canEditSKUSelection(row.id, axis.id) ? lockedField : undefined} value={row.selection[axis.id] ?? ''}
                    onPick={next => updateSelection(row, axis.id, next)}>
                    <option value="">انتخاب مقدار</option>
                    {axis.values.map(value => <option key={value.id} value={value.id}>{value.label}</option>)}
                  </ProposalSelect>
                </label>)}
              </div>}
              {row.active ? <div className="supply-pair">
                <label className="supply-field">قیمت پیشنهادی شما (تومان)
                  <input aria-label={simpleProposal ? 'قیمت پیشنهادی شما' : 'قیمت ' + row.name} disabled={!!fieldReason('supplier_base_cost')} title={fieldReason('supplier_base_cost')}
                    inputMode="numeric" value={formatSep(row.cost)} onChange={e => patchRow(row.id, { cost: parseSep(e.target.value) })} />
                </label>
                <label className="supply-field">{simpleProposal ? 'موجودی اولیه' : 'موجودی این ترکیب'}
                  <input aria-label={simpleProposal ? 'موجودی اولیه' : 'موجودی ' + row.name} disabled={!!fieldReason('stock')} title={fieldReason('stock')}
                    inputMode="numeric" value={formatSep(row.stock)} onChange={e => patchRow(row.id, { stock: parseSep(e.target.value) })} />
                </label>
              </div> : <p className="merchant-meta">این ترکیب تا فعال شدن دوباره، فروخته نمی‌شود.</p>}
              {!creating && <p className="merchant-meta">این ترکیب در پیشنهاد فرستاده نمی‌شود.</p>}
              {row.active && creating && <SupplierSaleFields sale={row} model={simpleProposal ? undefined : row.name}
                disabled={!canEditSKUValue(row.id, 'sale_price')} onChange={patch => patchRow(row.id, patch)} />}
              {!simpleProposal && row.active && creating && <VariantDetailsEditor row={row} sessionToken={sessionToken} canEdit={field => canEditSKUValue(row.id, field)}
                onError={setFailure} onChange={patch => patchRow(row.id, patch)} />}
            </article>;
          })}
        </div>
        {pages > 1 && <nav aria-label="صفحه‌بندی ترکیب‌ها" className="supply-between">
          <button type="button" disabled={page === 0} title={page === 0 ? 'صفحهٔ اول است.' : undefined} onClick={() => setPage(p => p - 1)}>قبلی</button>
          <span>صفحهٔ {fa(page + 1)} از {fa(pages)} · {fa(rows.filter(r => r.active).length)} فعال · {fa(rows.filter(r => r.selected !== false).length)} برای ایجاد</span>
          <button type="button" disabled={page + 1 >= pages} title={page + 1 >= pages ? 'صفحهٔ آخر است.' : undefined} onClick={() => setPage(p => p + 1)}>بعدی</button>
        </nav>}
      </>}
      {simpleProposal && <details className="supply-detail" open={schema.attributes.length > 0 || requesting}>
        <summary>ویژگی‌های بیشتر ({schema.attributes.length ? fa(schema.attributes.length) : 'اختیاری'})</summary>
        <div className="supply-form">{attributes}</div>
      </details>}
    </>}
  </section>;
}
