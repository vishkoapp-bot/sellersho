import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { SupplierProposalPreview } from '../supplier/SupplierProposalPreview';
import { ProductEditorWorkspace } from '../supplier/ProductEditorWorkspace';
import { ProposalSelect } from '../supplier/ProposalSelect';
import { ArrowLeft, ArrowRight, Check, Info, RotateCcw, X } from 'lucide-react';
import { supplierApi } from '../../services/supplierApi';
import { ApiError, apiRequest } from '../../services/apiClient';
import { useToast } from '../../context/ToastContext';
import type { ProposedProduct } from '../../types';
import { formatPrice, toPersianDigits } from '../../utils/formatters';
import { pointerValue, schemaReviewCaption, selectionReviewChoices, skuReviewLabel, cartLimitCorrectionValue } from '../../utils/productReview';
import { fa, inputAmount, inputDigits, PanelAction } from '../common/MerchantUI';
import { SupplierDialog } from '../supplier/SupplierDialog';
import { SupplyDialogTitle } from '../supplier/SupplierPanel';
import { SupplierProductStructuralCorrection } from '../supplier/SupplierProductStructuralCorrection';
import { reviewImageSource, SupplierReviewImages, SupplierReviewImageEditor } from '../supplier/SupplierReviewImages';
export { pointerValue } from '../../utils/productReview';
const labels: Record<string, string> = { title: 'نام کالا', brand: 'برند', noBrand: 'بدون برند', description: 'توضیحات', specs: 'مشخصات فنی', categorySlug: 'دسته‌بندی', categoryAttributes: 'ویژگی‌های دسته', nicheIds: 'موضوع کالا', warranty: 'گارانتی', imageUrl: 'تصویر اصلی', imageUrls: 'تصاویر', stock: 'موجودی', supplierBaseCost: 'قیمت پیشنهادی (تومان)', supplier_base_cost: 'قیمت پیشنهادی (تومان)', variants: 'تنوع', variant_name: 'نام تنوع', attributes: 'ویژگی', productType: 'نوع محصول', fulfillmentMethod: 'روش ارسال', supplierWarehouseId: 'انبار تأمین‌کننده', weightGrams: 'وزن (گرم)', lengthMm: 'طول (میلی‌متر)', widthMm: 'عرض (میلی‌متر)', heightMm: 'ارتفاع (میلی‌متر)', packagingLengthMm: 'طول بسته', packagingWidthMm: 'عرض بسته', packagingHeightMm: 'ارتفاع بسته', preparationDays: 'آماده‌سازی (روز)', isOriginal: 'اصالت کالا', requestedAttributes: 'ویژگی پیشنهادی', colorId: 'رنگ', brandId: 'برند' };
Object.assign(labels, { category: labels.categorySlug, supplier_base_cost: labels.supplierBaseCost, supplier_warranty: labels.warranty, preparation_days: labels.preparationDays, images: labels.imageUrls, image: labels.imageUrl, image_url: labels.imageUrl, is_original: labels.isOriginal, niche_ids: labels.nicheIds, length_mm: labels.lengthMm, width_mm: labels.widthMm, height_mm: labels.heightMm, weight_grams: labels.weightGrams, warehouse: 'انبار', suggested_platform_margin: 'حاشیه پیشنهادی پلتفرم', color: 'رنگ', size: 'سایز' });
export const reviewLabel = (key: string) => key.split('/').slice(1).map(k => { k = k.replace(/~1/g, '/').replace(/~0/g, '~'); return /^\d+$/.test(k) ? String(Number(k) + 1) : (Object.prototype.hasOwnProperty.call(labels, k) ? labels[k] : k); }).join(' / ');
export type ReviewField = {
    field_key: string;
    value: any;
    decision: string;
    reason?: string;
    value_hash: string;
};
const valueLabels: Record<string, string> = { simple: 'تکی', variable: 'متغیر', warehouse: 'انبار مرکزی', supplier_direct: 'ارسال مستقیم' };
const shown = (value: any): string => value === null || value === undefined ? 'ثبت نشده' : typeof value === 'boolean' ? value ? 'بله' : 'خیر' : Array.isArray(value) ? value.map(shown).join('، ') : typeof value === 'object' ? Object.keys(value).length ? Object.entries(value).map(([k, v]) => `${labels[k] || k}: ${shown(v)}`).join('\n') : 'ثبت نشده' : (typeof value === 'string' && Object.prototype.hasOwnProperty.call(valueLabels, value) ? valueLabels[value] : String(value));
export const isImageReviewField = (fieldKey: string) =>
    /^\/(?:variants\/[^/]+\/)?(?:(?:imageUrls|images)\/\d+|imageUrl|image_url|image)$/.test(fieldKey);
const isImageCollectionReviewField = (fieldKey: string) =>
    /^\/(?:variants\/[^/]+\/)?(?:imageUrls|images)$/.test(fieldKey);
/** Pure grouping helper: maps a review field key to its review section. */
export function fieldSection(fieldKey: string): { id: string; title: string } {
    if (isImageReviewField(fieldKey) || isImageCollectionReviewField(fieldKey))
        return { id: 'images', title: 'تصاویر' };
    if (fieldKey.startsWith('/variants') || fieldKey.startsWith('/productSchema'))
        return { id: 'variants', title: 'تنوع و ویژگی‌ها' };
    if (fieldKey === '/supplierBaseCost' || fieldKey === '/supplier_base_cost' || fieldKey === '/suggested_platform_margin')
        return { id: 'variants', title: 'تنوع و ویژگی‌ها' };
    if (['/stock', '/weightGrams', '/weight_grams', '/lengthMm', '/widthMm', '/heightMm', '/length_mm', '/width_mm', '/height_mm', '/packagingLengthMm', '/packagingWidthMm', '/packagingHeightMm', '/preparationDays', '/preparation_days', '/fulfillmentMethod', '/supplierWarehouseId', '/warehouse'].includes(fieldKey))
        return { id: 'logistics', title: 'موجودی و ارسال' };
    return { id: 'identity', title: 'مشخصات کالا' };
}
export const FIELD_SECTION_ORDER: { id: string; title: string }[] = [
    { id: 'identity', title: 'مشخصات کالا' },
    { id: 'images', title: 'تصاویر' },
    { id: 'variants', title: 'تنوع و ویژگی‌ها' },
    { id: 'logistics', title: 'موجودی و ارسال' },
];
export const decisionMeta: Record<string, { label: string; cls: string }> = {
    pending: { label: 'در انتظار بررسی', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    approved: { label: 'تأیید شده', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    rejected: { label: 'رد شده', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};
const reviewButton = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold leading-5 text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50 sm:text-sm';
const reviewPrimary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-deep px-2.5 py-1.5 text-xs font-bold leading-5 text-white hover:bg-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50 sm:text-sm';

function FieldDecisionControl({ field, caption, disabled, readOnly, advanceOnApprove, onDecision, onReason }: {
    field: ReviewField;
    caption: string;
    disabled?: boolean;
    readOnly?: boolean;
    advanceOnApprove?: boolean;
    onDecision: (fieldKey: string, decision: string) => void;
    onReason: (fieldKey: string, reason: string) => void;
}) {
    const reasonHelp = useId();
    const approveButton = useRef<HTMLButtonElement>(null);
    const missingReason = field.decision === 'rejected' && !field.reason?.trim();
    if (readOnly) return field.reason ? <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700 [overflow-wrap:anywhere]">{field.reason}</p> : null;
    return <div className="space-y-2">
        <div role="group" aria-label={'نتیجه ' + caption} className="flex flex-wrap items-center gap-2">
            <button ref={approveButton} type="button" disabled={disabled} aria-label={'تأیید ' + caption}
                aria-pressed={field.decision === 'approved'} onClick={() => onDecision(field.field_key, 'approved')}
                className={field.decision === 'approved' ? reviewPrimary : reviewButton}>
                <Check size={16} aria-hidden />
                {field.decision === 'approved' ? 'تأیید شد' : advanceOnApprove ? 'تأیید و بعدی' : 'تأیید'}
            </button>
            <button type="button" disabled={disabled} aria-label={'رد و درخواست اصلاح ' + caption}
                aria-pressed={field.decision === 'rejected'} onClick={() => onDecision(field.field_key, 'rejected')}
                className={reviewButton + (field.decision === 'rejected' ? ' bg-rose-50 text-rose-800' : '')}>
                <X size={16} aria-hidden />{field.decision === 'rejected' ? 'نیاز به اصلاح' : 'رد'}
            </button>
            {(field.decision === 'approved' || field.decision === 'rejected') && <button type="button" disabled={disabled}
                aria-label={`بازگرداندن ${caption} به در انتظار بررسی`} title="بازگشت به در انتظار بررسی"
                className={reviewButton + ' min-w-11'}
                onClick={() => { onDecision(field.field_key, 'pending'); approveButton.current?.focus(); }}>
                <RotateCcw size={16} aria-hidden="true" />
            </button>}
        </div>
        {field.decision === 'rejected' && <div className="space-y-1">
            <label className="block text-sm font-bold text-slate-800">دلیل رد
                <textarea aria-label={'دلیل رد ' + caption} value={field.reason || ''} disabled={disabled} required maxLength={2000}
                    aria-invalid={missingReason} aria-describedby={missingReason ? reasonHelp : undefined}
                    onChange={event => onReason(field.field_key, event.target.value)} rows={2}
                    placeholder="اصلاح موردنیاز را برای تأمین‌کننده بنویسید"
                    className={'mt-1 block w-full rounded-lg border bg-white p-2.5 text-base font-normal leading-6 focus-visible:outline-2 focus-visible:outline-brand sm:text-sm ' + (missingReason ? 'border-rose-400' : 'border-slate-300')} />
            </label>
            {missingReason && <p id={reasonHelp} role="alert" className="text-xs font-bold text-rose-700">دلیل رد الزامی است.</p>}
        </div>}
    </div>;
}
/** Publish gate: every field — including image fields — must be approved. */
// Older responses can contain retired barcode decisions. Preserve the underlying inventory identifiers.
const isReviewable = (field: ReviewField) => !/^\/(?:variants\/[^/]+\/)?barcode$/.test(field.field_key);
export const allFieldsApproved = (fields: ReviewField[]): boolean => fields.length > 0 && fields.every(f => f.decision === 'approved');
function useReviewReferences(proposal: any) {
    const [refs, setRefs] = useState<any>({});
    const [refsReady, setRefsReady] = useState(false);
    const [refsError, setRefsError] = useState(false);
    useEffect(() => {
        let active = true;
        setRefs({});
        setRefsReady(false);
        setRefsError(false);
        if (!proposal)
            return;
        Promise.all([apiRequest<any[]>('/categories'), apiRequest<any[]>('/niches'), proposal.categorySlug ? apiRequest<any>(`/categories/${encodeURIComponent(proposal.categorySlug)}/${proposal.schemaVersion === 2 ? 'product-attributes' : 'attributes'}`) : Promise.resolve({})]).then(([categories, niches, facets]) => { if (active) {
            setRefs({ categories, niches, facets });
            setRefsReady(true);
        } }).catch(() => { if (active)
            setRefsError(true); });
        return () => { active = false; };
    }, [proposal?.categorySlug]);
    return { ...refs, proposal, refsReady, refsError };
}
function fieldCaption(field: ReviewField, refs: any) { const semantic = schemaReviewCaption(field.field_key, refs.proposal); if (semantic) return semantic; const key = field.field_key; const match = key.match(/^\/categoryAttributes\/attributes\/([^/]+)/); if (match) {
    const attr = refs.facets?.attributes?.find((a: any) => String(a.id) === match[1]);
    if (attr)
        return 'ویژگی دسته / ' + attr.title;
} return reviewLabel(key); }
function fieldChoices(field: ReviewField, refs: any): {
    label: string;
    value: any;
}[] {
    const key = field.field_key;
    if (/^\/variants\/[^/]+\/selection\/[^/]+$/.test(key)) return selectionReviewChoices(key, refs.proposal);
    const match = key.match(/^\/categoryAttributes\/attributes\/([^/]+)/);
    if (match)
        return (refs.facets?.attributes?.find((a: any) => String(a.id) === match[1])?.values || []).map((v: any) => ({ label: v.titleFa, value: v.id }));
    if (key === '/categoryAttributes/colorId')
        return (refs.facets?.colors || []).map((v: any) => ({ label: v.title, value: v.id }));
    if (key === '/categoryAttributes/brandId')
        return (refs.facets?.brands || []).map((v: any) => ({ label: v.titleFa, value: v.id }));
    if (key === '/brand')
        return [...(refs.facets?.brands ?? []), ...(refs.proposal?.brandOptions ?? [])].map(v => ({ label: v.titleFa, value: v.titleFa }));
    if (key === '/categorySlug')
        return (refs.categories || []).map((v: any) => ({ label: v.title, value: v.slug }));
    if (key.startsWith('/nicheIds/')) {
        const slug = refs.proposal?.categorySlug;
        const seen = new Set<string>();
        let node = refs.categories?.find((item: any) => item.slug === slug);
        const niches = refs.niches ?? [];
        while (node && !seen.has(node.id)) {
            seen.add(node.id);
            const matches = niches.filter((item: any) => item.topicRootCategoryIds?.includes(node.id));
            if (matches.length) return matches.map((v: any) => ({ label: v.title, value: v.id }));
            node = refs.categories?.find((item: any) => item.id === node.parentId);
        }
        return niches.filter((item: any) => !item.topicRootCategoryIds?.length && item.categorySlug === slug)
            .map((v: any) => ({ label: v.title, value: v.id }));
    }
    if (/^\/variants\/\d+\/attributes\//.test(key)) {
        const name = key.split('/').pop()?.replace(/~1/g, '/').replace(/~0/g, '~');
        if (name === 'رنگ' || name === 'color')
            return (refs.facets?.colors || []).map((v: any) => ({ label: v.title, value: v.title }));
        return (refs.facets?.attributes?.find((a: any) => a.title === name)?.values || []).map((v: any) => ({ label: v.titleFa, value: v.titleFa }));
    }
    return [];
}
function displayReference(field: ReviewField, refs: any) {
    const key = field.field_key;
    let result: any;
    if (key === '/supplierWarehouseId' && field.value)
        return (refs.proposal?.supplierWarehouseId === field.value && refs.proposal.supplierWarehouseName?.trim()) || 'انبار در دسترس نیست';
    if (/^\/variants\/[^/]+\/selection\/[^/]+$/.test(key)) result = selectionReviewChoices(key, refs.proposal).find(option => option.value === field.value)?.label;
    if (key === '/categorySlug')
        result = refs.categories?.find((c: any) => c.slug === field.value)?.title;
    if (key.startsWith('/nicheIds/'))
        result = refs.niches?.find((n: any) => n.id === field.value)?.title;
    if (key === '/categoryAttributes/colorId')
        result = refs.facets?.colors?.find((n: any) => n.id === field.value)?.title;
    if (key === '/categoryAttributes/brandId')
        result = refs.facets?.brands?.find((n: any) => n.id === field.value)?.titleFa;
    const match = key.match(/^\/categoryAttributes\/attributes\/([^/]+)/);
    if (match)
        result = refs.facets?.attributes?.find((a: any) => String(a.id) === match[1])?.values?.find((v: any) => v.id === field.value)?.titleFa;
    return result;
}
function ExpandableText({ text }: { text: string }) {
    const [expanded, setExpanded] = useState(false);
    const textId = useId();
    const textStyle = 'whitespace-pre-wrap text-sm leading-7 [overflow-wrap:anywhere]';
    if (text.length <= 400)
        return <p className={textStyle}>{text}</p>;
    return <div>
        <p id={textId} className={`${textStyle} ${expanded ? '' : 'line-clamp-6'}`}>{text}</p>
        <button type="button" aria-expanded={expanded} aria-controls={textId} onClick={() => setExpanded(v => !v)}
            className="min-h-11 rounded-md text-xs font-bold text-brand-deep underline-offset-4 hover:underline">{expanded ? 'نمایش کمتر' : 'نمایش کامل متن'}</button>
    </div>;
}
function ReviewImage({ src, alt }: { src: string; alt: string }) {
    const [broken, setBroken] = useState(false);
    if (broken)
        return <p className="rounded-xl border border-dashed border-slate-300 p-3 text-xs leading-7 text-slate-500">تصویر بارگذاری نشد. <a href={src} target="_blank" rel="noreferrer" className="font-bold text-blue-700 underline">باز کردن اصل تصویر</a></p>;
    return <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={alt} loading="lazy" onError={() => setBroken(true)} className="max-h-64 max-w-full rounded-xl bg-slate-50 object-contain sm:max-h-80"/></a>;
}
/** Displayable URL for an image review field, or null when its value is not a viewable image. */
export function imageFieldUrl(field: ReviewField, refs: any): string | null {
    const value = displayReference(field, refs) ?? field.value;
    return reviewImageSource(value);
}
export function ImageGallery({ fields, refs, title, disabled, readOnly, selectedFieldKey, onSelectField, advanceOnApprove, onDecision, onReason }: {
    fields: ReviewField[];
    refs: any;
    title: string;
    disabled?: boolean;
    readOnly?: boolean;
    selectedFieldKey?: string;
    onSelectField?: (key: string) => void;
    advanceOnApprove?: boolean;
    onDecision: (fieldKey: string, decision: string) => void;
    onReason: (fieldKey: string, reason: string) => void;
}) {
    const images = fields.flatMap(field => {
        const url = imageFieldUrl(field, refs);
        return url ? [{ field, url, caption: fieldCaption(field, refs) }] : [];
    });
    const [selectedKey, setSelectedKey] = useState<string>();
    const [broken, setBroken] = useState<Record<string, boolean>>({});
    if (!images.length) return null;
    const selected = Math.max(0, images.findIndex(image => image.field.field_key === (selectedFieldKey ?? selectedKey)));
    const current = images[selected];
    const currentMeta = decisionMeta[current.field.decision] || decisionMeta.pending;
    return <div className="min-w-0 space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
        {images.length > 1 && <div className="flex gap-1.5 overflow-x-auto p-1" role="group" aria-label="تصاویر کالا">
            {images.map(({ field, url, caption }, index) => {
                const meta = decisionMeta[field.decision] || decisionMeta.pending;
                return <button key={field.field_key} type="button" aria-pressed={index === selected}
                    aria-label={'تصویر ' + (index + 1) + ': ' + caption + ' — ' + meta.label}
                    onClick={() => onSelectField ? onSelectField(field.field_key) : setSelectedKey(field.field_key)}
                    className={'relative size-11 shrink-0 overflow-hidden rounded-md border-2 focus-visible:outline-2 focus-visible:outline-brand ' + (index === selected ? 'border-brand' : 'border-slate-200')}>
                    {broken[field.field_key] ? <span className="text-[10px] text-slate-600">بارگذاری نشد</span>
                        : <img src={url} alt="" loading="lazy" onError={() => setBroken(items => ({ ...items, [field.field_key]: true }))} className="size-full object-cover" />}
                    {field.decision !== 'pending' && <span aria-hidden="true" title={meta.label} className={'absolute end-1 top-1 size-3 rounded-full border-2 border-white ' + (field.decision === 'approved' ? 'bg-emerald-500' : 'bg-rose-500')} />}
                </button>;
            })}
        </div>}
        <div className="rounded-xl bg-slate-50 p-2">
            {broken[current.field.field_key] ? <p className="p-4 text-center text-sm leading-6 text-slate-600">تصویر بارگذاری نشد.</p>
                : <img src={current.url} alt={'تصویر ' + (selected + 1) + ' از ' + images.length + ' — ' + title}
                    onError={() => setBroken(items => ({ ...items, [current.field.field_key]: true }))}
                    className="mx-auto max-h-44 w-full rounded-lg object-contain sm:max-h-64" />}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 text-sm">
            <p className="font-bold">{current.caption} <span className="font-normal text-slate-600">({toPersianDigits(selected + 1)} از {toPersianDigits(images.length)})</span></p>
            <span className={'rounded-full border px-2 py-0.5 text-xs font-bold ' + currentMeta.cls}>{currentMeta.label}</span>
            <a href={current.url} target="_blank" rel="noreferrer" className="ms-auto inline-flex min-h-11 items-center px-1 text-xs font-bold text-brand-deep underline focus-visible:outline-2 focus-visible:outline-brand">باز کردن تصویر کامل</a>
        </div>
        <FieldDecisionControl field={current.field} caption={current.caption} disabled={disabled} readOnly={readOnly} advanceOnApprove={advanceOnApprove} onDecision={onDecision} onReason={onReason} />
    </div>;
}
export function ReviewAttributeValue({ attribute }: { attribute: any }) {
    return <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs leading-7">
      <p className="font-bold">{attribute.name} <span className="font-normal text-slate-500">({attribute.role === 'axis' ? 'محور تنوع' : 'ویژگی ثابت'})</span></p>
      <ul className="flex flex-wrap gap-2">{(attribute.values ?? []).map((value: any) => <li key={value.id} className="rounded-lg bg-slate-100 px-2 py-1">{value.label}</li>)}</ul>
      {attribute.source === 'requested' && <p className="text-amber-800">ویژگی یا مقدار پیشنهادی همراه محصول بازبینی می‌شود.</p>}
    </div>;
}
export function FieldValue({ field, refs = {} }: { field: ReviewField; refs?: any }) {
    const value = displayReference(field, refs) ?? field.value;
    if (/^\/variants\/[^/]+\/max_cart_qty$/.test(field.field_key) && value == null) return <p className="text-sm leading-7">بدون محدودیت تعداد</p>;
    if (field.field_key === '/productSchema') {
      const schema = refs.proposal?.productSchema ?? value;
      return <div className="space-y-2"><p className="text-xs">نوع محصول: {schema?.type === 'variable' ? 'متغیر' : 'تکی'}</p>{schema?.attributes?.map((attribute: any) => <ReviewAttributeValue key={attribute.id} attribute={attribute} />)}</div>;
    }
    if (/^\/productSchema\/attributes\/[^/]+$/.test(field.field_key)) return <ReviewAttributeValue attribute={value ?? pointerValue(refs.proposal, field.field_key)} />;
    if (field.field_key === '/variants' && Array.isArray(value)) {
      const variants = refs.proposal?.variants ?? value;
      return <ul className="space-y-2">{variants.map((variant: any, index: number) => <li key={variant.id ?? index} className="rounded-xl border bg-white p-3 text-xs leading-7">
        <p className="font-bold">{skuReviewLabel(refs.proposal, variant)}</p><p>{variant.is_active === false || variant.isActive === false ? 'کنار گذاشته‌شده از فروش' : 'ترکیب فعال'}</p>
        {variant.stock != null && <p>موجودی: {Number(variant.stock).toLocaleString('fa-IR')}</p>}
        {(variant.supplier_base_cost ?? variant.supplierBaseCost) != null && <p>قیمت پیشنهادی: {Number(variant.supplier_base_cost ?? variant.supplierBaseCost).toLocaleString('fa-IR')} تومان</p>}
      </li>)}</ul>;
    }
    if (isImageCollectionReviewField(field.field_key)) return <SupplierReviewImages value={value} />;
    const image = isImageReviewField(field.field_key) ? reviewImageSource(value) : null;
    if (image) {
      const match = field.field_key.match(/(\d+)$/);
      const num = match ? Number(match[1]) + 1 : 1;
      const alt = refs.proposal?.title ? `تصویر ${num} — ${refs.proposal.title}` : `تصویر کالا ${num}`;
      return <ReviewImage src={image} alt={alt} />;
    }
    if (value == null || value === '') return <p className="text-sm text-slate-600">ثبت نشده</p>;
    return <ExpandableText text={typeof value === 'number' ? value.toLocaleString('fa-IR') : shown(value)} />;
}
type PublicationWarehouse = { id: string; name: string; cityName: string };
type ReviewEvent = { action: string; field_key?: string };

// History is chronological. A later reviewer decision supersedes a correction,
// even if a subsequent edit has put that field back in the pending queue.
export function supplierCorrections(fields: ReviewField[], history: ReviewEvent[] = []) {
    const latest = new Map<string, number>();
    history.forEach(({ field_key }, index) => { if (field_key) latest.set(field_key, index); });
    const changed = new Set<string>();
    for (const { field_key, decision } of fields) {
        if (decision !== 'pending') continue;
        let last = -1;
        // A structural edit can be recorded at a parent JSON pointer.
        let path = field_key;
        while (path) {
            last = Math.max(last, latest.get(path) ?? -1);
            const parent = path.lastIndexOf('/');
            if (parent <= 0) break;
            path = path.slice(0, parent);
        }
        if (history[last]?.action === 'resubmitted') changed.add(field_key);
    }
    return changed;
}

type FieldReviewResponse = {
    history?: ReviewEvent[];
    proposal: any;
    fields: ReviewField[];
    brandOptions?: { id: number; titleFa: string }[];
    publicationWarehouseRequired?: boolean;
    publicationWarehouses?: PublicationWarehouse[];
};

function ReviewerInput({ field, refs, id, update, disabled }: {
    field: ReviewField; refs: any; id: string; update: (value: unknown) => void; disabled: boolean;
}) {
    const key = field.field_key;
    const caption = fieldCaption(field, refs);
    const value = field.value;
    if (isImageReviewField(key) || isImageCollectionReviewField(key)) {
        return <SupplierReviewImageEditor adminId={id} disabled={disabled} single={isImageReviewField(key)}
            value={value} onChange={images => update(isImageReviewField(key) ? images[0] : images)} />;
    }
    const options = fieldChoices(field, refs);
    if (typeof value === 'boolean') return <label className="merchant-line">
        <input type="checkbox" checked={value} disabled={disabled} onChange={event => update(event.target.checked)} />
        {value ? 'بله' : 'خیر'}
    </label>;
    if (options.length) return <ProposalSelect aria-label={caption} value={String(value)} disabled={disabled} className="supply-input"
        onPick={next => update(options.find(item => String(item.value) === next)?.value)}>
        {!options.some(item => item.value === value) && <option value={String(value)}>{shown(value)}</option>}
        {options.map(item => <option key={String(item.value)} value={String(item.value)}>{item.label}</option>)}
    </ProposalSelect>;
    if (key === '/description') return <textarea className="supply-input" aria-label={caption} rows={5}
        disabled={disabled} value={value} onChange={event => update(event.target.value)} />;
    if (key === '/fulfillmentMethod') return <ProposalSelect aria-label={caption} className="supply-input"
        value={value} disabled={disabled} onPick={update}>
        <option value="warehouse">انبار مرکزی</option><option value="supplier_direct">ارسال مستقیم</option>
    </ProposalSelect>;
    if (typeof value === 'number' || value == null && /Mm$|_qty$/.test(key))
        return <input className="supply-input tabular-nums" aria-label={caption} inputMode="numeric" disabled={disabled}
            value={value == null ? '' : fa(value)} onChange={event => {
                const text = inputDigits(event.target.value).replace(/[٬,]/g, '');
                if (!text) update(null);
                else if (/^\d+$/.test(text) && Number.isSafeInteger(Number(text))) update(Number(text));
            }} />;
    if (typeof value === 'string' && !['/productType', '/supplierWarehouseId', '/categorySlug', '/brand'].includes(key) && !key.startsWith('/nicheIds/') && !key.includes('/selection/'))
        return <input className="supply-input" aria-label={caption} disabled={disabled} value={value} onChange={event => update(event.target.value)} />;
    return <FieldValue field={field} refs={refs} />;
}

export function ProductFieldReview({ id, initialTitle, onClose, onUpdated, onRejectProduct }: {
    id: string;
    initialTitle?: string;
    onClose: (status?: ProposedProduct['status']) => void;
    onUpdated: (status?: ProposedProduct['status'], productId?: string) => void;
    onRejectProduct?: (reason: string) => Promise<void>;
}) {
    const { success } = useToast();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const reviewBody = useRef<HTMLDivElement>(null);
    const fieldHeading = useRef<HTMLHeadingElement>(null);
    const titleId = useId();
    const summaryId = useId();
    const approveAllHelpId = useId();
    const publicationWarehouseId = useId();
    const publicationWarehouseHelpId = `${publicationWarehouseId}-help`;
    const [fields, setFields] = useState<ReviewField[]>([]);
    const [baseline, setBaseline] = useState<ReviewField[]>([]);
    const [publicationWarehouses, setPublicationWarehouses] = useState<PublicationWarehouse[] | null>(null);
    const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
    const [structure, setStructure] = useState<{ patch: Record<string, unknown>; error: string } | null>(null);
    const [corrections, setCorrections] = useState<Set<string>>(new Set());
    const [showApproved, setShowApproved] = useState(false);
    const [showSummary, setShowSummary] = useState(false);
    const [selectedField, setSelectedField] = useState<string>();
    const [proposal, setProposal] = useState<FieldReviewResponse['proposal']>(null);
    const [edits, setEdits] = useState<Record<string, unknown>>({});
    const refs = useReviewReferences(proposal && { ...proposal, categorySlug: edits['/categorySlug'] ?? proposal.categorySlug });
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [actionError, setActionError] = useState('');
    const [notice, setNotice] = useState('');
    const [action, setAction] = useState<'save' | 'publish' | 'reject'>();
    const [rejecting, setRejecting] = useState(false);
    const [rejectReason, setRejectReason] = useState('');
    const endpoint = '/admin/product-field-reviews/' + encodeURIComponent(id);
    const title = proposal?.title || initialTitle;
    const readOnly = proposal?.status === 'approved';
    const canRejectProduct = onRejectProduct && !readOnly && proposal?.status !== 'rejected';
    const needsPublicationWarehouse = publicationWarehouses !== null;
    const selectedPublicationWarehouse = publicationWarehouses?.find(warehouse => warehouse.id === selectedWarehouseId);

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const opener = document.activeElement;
        dialog?.showModal();
        return () => {
            dialog?.close();
            if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);
    const applyReviewResponse = (data: FieldReviewResponse) => {
        const reviewable = data.fields.filter(isReviewable);
        setCorrections(supplierCorrections(reviewable, data.history ?? []));
        setFields(reviewable);
        setBaseline(reviewable);
        setEdits({});
        setProposal({ ...data.proposal, brandOptions: data.brandOptions ?? [] });
        setStructure(null);
        const warehouses = data.publicationWarehouseRequired ? data.publicationWarehouses ?? [] : null;
        setPublicationWarehouses(warehouses);
        setSelectedWarehouseId(selected => warehouses?.some(warehouse => warehouse.id === selected) ? selected : '');
    };
    const load = async (signal?: AbortSignal) => {
        setLoading(true);
        setLoadError('');
        try {
            const data = await apiRequest<FieldReviewResponse>(endpoint, { auth: true, signal });
            if (signal?.aborted) return;
            setSelectedField(undefined);
            applyReviewResponse(data);
        } catch (e) {
            if (!signal?.aborted) setLoadError(e instanceof Error ? e.message : 'بارگذاری ناموفق بود');
        } finally {
            if (!signal?.aborted) setLoading(false);
        }
    };
    useEffect(() => {
        const controller = new AbortController();
        void load(controller.signal);
        return () => controller.abort();
    }, [id]);

    const savedFields = new Map(baseline.map(field => [field.field_key, field]));
    const dirty = fields.filter(field => {
        const old = savedFields.get(field.field_key);
        return Object.hasOwn(edits, field.field_key) || !old || field.decision !== old.decision || (field.reason || '') !== (old.reason || '');
    });
    const rejectedCount = fields.filter(field => field.decision === 'rejected').length;
    const pendingCount = fields.filter(field => field.decision === 'pending').length;
    const publishReady = allFieldsApproved(fields);
    const canPublish = publishReady && (!needsPublicationWarehouse || !!selectedPublicationWarehouse);
    const rejectedWithoutReason = fields.some(field => field.decision === 'rejected' && !field.reason?.trim());
    const unavailable = !!action || loading || readOnly || !!loadError;
    const save = async (publish = false) => {
        if (unavailable || rejectedWithoutReason || (publish ? !canPublish : !dirty.length)) return;
        setAction(publish ? 'publish' : 'save');
        setActionError('');
        setNotice('');
        try {
            let status = proposal?.status;
            if (dirty.length) {
                const data = await apiRequest<FieldReviewResponse>(endpoint, { method: 'PUT', auth: true, body: JSON.stringify({ fields: dirty, edits: Object.keys(edits).length ? edits : undefined }) });
                applyReviewResponse(data);
                status = data.proposal.status;
                if (publish && !allFieldsApproved(data.fields.filter(isReviewable))) {
                    setActionError('برخی فیلدها تغییر کرده‌اند. موارد در انتظار را دوباره بررسی کنید.');
                    return;
                }
                const warehouseRequirementChanged = (data.publicationWarehouseRequired === true) !== needsPublicationWarehouse;
                const selectedWarehouseRemoved = selectedPublicationWarehouse && !data.publicationWarehouses?.some(warehouse => warehouse.id === selectedPublicationWarehouse.id);
                if (publish && (warehouseRequirementChanged || selectedWarehouseRemoved)) {
                    setActionError('وضعیت انبار مبدأ تغییر کرده است. اطلاعات را بررسی کنید و دوباره برای انتشار اقدام کنید.');
                    return;
                }
            }
            if (publish) {
                const publication = await apiRequest<{ success: boolean; id: string; status: string; productId: string }>('/admin/approvals/' + encodeURIComponent(id) + '/review', {
                    method: 'POST', auth: true,
                    body: JSON.stringify({ status: 'approved', supplierWarehouseId: selectedPublicationWarehouse?.id }),
                });
                if (publication?.success !== true || publication.id !== id || publication.status !== 'approved' || !publication.productId) {
                    throw new Error('انتشار کالا تأیید نشد. صف بازبینی را دوباره بررسی کنید.');
                }
                onUpdated('approved', publication.productId);
                onClose('approved');
                success('کالا تأیید و منتشر شد.');
            } else {
                setNotice(rejectedCount ? 'موارد نیازمند اصلاح برای تأمین‌کننده ارسال شد.' : 'تصمیم‌ها ذخیره شد.');
                onUpdated(status);
            }
        } catch (e) {
            setActionError(e instanceof Error ? e.message : 'ثبت تصمیم ناموفق بود.');
            if (publish && e instanceof ApiError && e.status === 409 && e.body?.code === 'publication_warehouse_unavailable') {
                setSelectedWarehouseId('');
                await load();
            }
        } finally {
            setAction(undefined);
        }
    };
    const reject = async () => {
        if (action || !onRejectProduct || !rejectReason.trim()) return;
        setAction('reject');
        setActionError('');
        try {
            await onRejectProduct(rejectReason.trim());
            onUpdated('rejected');
            onClose('rejected');
            success('کالا رد شد و دلیل آن به تأمین‌کننده ارسال شد.');
        } catch (e) {
            setActionError(e instanceof Error ? e.message : 'رد کالا ناموفق بود.');
        } finally {
            setAction(undefined);
        }
    };
    const dismiss = () => {
        if (action) return;
        if (structure) {
            setStructure(null);
            setActionError('');
        } else if (rejecting) {
            setRejecting(false);
            setActionError('');
        } else onClose();
    };

    const visibleFields = fields.filter(field => showApproved || readOnly || field.decision !== 'approved'
        || savedFields.get(field.field_key)?.decision !== 'approved')
        .sort((a, b) => Number(corrections.has(b.field_key)) - Number(corrections.has(a.field_key))
            || Number(b.field_key === '/title') - Number(a.field_key === '/title'));
    const groups = FIELD_SECTION_ORDER.map(section => ({
        ...section,
        fields: visibleFields.filter(field => fieldSection(field.field_key).id === section.id),
    }));
    const reviewOrder = groups.flatMap(group => group.fields);
    const activeField = reviewOrder.find(field => field.field_key === selectedField)
        ?? reviewOrder.find(field => corrections.has(field.field_key)) ?? reviewOrder[0];
    const activeGroup = activeField ? groups.find(group => group.id === fieldSection(activeField.field_key).id) : undefined;
    const steps = groups.filter(group => fields.some(field => fieldSection(field.field_key).id === group.id));
    const stepIndex = steps.findIndex(step => step.id === activeGroup?.id);
    const previousStep = steps[stepIndex - 1];
    const nextStep = steps[stepIndex + 1];
    useLayoutEffect(() => {
        if (loading || !corrections.size || !fieldHeading.current) return;
        fieldHeading.current.focus({ preventScroll: true });
        fieldHeading.current.scrollIntoView({ block: 'nearest' });
    }, [loading, corrections]);
    const previewImages = Array.from(new Set(fields.filter(f => isImageReviewField(f.field_key))
        .map(f => reviewImageSource(f.value)).filter((url): url is string => !!url)));
    const correct = (key: string, value: unknown) => {
        const patch: Record<string, unknown> = { [key]: value };
        if (key === '/noBrand' && value && savedFields.has('/brand')) patch['/brand'] = '';
        if (key === '/brand' && value && savedFields.has('/noBrand')) patch['/noBrand'] = false;
        if (key === '/imageUrl' && savedFields.has('/imageUrls/0')) patch['/imageUrls/0'] = value;
        if (key === '/imageUrls/0' && savedFields.has('/imageUrl')) patch['/imageUrl'] = value;
        setEdits(previous => ({ ...previous, ...patch }));
        setFields(items => items.map(item => Object.hasOwn(patch, item.field_key)
            ? { ...item, value: patch[item.field_key], decision: 'pending', reason: '' } : item));
        setActionError('');
        setNotice('');
    };

    const canToggleApproved = !readOnly && baseline.some(field => field.decision === 'approved');
    const submittedAt = proposal?.submittedAt || proposal?.createdAt || proposal?.created_at;
    const contextRows = [
        ['تأمین‌کننده', proposal?.supplierName || proposal?.supplierId],
        ['تاریخ ثبت', submittedAt && new Date(submittedAt).toLocaleDateString('fa-IR')],
        ['دسته‌بندی', refs.categories?.find((category: any) => category.slug === proposal?.categorySlug)?.title || proposal?.categorySlug || proposal?.category],
        ['گارانتی', proposal?.warranty],
        ['نوع محصول', proposal?.productType && (valueLabels[proposal.productType] ?? proposal.productType)],
    ].filter(([, value]) => value);
    const goToField = (fieldKey: string, focus = false) => {
        setSelectedField(fieldKey);
        if (reviewBody.current) reviewBody.current.scrollTop = 0;
        requestAnimationFrame(() => {
            fieldHeading.current?.scrollIntoView({ block: 'nearest' });
            if (focus) fieldHeading.current?.focus({ preventScroll: true });
        });
    };
    const firstInStep = (step: typeof groups[number]) =>
        step.fields[0] ?? fields.find(field => fieldSection(field.field_key).id === step.id);
    const openStep = (step: typeof groups[number]) => {
        const first = firstInStep(step);
        if (!first || action) return;
        if (!step.fields.length) setShowApproved(true);
        goToField(first.field_key, true);
    };
    const setFieldDecision = (fieldKey: string, decision: string) => {
        setNotice('');
        setActionError('');
        setFields(items => items.map(field => field.field_key === fieldKey ? { ...field, decision, reason: decision === 'rejected' ? field.reason : '' } : field));

    };
    const approvePendingFields = () => {
        setNotice('');
        setActionError('');
        setFields(items => items.map(field => field.decision === 'pending' ? { ...field, decision: 'approved', reason: '' } : field));
        const rejected = reviewOrder.find(field => field.decision === 'rejected' && !field.reason?.trim())
            ?? reviewOrder.find(field => field.decision === 'rejected');
        if (rejected) goToField(rejected.field_key, true);
    };
    const setFieldReason = (fieldKey: string, reason: string) => {
        setNotice('');
        setFields(items => items.map(field => field.field_key === fieldKey ? { ...field, reason } : field));
    };
    const errorMessage = actionError && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm leading-6 text-rose-900">{actionError}</p>;
    const progress = { save: 'در حال ذخیرهٔ تصمیم‌ها…', publish: 'در حال انتشار کالا…', reject: 'در حال رد کالا…' };

    return <dialog ref={dialogRef} aria-labelledby={titleId} dir="rtl"
        onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}
        data-merchant="supplier" className="panel-dialog-theme admin-product-editor m-auto h-dvh max-h-dvh w-full max-w-none overflow-hidden bg-white p-0 text-slate-900 backdrop:bg-slate-950/55 open:flex open:flex-col sm:h-[min(42rem,calc(100dvh-2rem))] sm:w-[calc(100%_-_2rem)] sm:max-w-6xl sm:rounded-xl sm:border sm:border-brand-border">
        <header className="shrink-0 border-b border-slate-200 px-3 py-1.5 sm:px-4">
            <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                    <h2 id={titleId} className="flex flex-wrap items-baseline gap-x-2 leading-5">
                        <span className="text-xs font-medium text-slate-600">{rejecting ? 'رد کالا و بازگشت به تأمین‌کننده' : 'بازبینی کالا'}</span>
                        {title && <strong className="text-sm font-extrabold [overflow-wrap:anywhere] sm:text-base">{title}</strong>}
                    </h2>
                </div>
                {!rejecting && contextRows.length > 0 && <button type="button" aria-expanded={showSummary} aria-controls={summaryId}
                    onClick={() => { setShowSummary(previous => !previous); if (reviewBody.current) reviewBody.current.scrollTop = 0; }}
                    className="ms-auto inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-bold text-brand-deep hover:bg-brand-soft">
                    <Info size={16} aria-hidden="true" /> خلاصهٔ پیشنهاد
                </button>}
                <button type="button" disabled={!!action} onClick={dismiss} className={reviewButton + ' shrink-0'}
                    aria-label={rejecting ? 'بازگشت به بازبینی' : 'بستن پنجره بازبینی'}>{rejecting ? 'بازگشت' : <X size={20} aria-hidden="true" />}</button>
            </div>
        </header>

        {structure ? <>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <SupplierProductStructuralCorrection reviewer proposal={proposal} fields={[]} busy={!!action}
                    onPatch={(patch, error) => setStructure({ patch, error })} />
            </div>
            <footer className="shrink-0 space-y-2 border-t border-brand-border p-3">
                {errorMessage}
                <div className="flex items-center gap-2">
                    <button type="button" className={reviewPrimary}
                        disabled={!!action || !!structure.error || !Object.keys(structure.patch).length}
                        onClick={async () => {
                            const changed = baseline.filter(field => Object.hasOwn(structure.patch, field.field_key))
                                .map(field => ({ ...field, decision: 'pending', reason: '' }));
                            setAction('save');
                            setActionError('');
                            try {
                                const data = await apiRequest<FieldReviewResponse>(endpoint, { method: 'PUT', auth: true,
                                    body: JSON.stringify({ fields: changed, edits: structure.patch }) });
                                applyReviewResponse(data);
                                onUpdated(data.proposal.status);
                                setNotice('ساختار ذخیره شد. موارد تغییرکرده را بررسی کنید.');
                            } catch (error) {
                                setActionError(error instanceof Error ? error.message : 'ذخیرهٔ ساختار انجام نشد.');
                            } finally { setAction(undefined); }
                        }}>{action ? 'در حال ذخیره…' : 'ذخیره و بازبینی تغییرات'}</button>
                    <button type="button" className={reviewButton} disabled={!!action} onClick={dismiss}>انصراف</button>
                </div>
            </footer>
        </> : rejecting ? <>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4">
                <p className="text-sm leading-7 text-slate-700">دلیل رد در اعلان و فهرست پیشنهادهای تأمین‌کننده نمایش داده می‌شود.</p>
                <label className="block text-sm font-bold">دلیل رد کالا
                    <textarea autoFocus aria-label="دلیل رد کالا" disabled={!!action} required value={rejectReason} rows={4}
                        onChange={event => setRejectReason(event.target.value)} placeholder="مواردی که باید اصلاح شوند را بنویسید"
                        className="mt-1 block w-full rounded-xl border border-slate-300 p-3 text-base font-normal leading-7 focus-visible:outline-2 focus-visible:outline-brand sm:text-sm" />
                </label>
            </div>
            <footer className="shrink-0 space-y-2 border-t border-slate-200 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {errorMessage}
                {action && <p role="status" className="text-xs font-bold text-slate-700">{progress[action]}</p>}
                <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={!!action || !rejectReason.trim()} onClick={() => void reject()}
                        className="min-h-11 flex-1 rounded-xl bg-rose-700 px-4 py-2 text-sm font-bold text-white hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 disabled:opacity-50 sm:flex-none">تأیید رد کالا</button>
                    <button type="button" disabled={!!action} onClick={dismiss} className={reviewButton}>انصراف</button>
                </div>
            </footer>
        </> : <>
            {((!loading && !loadError && fields.length > 0) || canRejectProduct) && <div className="shrink-0 border-b border-slate-200 bg-white px-3 sm:px-4">
                {!readOnly && <div className="flex flex-wrap items-center gap-x-2">
                    {!loading && !loadError && fields.length > 0 && <button type="button" disabled={unavailable || pendingCount === 0} onClick={approvePendingFields}
                        aria-describedby={approveAllHelpId} className={reviewButton}>تأیید همه</button>}
                    <span id={approveAllHelpId} className="sr-only">فقط موارد در انتظار تأیید می‌شوند. انتشار نیاز به تأیید نهایی دارد.</span>
                    {fields.length > 0 && <p aria-live="polite" className="text-xs leading-5 text-slate-700">{publishReady ? 'آمادهٔ انتشار' : rejectedCount ? 'نیازمند اصلاح' : 'در حال بازبینی'}</p>}
                    {canRejectProduct && <button type="button" disabled={!!action} onClick={() => { setActionError(''); setRejecting(true); }}
                        className="ms-auto min-h-11 rounded-lg px-1.5 text-xs font-bold text-rose-800 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-rose-700 disabled:opacity-50 sm:px-2 sm:text-sm">رد کل کالا</button>}
                </div>}
            </div>}
            <div ref={reviewBody} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain bg-brand-bg p-2 sm:px-4">
                {loading && <p role="status" className="rounded-xl bg-white p-3 text-sm leading-7">در حال دریافت فیلدهای بازبینی…</p>}
                {loadError && <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm leading-7 text-rose-900">
                    <p className="font-bold">بارگذاری بازبینی ناموفق بود.</p>
                    <p>{loadError}</p>
                    <button type="button" onClick={() => void load()} className={reviewButton}>تلاش مجدد</button>
                </div>}
                {readOnly && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-bold leading-6 text-emerald-800">این کالا تأیید و منتشر شده است.</p>}
                {proposal?.rejection_reason && proposal.status === 'rejected' && <p className="rounded-xl bg-rose-50 p-3 text-sm leading-6 text-rose-900">دلیل رد کالا {proposal.rejection_reason}</p>}
                {contextRows.length > 0 && <div id={summaryId} hidden={!showSummary} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs leading-5 sm:text-sm">
                    <div className="space-y-2">
                        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                            {contextRows.map(([label, value]) => <div key={label} className="flex min-w-0 items-start gap-2">
                                <dt className="shrink-0 text-slate-600">{label}</dt>
                                <dd className="min-w-0 font-semibold [overflow-wrap:anywhere]" dir="auto">{value}</dd>
                            </div>)}
                        </dl>
                        {proposal?.productType && <>
                            <p className="font-semibold">مجموع موجودی {toPersianDigits(proposal.stock ?? 0)} · قیمت مبنا {proposal.supplierBaseCost != null ? formatPrice(Number(proposal.supplierBaseCost)) + ' تومان' : 'ثبت نشده'}</p>
                            {!!proposal.variants?.length && <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                                {proposal.variants.map((variant: any, index: number) => <li key={variant.id ?? index} className="[overflow-wrap:anywhere]">تنوع {toPersianDigits(index + 1)} · {skuReviewLabel(proposal, variant)}</li>)}
                            </ul>}
                        </>}
                    </div>
                </div>}
                {proposal && refs.refsError && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">نام بعضی دسته‌ها و ویژگی‌ها بارگذاری نشد.</p>}
                {!loading && !loadError && activeField && <>
                    <nav aria-label="جابه‌جایی بین فیلدهای بازبینی" className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <select aria-label="رفتن به فیلد" value="" disabled={!!action} onChange={event => goToField(event.target.value)}
                            className="min-h-11 min-w-24 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-base text-slate-900 sm:text-sm">
                            <option value="" disabled>رفتن به فیلد</option>
                            {groups.filter(group => group.fields.length).map(group => <optgroup key={group.id} label={group.title}>
                                {group.fields.map(field => <option key={field.field_key} value={field.field_key}>
                                    {fieldCaption(field, refs)}{corrections.has(field.field_key) ? ' · اصلاح تأمین‌کننده' : ''}{field.decision === 'approved' ? ' · تأیید شده' : field.decision === 'rejected' ? ' · نیاز به اصلاح' : ''}
                                </option>)}
                            </optgroup>)}
                        </select>
                    </nav>
                    <ProductEditorWorkspace heading={titleId} preview={previewImages.length ? (
                        <SupplierProposalPreview previewOnly title={String(edits['/title'] ?? title ?? '')}
                            price={proposal?.supplierBaseCost ? formatPrice(Number(edits['/supplierBaseCost'] ?? proposal.supplierBaseCost)) + ' تومان' : ''}
                            images={previewImages} uploading={false} error="" review={false}
                            onRemove={() => {}} onUpload={() => {}} onCover={() => {}} />
                    ) : undefined}>
                        <ol className="supply-progress" aria-label="بخش‌های ویرایش و بازبینی">
                            {groups.map((group, index) => {
                                // Completed sections keep their original step and can be reopened.
                                const first = firstInStep(group);
                                const count = group.fields.filter(field => corrections.has(field.field_key)).length;
                                return <li key={group.id} aria-current={activeGroup?.id === group.id ? 'step' : undefined}>
                                    <button type="button" disabled={!first || !!action}
                                        title={!first ? 'این کالا در این مرحله فیلدی ندارد.' : undefined}
                                        onClick={() => openStep(group)}><b>{fa(index + 1)}</b>
                                        <span>{group.title}{count > 0 && <small className="review-change-label block">{fa(count)} تغییر</small>}</span>
                                    </button>
                                </li>;
                            })}
                        </ol>
                        {!readOnly && activeGroup?.id === 'variants' && proposal?.productSchema?.version === 2 &&
                            <div>
                                <button type="button" className={reviewButton} disabled={!!action || !!dirty.length}
                                    onClick={() => setStructure({ patch: {}, error: '' })}>ویرایش ویژگی‌ها و ترکیب‌ها</button>
                                {!!dirty.length && <small className="merchant-meta">ابتدا تصمیم‌ها را ذخیره کنید.</small>}
                            </div>}
                        {activeGroup?.fields.map(field => {
                            const key = field.field_key;
                            const caption = fieldCaption(field, refs);
                            const corrected = corrections.has(key);
                            return <article key={key} data-field-key={key} data-correction={corrected || undefined} className="grid min-w-0 items-start gap-2 border-b border-brand-border pb-3 lg:grid-cols-5">
                                <div className="min-w-0 space-y-2 lg:col-span-3">
                                    <h3 ref={key === activeField.field_key ? fieldHeading : undefined} tabIndex={-1}
                                        className="supply-label break-words">{caption}
                                        {corrected && <span className="review-change-label ms-2">اصلاح تأمین‌کننده</span>}
                                    </h3>
                                    {readOnly ? <FieldValue field={field} refs={refs} /> :
                                        <ReviewerInput field={field} refs={refs} id={id} disabled={!!action} update={value => correct(key, value)} />}
                                    {Object.hasOwn(edits, key) && <small className="merchant-meta">اصلاح شده · نیاز به ذخیره</small>}
                                </div>
                                <div className="min-w-0 lg:col-span-2">
                                    <FieldDecisionControl field={field} caption={caption} disabled={!!action} readOnly={readOnly}
                                        onDecision={setFieldDecision} onReason={setFieldReason} />
                                </div>
                            </article>;
                        })}
                        {steps.length > 1 && <nav aria-label="جابه‌جایی بین مراحل بازبینی" className="review-step-links">
                            {previousStep && <button type="button" disabled={!!action} onClick={() => openStep(previousStep)}>
                                <ArrowRight size={20} strokeWidth={1.5} aria-hidden="true" />
                                <span>مرحلهٔ قبل<small>{previousStep.title}</small></span>
                            </button>}
                            {nextStep && <button type="button" disabled={!!action} onClick={() => openStep(nextStep)} className="ms-auto">
                                <span>مرحلهٔ بعد<small>{nextStep.title}</small></span>
                                <ArrowLeft size={20} strokeWidth={1.5} aria-hidden="true" />
                            </button>}
                        </nav>}
                    </ProductEditorWorkspace>
                </>}
                {!loading && !loadError && canToggleApproved && <button type="button" aria-pressed={showApproved} disabled={!!action}
                    onClick={() => setShowApproved(previous => !previous)} className="min-h-11 rounded-md px-2 text-xs font-bold text-brand-deep hover:bg-brand-soft">
                    {showApproved ? 'پنهان کردن فیلدهای تأییدشده' : 'نمایش فیلدهای تأییدشده'}
                </button>}
                {!loading && !loadError && !fields.length && <p className="rounded-xl bg-white p-3 text-sm text-slate-700">فیلدی برای بازبینی ثبت نشده است.</p>}
                {!loading && publishReady && !visibleFields.length && <p className="rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800">همهٔ موارد تأیید شده‌اند.</p>}
            </div>
            {!readOnly && !loading && !loadError && fields.length > 0 && <footer className="shrink-0 space-y-1.5 border-t border-slate-200 bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-4">
                {errorMessage}
                {action && <p role="status" className="text-xs font-bold text-slate-700">{progress[action]}</p>}
                {notice && <p role="status" className="text-sm font-bold text-emerald-800">{notice}</p>}
                {publishReady && publicationWarehouses && (publicationWarehouses.length > 0 ? <div className="space-y-1">
                    <label htmlFor={publicationWarehouseId} className="block text-sm font-bold">انبار مبدأ کالا</label>
                    <p id={publicationWarehouseHelpId} className="text-xs leading-5 text-slate-700">انبار مبدأ را بر اساس محل نگهداری واقعی موجودی کالا انتخاب کنید.</p>
                    <select id={publicationWarehouseId} aria-describedby={publicationWarehouseHelpId} required disabled={!!action}
                        value={selectedWarehouseId} onChange={event => { setSelectedWarehouseId(event.target.value); setActionError(''); }}
                        className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-brand sm:text-sm">
                        <option value="">انتخاب انبار مبدأ</option>
                        {publicationWarehouses.map(warehouse => <option key={warehouse.id} value={warehouse.id}>
                            {warehouse.cityName ? `${warehouse.name} (${warehouse.cityName})` : warehouse.name}
                        </option>)}
                    </select>
                </div> : <p className="text-sm leading-6 text-amber-900">برای انتشار، تأمین‌کننده باید انبار مبدأ فعالی داشته باشد.</p>)}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs leading-5 text-slate-700">
                        {dirty.length > 0 && <p>تغییرات ذخیره‌نشده</p>}
                        {rejectedWithoutReason && <p className="font-bold text-rose-800">برای موارد ردشده دلیل بنویسید.</p>}
                    </div>
                    <div className="grid w-full grid-cols-2 gap-2 sm:ms-auto sm:flex sm:w-auto">
                        <button type="button" disabled={unavailable || !dirty.length || rejectedWithoutReason}
                            onClick={() => void save()} className={reviewButton}>{rejectedCount ? 'ارسال برای اصلاح' : 'ذخیره تصمیم‌ها'}</button>
                        <button type="button" disabled={unavailable || !canPublish}
                            onClick={() => void save(true)} className={reviewPrimary}>تأیید نهایی و انتشار</button>
                    </div>
                </div>
            </footer>}
        </>}
    </dialog>;
}
export function SupplierGranularFeedback({ proposal, fields: initial, onClose, onResubmitted }: {
    proposal: any;
    fields: any[];
    onClose: () => void;
    onResubmitted?: () => void;
}) {
    const { error, success } = useToast();
    const [edits, setEdits] = useState<Record<string, any>>({});
    const [texts, setTexts] = useState<Record<string, string>>({});
    const [structuralEdits, setStructuralEdits] = useState<Record<string, any>>({});
    const [structuralError, setStructuralError] = useState('');
    const [busy, setBusy] = useState(false);
    const refs = useReviewReferences(proposal);
    const fields: ReviewField[] = initial.filter(isReviewable).filter(f => f.field_key.startsWith('/')).map(f => { const current = pointerValue(proposal, f.field_key); return { ...f, value: current === undefined ? f.value : current }; });
    const rejected=fields.filter(f=>f.decision==='rejected');
    const other=fields.filter(f=>f.decision!=='rejected');
    const isManaged = (key: string) => key === '/productSchema' || /^\/productSchema\/attributes\/[^/]+$/.test(key) || key === '/variants' || /^\/variants\/[^/]+\/(stock|supplier_base_cost|selection\/[^/]+)$/.test(key);
    const managedStructural = proposal.schemaVersion === 2 && proposal.productSchema && rejected.some(field => isManaged(field.field_key));
    const changed={...Object.fromEntries(Object.entries(edits).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(pointerValue(proposal,key)))),...structuralEdits};
    const titleId = useId();
    const renderField = (f: ReviewField) => {
        const name = fieldCaption(f, refs);
        const reason = busy ? 'در حال ارسال اصلاحات…' : undefined;
        return <article data-field-key={f.field_key} key={f.field_key} className="supply-form supply-rule">
          <div className="supply-between">
            <h4>{name}</h4>
            <span className="supply-tag">{f.decision === 'approved' ? 'تأییدشده' : f.decision === 'rejected' ? 'نیاز به اصلاح' : 'در انتظار بازبینی'}</span>
          </div>
          <div className="merchant-meta"><p>مقدار فعلی</p><FieldValue field={f} refs={refs} /></div>
          {f.decision === 'rejected' && <>
            {f.reason && <p><strong>نظر بازبین</strong> · {f.reason}</p>}
            <p className="merchant-meta">مقدار اصلاح‌شده</p>
            {managedStructural && isManaged(f.field_key) ? <p className="merchant-meta">این مورد را در فرم ویژگی‌ها و ترکیب‌ها اصلاح کن.</p>
              : fieldChoices(f, refs).length || /^\/variants\/[^/]+\/selection\/[^/]+$/.test(f.field_key) ? (
                <select aria-label={name} disabled={busy} title={reason} className="supply-input"
                  value={String(edits[f.field_key] ?? f.value ?? '')} onChange={event => {
                    const selected = fieldChoices(f, refs).find(v => String(v.value) === event.target.value);
                    if (selected) setEdits(p => ({ ...p, [f.field_key]: selected.value }));
                  }}>
                  <option value={String(f.value ?? '')}>{shown(displayReference(f, refs) ?? f.value)}</option>
                  {fieldChoices(f, refs).filter(v => String(v.value) !== String(f.value ?? '')).map(v => (
                    <option key={String(v.value)} value={String(v.value)}>{v.label}</option>
                  ))}
                </select>
              ) : isImageReviewField(f.field_key) || isImageCollectionReviewField(f.field_key) ? (
                <SupplierReviewImageEditor value={edits[f.field_key] ?? f.value} disabled={busy} single={isImageReviewField(f.field_key)}
                  onChange={images => setEdits(previous => ({ ...previous, [f.field_key]: isImageReviewField(f.field_key) ? images[0] : images }))} />
              ) : typeof f.value === 'boolean' ? (
                <select aria-label={name} className="supply-input" value={String(edits[f.field_key] ?? f.value)}
                  onChange={event => setEdits(p => ({ ...p, [f.field_key]: event.target.value === 'true' }))}>
                  <option value="true">بله</option><option value="false">خیر</option>
                </select>
              ) : (
                <textarea aria-label={name} disabled={busy} title={reason} rows={f.field_key === '/description' ? 6 : 2}
                  className="supply-input py-2" value={texts[f.field_key] ?? (typeof f.value === 'object' ? '' : String(f.value ?? ''))}
                  onChange={event => {
                    const text = event.target.value;
                    setTexts(p => ({ ...p, [f.field_key]: text }));
                    let value: any = text;
                    if (/^\/variants\/[^/]+\/(min_cart_qty|max_cart_qty)$/.test(f.field_key)) value = cartLimitCorrectionValue(f.field_key, inputDigits(text));
                    else if (typeof f.value === 'number' || /^\/(packagingLengthMm|packagingWidthMm|packagingHeightMm)$/.test(f.field_key))
                      value = text === '' ? '' : Number(inputAmount(text));
                    else if (f.value && typeof f.value === 'object')
                      value = Array.isArray(f.value) ? text.split('\n').filter(Boolean) : Object.fromEntries(text.split('\n').map(line => {
                        const i = line.indexOf(':');
                        return i < 0 ? [line, ''] : [line.slice(0, i).trim(), line.slice(i + 1).trim()];
                      }));
                    setEdits(p => ({ ...p, [f.field_key]: value }));
                  }} placeholder={f.field_key.endsWith('/max_cart_qty') ? 'خالی بگذارید تا محدودیت تعداد برداشته شود' : 'مقدار اصلاح‌شده'} />
              )}
          </>}
        </article>;
    };
    const submit = async () => { if (structuralError || !Object.keys(changed).length)
        return; setBusy(true); try {
        await supplierApi.resubmitCatalogReview(proposal.id, changed);
        success('اصلاحات برای بازبینی مجدد ارسال شد.');
        onResubmitted?.();
        onClose();
    }
    catch (e) {
        error(e instanceof Error ? e.message : 'ارسال اصلاحات ناموفق بود');
    }
    finally {
        setBusy(false);
    } };
    return <SupplierDialog wide role="dialog" titleId={titleId} onDismiss={busy ? undefined : onClose}>
      <SupplyDialogTitle id={titleId} title="نتیجهٔ بازبینی کالا" detail={proposal.title} onClose={onClose} busy={busy}
        help="فقط موارد ردشده را اصلاح کن. بقیهٔ اطلاعات کالا به همان شکل می‌ماند." />
      <div className="merchant-stack">
          <p role="status">{rejected.length ? fa(rejected.length) + ' مورد نیاز به اصلاح دارد.' : 'موردی برای اصلاح نداری.'}</p>
          {rejected.map(renderField)}
          {managedStructural && <SupplierProductStructuralCorrection key={proposal.id} proposal={proposal} fields={fields} busy={busy} onPatch={(patch, message) => { setStructuralEdits(patch); setStructuralError(message); }} />}
          {other.length > 0 && <details className="supply-detail">
            <summary>سایر اطلاعات کالا ({fa(other.filter(f => f.decision === 'approved').length)} تأییدشده، {fa(other.filter(f => f.decision === 'pending').length)} در انتظار بررسی)</summary>
            {other.map(renderField)}
          </details>}
          {rejected.length > 0 && <div className="supply-form">
            <p className="merchant-meta">{fa(Object.keys(changed).length)} از {fa(rejected.length)} اصلاح آمادهٔ ارسال</p>
            <PanelAction pending={busy} reason={structuralError || (!Object.keys(changed).length ? 'ابتدا یکی از موارد ردشده را اصلاح کن.' : undefined)}
              onClick={() => void submit()}>ارسال اصلاحات برای بازبینی</PanelAction>
          </div>}
      </div>
    </SupplierDialog>;
}
