import { useCallback, useId, useState } from 'react';
import { catalogApi } from '../../services/catalogApi';
import { supplierApi, isAmendment, type SupplierDetails, type SupplierProposalDto, type SupplierProductDto } from '../../services/supplierApi';
import { faText, inputDigits, PanelAction } from '../common/MerchantUI';
import { ProposalSearch, ProposalSelect } from './ProposalSelect';
import { SupplierDialog } from './SupplierDialog';
import { SupplierResourceState, SupplyDialogTitle } from './SupplierPanel';
import { useSupplierResource } from './useSupplierResource';

const measurements = {
  weightGrams: 'وزن (گرم)', lengthMm: 'طول (میلی‌متر)', widthMm: 'عرض (میلی‌متر)', heightMm: 'ارتفاع (میلی‌متر)',
  packagingLengthMm: 'طول بسته (میلی‌متر)', packagingWidthMm: 'عرض بسته (میلی‌متر)', packagingHeightMm: 'ارتفاع بسته (میلی‌متر)',
  preparationDays: 'آماده‌سازی (روز)',
};

type Props = {
  product: SupplierProductDto;
  availability: boolean;
  correction?: SupplierProposalDto;
  onClose: () => void;
  onQueued: () => void;
};

export function SupplierProductEdit({ product, availability, correction, onClose, onQueued }: Props) {
  const titleId = useId();
  const [draft, setDraft] = useState<SupplierDetails>();
  const [specs, setSpecs] = useState<string[][]>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (availability) return null;
    const [details, categories, niches] = await Promise.all([
      supplierApi.getProductDetails(product.id), catalogApi.getCategories(), catalogApi.getNiches(),
    ]);
    const previous = correction?.previous;
    const changes = correction?.changes;
    if (!previous || typeof previous !== 'object' || !changes) return { details, categories, niches };
    // Only restore rejected fields that are still based on the published value.
    const patch = Object.fromEntries(Object.entries(details).flatMap(([key, current]) => {
      const old = (previous as Record<string, unknown>)[key];
      return Object.hasOwn(changes, key) && JSON.stringify(current) === JSON.stringify(old)
        ? [[key, changes[key]]] : [];
    }));
    return { details: { ...details, ...patch }, categories, niches };
  }, [product.id, availability, correction]);
  const resource = useSupplierResource(load);
  const data = resource.data;
  const fields = draft ?? data?.details;
  const attributes = specs ?? Object.entries(fields?.specs ?? {});
  const parents = new Set(data?.categories.map(category => category.parentId));
  const categories = data?.categories.filter(c => !parents.has(c.id) || c.slug === fields?.categorySlug) ?? [];
  const all = data?.categories ?? [];
  let root = all.find(c => c.slug === fields?.categorySlug);
  for (let i = 0; root?.parentId && i < all.length; i++) {
    const parent = all.find(c => c.id === root?.parentId);
    if (!parent) break;
    root = parent;
  }
  const related = data?.niches.filter(n => n.categorySlug === root?.slug) ?? [];
  const niches = related.length ? related : data?.niches ?? [];
  const change = (patch: Partial<SupplierDetails>) => {
    if (fields) setDraft({ ...fields, ...patch });
    setError('');
  };
  const action = product.isActive === false ? 'فعال‌سازی فروش' : 'توقف فروش';
  const save = async () => {
    if (saving || (!availability && !fields)) return;
    if (!availability && fields) {
      if (!fields.title.trim() || Array.from(fields.description.trim()).length < 30) {
        setError('نام کالا و توضیحات حداقل ۳۰ نویسه‌ای لازم است.'); return;
      }
      if (!fields.categorySlug || !fields.nicheIds.length) { setError('دسته و موضوع کالا را انتخاب کنید.'); return; }
      if (attributes.some(([k, v]) => !k.trim() || !String(v).trim()) || new Set(attributes.map(([k]) => k.trim())).size !== attributes.length) {
        setError('نام و مقدار هر ویژگی را کامل کنید. نام‌ها نباید تکراری باشند.'); return;
      }
    }
    setSaving(true);
    try {
      const result = await supplierApi.requestEdit(product.id, availability
        ? { isActive: product.isActive === false }
        : { ...fields!, specs: Object.fromEntries(attributes.map(([k, v]) => [k.trim(), String(v)])) });
      if (!isAmendment(result)) throw new Error('رسید درخواست دریافت نشد. پیشنهادها را بررسی کنید.');
      onQueued();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ارسال درخواست انجام نشد.');
    } finally { setSaving(false); }
  };
  return <SupplierDialog wide={!availability} titleId={titleId} onDismiss={saving ? undefined : onClose}>
    <SupplyDialogTitle id={titleId} title={availability ? action : 'ویرایش اطلاعات کالا'} detail={product.title} onClose={onClose} busy={saving} />
    <div className="supply-form">
      <p className="merchant-meta" role="status">{availability
        ? product.isActive === false ? 'تا تأیید سوپرادمین، فروش متوقف می‌ماند.' : 'تا تأیید سوپرادمین، فروش ادامه دارد.'
        : 'تا تأیید سوپرادمین، نسخهٔ فعلی کالا نمایش داده می‌شود.'}</p>
      {correction?.rejection_reason && <p>علت رد درخواست · {correction.rejection_reason}</p>}
      {!availability && <SupplierResourceState loading={resource.loading} error={resource.error} retry={resource.reload} />}
      {!availability && fields && data && <ProposalSearch.Provider value>
        <fieldset className="supply-form" disabled={saving}>
          {(['title','brand','barcode','warranty'] as const).map(key => <label key={key} className="supply-field">
            {{ title: 'نام کالا', brand: 'برند', barcode: 'بارکد', warranty: 'گارانتی' }[key]}
            <input className="supply-input" value={fields[key]} onChange={event => change({ [key]: inputDigits(event.target.value) })} />
          </label>)}
          <label className="merchant-line"><input type="checkbox" checked={fields.isOriginal} onChange={event => change({ isOriginal: event.target.checked })} />کالای اصل</label>
          <label className="supply-field">دسته‌بندی
            <ProposalSelect aria-label="دسته‌بندی" value={fields.categorySlug} onPick={categorySlug => change({ categorySlug, nicheIds: [] })}>
              <option value="">انتخاب دسته</option>
              {categories.map(c => <option key={c.id} value={c.slug}>{c.title}</option>)}
            </ProposalSelect>
          </label>
          <label className="supply-field">موضوع کالا
            <ProposalSelect aria-label="موضوع کالا" value={fields.nicheIds[0] ?? ''} onPick={id => change({ nicheIds: id ? [id] : [] })}>
              <option value="">{niches.length ? 'انتخاب موضوع' : 'برای این دسته موضوعی پیدا نشد'}</option>
              {niches.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
            </ProposalSelect>
          </label>
          <label className="supply-field">توضیحات
            <textarea className="supply-input" rows={5} value={fields.description} onChange={event => change({ description: event.target.value })} />
          </label>
          <h4>ویژگی‌های کالا</h4>
          {attributes.map(([name, value], index) => <div key={index} className="supply-between">
            {[name, value].map((v, col) => <input key={col} className="supply-input" value={v} placeholder={col ? 'مقدار' : 'نام ویژگی'}
              aria-label={faText((col ? 'مقدار ویژگی ' : 'نام ویژگی ') + (index + 1))}
              onChange={event => setSpecs(attributes.map((pair, i) => i === index ? pair.map((part, j) => col === j ? event.target.value : part) : pair))} />)}
            <button type="button" onClick={() => setSpecs(attributes.filter((_, i) => i !== index))}>حذف ویژگی</button>
          </div>)}
          <PanelAction secondary onClick={() => setSpecs([...attributes, ['', '']])}>افزودن ویژگی</PanelAction>
          <h4>ارسال و بسته‌بندی</h4>
          <label className="supply-field">روش ارسال
            <ProposalSelect aria-label="روش ارسال" value={fields.fulfillmentMethod} onPick={fulfillmentMethod => change({ fulfillmentMethod })}>
              <option value="warehouse">ارسال از انبار مرکزی</option>
              <option value="supplier_direct">ارسال مستقیم از من</option>
            </ProposalSelect>
          </label>
          <div className="supplier-edit-measures">
            {(Object.keys(measurements) as (keyof typeof measurements)[]).map(key => <label key={key} className="supply-field">
              {measurements[key]}
              <input className="supply-input" inputMode="numeric" dir="ltr" value={fields[key] ? faText(String(fields[key])) : ''}
                placeholder={key.startsWith('packaging') ? 'اختیاری' : undefined}
                onChange={event => {
                  const value = inputDigits(event.target.value).replace(/[٬,]/g, '');
                  if (/^\d{0,10}$/.test(value)) change({ [key]: Number(value) });
                }} />
            </label>)}
          </div>
        </fieldset>
      </ProposalSearch.Provider>}
      {error && <p role="alert">{error}</p>}
      <div className="supply-between">
        <PanelAction secondary onClick={onClose} disabled={saving} title={saving ? 'در حال ارسال' : undefined}>انصراف</PanelAction>
        {(availability || fields) && <PanelAction pending={saving} onClick={save}>ارسال برای تأیید سوپرادمین</PanelAction>}
      </div>
    </div>
  </SupplierDialog>;
}
