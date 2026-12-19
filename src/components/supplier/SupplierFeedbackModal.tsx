import { SupplierGranularFeedback } from '../admin/ProductFieldReview';
import React, { useState, useCallback, useId } from 'react';
import { useToast } from '../../context/ToastContext';
import { supplierApi } from '../../services/supplierApi';
import { Loader2, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { SupplierDialog, SupplierDialogHeading } from './SupplierDialog';
import { SupplierResourceState } from './SupplierResourceState';
import { useSupplierResource } from './useSupplierResource';
import { SupplierReviewImages, SupplierReviewImageEditor } from './SupplierReviewImages';

// Live manager-feedback modal (zl): per-field review dossier for one
// proposal + resubmission of rejected fields. Field rows follow live's
// yl list (CatalogReviewDossier). Newline is the separator for specs,
// images and variants lines (live joins/splits on newline).
const FIELDS = [
  { key: 'title', label: 'نام محصول' },
  { key: 'images', label: 'تصاویر' },
  { key: 'description', label: 'توضیحات' },
  { key: 'specs', label: 'مشخصات فنی' },
  { key: 'brand', label: 'برند' },
  { key: 'price_c', label: 'قیمت خرید (C)' },
  { key: 'stock', label: 'موجودی اولیه' },
  { key: 'variants', label: 'تنوع‌ها' },
  { key: 'category', label: 'دسته‌بندی' },
  { key: 'warranty', label: 'گارانتی' },
];

const formatNumber = (raw: string): string => {
  const digits = raw.replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch))).replace(/[^0-9]/g, '');
  if (digits === '') return '';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '٬').replace(/\d/g, (ch) => '۰۱۲۳۴۵۶۷۸۹'[parseInt(ch, 10)]);
};

const parseDigits = (raw: string): string =>
  raw.replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch))).replace(/[^0-9]/g, '');

const strOf = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

const proposalValue = (proposal: any, key: string): string => {
  const get = (k: string) => (proposal && proposal[k] !== undefined && proposal[k] !== null ? proposal[k] : '');
  switch (key) {
    case 'title':
      return strOf(get('title'));
    case 'description':
      return strOf(get('description') || get('desc'));
    case 'price_c':
      return strOf(get('supplierBaseCost') ?? get('price_c') ?? get('cost'));
    case 'stock':
      return strOf(get('stock') ?? get('initial_stock'));
    case 'barcode':
      return strOf(get('barcode'));
    case 'category':
      return strOf(get('categorySlug') || get('category'));
    case 'warranty':
      return strOf(get('warranty'));
    case 'specs': {
      const w = get('specs') || get('attributes') || {};
      if (typeof w === 'object') return Object.entries(w).map(([k, v]) => `${k}: ${v}`).join('\n');
      return strOf(w);
    }
    case 'images': {
      const arr = Array.isArray(get('imageUrls')) ? get('imageUrls') : Array.isArray(get('images')) ? get('images') : [];
      const single = get('imageUrl') || get('image_url') || get('image');
      const all = arr.length ? arr : single ? [single] : [];
      return all.join('\n');
    }
    case 'variants': {
      const w = get('variants');
      if (!Array.isArray(w)) return '';
      return w.map((v: any) => {
        const attrs = v.attributes && typeof v.attributes === 'object' ? Object.entries(v.attributes).map(([k, val]) => `${k}: ${val}`).join('، ') : '';
        const cost = v.supplier_base_cost ?? v.supplierBaseCost ?? null;
        return `${v.variant_name || v.name || ''} | ${v.stock ?? 0}${cost !== null && cost !== '' ? ` | ${cost}` : ''}${attrs ? ` | ${attrs}` : ''}`;
      }).join('\n');
    }
    default:
      return '';
  }
};

const parseVariantsText = (text: string): any[] => {
  const out: any[] = [];
  text.split('\n').forEach((line) => {
    const parts = line.split('|').map((p) => p.trim());
    const name = parts[0] || '';
    if (!name) return;
    const stockDigits = parseDigits(parts[1] || '');
    const stock = stockDigits ? parseInt(stockDigits, 10) : 0;
    const attrs: Record<string, string> = {};
    let cost: number | undefined;
    for (const part of parts.slice(2)) {
      if (!part) continue;
      if (part.includes(':')) {
        part.split('،').forEach((pair) => {
          const i = pair.indexOf(':');
          if (i > 0) {
            const k = pair.slice(0, i).trim();
            const v = pair.slice(i + 1).trim();
            if (k && v) attrs[k] = v;
          }
        });
      } else {
        const d = parseDigits(part);
        const n = d ? parseInt(d, 10) : NaN;
        if (Number.isSafeInteger(n) && n > 0) cost = n;
      }
    }
    out.push({ variant_name: name, attributes: attrs, stock: Number.isSafeInteger(stock) && stock >= 0 ? stock : 0, ...(cost !== undefined ? { supplier_base_cost: cost } : {}) });
  });
  return out;
};

export const SupplierFeedbackModal: React.FC<{
  proposalId: string;
  onClose: () => void;
  onResubmitted?: () => void;
}> = ({ proposalId, onClose, onResubmitted }) => {
  const { success, error } = useToast();
  const titleId = useId();
  const load = useCallback(() => supplierApi.getCatalogReview(proposalId), [proposalId]);
  const review = useSupplierResource(load);
  const proposal = review.data?.proposal;
  const fields: any[] = review.data?.fields ?? [];
  const history: any[] = review.data?.history ?? [];
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);


  const fieldByKey = Object.fromEntries(fields.map((f) => [f.field_key, f]));
  const rejected = fields.filter((f) => f.decision === 'rejected');
  const status = proposal?.status;

  const editorFor = (key: string) => {
    const value = edits[key] !== undefined ? edits[key] : proposalValue(proposal, key);
    const set = (v: string) => setEdits((prev) => ({ ...prev, [key]: v }));
    const base = 'w-full rounded-xl border border-slate-300 px-3 py-2 text-sm mt-2 bg-white';
    switch (key) {
      case 'description':
        return <textarea className={`${base} min-h-[90px] leading-6`} value={value} onChange={(e) => set(e.target.value)} placeholder="متن اصلاح‌شده توضیحات…" />;
      case 'price_c':
      case 'stock':
        return <input type="text" inputMode="numeric" min="0" className={base} value={formatNumber(value)} onChange={(e) => set(e.target.value)} dir="ltr" placeholder="عدد اصلاح‌شده" />;
      case 'specs':
        return <textarea className={`${base} min-h-[90px] font-mono`} value={value} onChange={(e) => set(e.target.value)} dir="ltr" placeholder="هر مشخصات در یک خط — قالب: نام: مقدار" />;
      case 'images':
        return <SupplierReviewImageEditor value={value} disabled={submitting} onChange={images => set(images.join('\n'))} />;
      case 'variants':
        return <textarea className={`${base} min-h-[90px] font-mono`} value={value} onChange={(e) => set(e.target.value)} dir="rtl" placeholder="هر تنوع در یک خط — قالب: نام تنوع | موجودی | قیمت عمده (تومان، اختیاری) | رنگ: مقدار، سایز: مقدار" />;
      case 'category':
        return <input className={base} value={value} onChange={(e) => set(e.target.value)} placeholder="شناسه دسته‌بندی" />;
      default:
        return <input className={base} value={value} onChange={(e) => set(e.target.value)} placeholder="مقدار اصلاح‌شده…" />;
    }
  };

  const resubmit = async () => {
    if (rejected.length === 0) {
      error('فیلد ردشده‌ای برای اصلاح وجود ندارد.');
      return;
    }
    const data: Record<string, unknown> = {};
    for (const f of rejected) {
      const key = f.field_key;
      if (edits[key] === undefined) continue;
      const raw = edits[key].trim();
      switch (key) {
        case 'title':
          if (raw) data.title = raw;
          break;
        case 'description':
          if (raw) data.description = raw;
          break;
        case 'price_c': {
          const digits = parseDigits(raw);
          const n = Number(digits);
          if (digits && /^[0-9۰-۹٬,\s]+$/.test(raw) && Number.isSafeInteger(n)) data.supplierBaseCost = n;
          break;
        }
        case 'stock': {
          const n = parseInt(parseDigits(raw), 10);
          if (raw && Number.isSafeInteger(n) && n >= 0) data.stock = n;
          break;
        }
        case 'barcode':
          if (raw) data.barcode = raw;
          break;
        case 'category':
          if (raw) data.categorySlug = raw;
          break;
        case 'warranty':
          if (raw) data.warranty = raw;
          break;
        case 'specs': {
          const obj: Record<string, string> = {};
          raw.split('\n').forEach((line) => {
            const i = line.indexOf(':');
            if (i > 0) {
              const k = line.slice(0, i).trim();
              const v = line.slice(i + 1).trim();
              if (k) obj[k] = v;
            }
          });
          data.specs = obj;
          break;
        }
        case 'images': {
          const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
          if (lines.length > 0) {
            data.imageUrls = lines;
            data.imageUrl = lines[0];
          }
          break;
        }
        case 'variants':
          data.variants = parseVariantsText(raw);
          break;
        default:
          break;
      }
    }
    if (Object.keys(data).length === 0) {
      error('حداقل یک فیلد ردشده را اصلاح کنید تا ارسال مجدد انجام شود.');
      return;
    }
    setSubmitting(true);
    try {
      await supplierApi.resubmitCatalogReview(proposalId, data);
      success('اصلاحات شما برای بررسی مجدد ارسال شد.');
      onResubmitted?.();
      onClose();
    } catch (cause) {
      error(cause instanceof Error ? cause.message : 'خطا در ارسال مجدد.');
    } finally {
      setSubmitting(false);
    }
  };

  if (review.loading || review.error || !proposal) {
    return <SupplierDialog titleId={titleId} onDismiss={onClose}>
      <SupplierDialogHeading id={titleId} title="نتیجه بررسی مدیر" onClose={onClose} />
      <SupplierResourceState loading={review.loading} error={review.error || 'نتیجهٔ بررسی دریافت نشد.'} retry={review.reload} />
    </SupplierDialog>;
  }

  if (fields.some(f => String(f.field_key).startsWith('/'))) return <SupplierGranularFeedback proposal={proposal} fields={fields} onClose={onClose} onResubmitted={onResubmitted}/>;

  return (
    <SupplierDialog titleId={titleId} onDismiss={submitting ? undefined : onClose} wide>
      <SupplierDialogHeading id={titleId} title="نتیجه بررسی مدیر" detail={proposal?.title} onClose={onClose} busy={submitting} />
      <div className="space-y-3">
          {status === 'rejected' && (
            <div className="mt-2 flex items-center gap-2 text-sm bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              <XCircle className="w-4 h-4 text-red-600 shrink-0"  strokeWidth={1.5}/>
              <div>
                <p>{rejected.length ? 'بازبین برای بعضی موارد درخواست اصلاح ثبت کرده است.' : 'این پیشنهاد تأیید نشد.'}</p>
                {proposal.rejection_reason && <p className="mt-1 [overflow-wrap:anywhere]">{proposal.rejection_reason}</p>}
              </div>
            </div>
          )}
          {status === 'approved' && (
            <div className="mt-2 flex items-center gap-2 text-sm bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0"  strokeWidth={1.5}/>
              <span>تبریک! محصول تأیید و به کاتالوگ اضافه شد.</span>
            </div>
          )}
        <div className="grid gap-3">
          {FIELDS.slice().sort((a,b)=>Number(fieldByKey[b.key]?.decision==='rejected')-Number(fieldByKey[a.key]?.decision==='rejected')).map((field) => {
            const f = fieldByKey[field.key];
            const decision = f?.decision || 'pending';
            return (
              <div key={field.key} className={`min-w-0 rounded-xl border border-slate-200 p-3 sm:p-4 ${decision === 'rejected' ? 'bg-red-50/60' : ''}`}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-sm">{field.label}</p>
                  {decision === 'approved' && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3"  strokeWidth={1.5}/>
                      تأیید شد
                    </span>
                  )}
                  {decision === 'rejected' && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-700 flex items-center gap-1">
                      <XCircle className="w-3 h-3"  strokeWidth={1.5}/>
                      نیاز به اصلاح
                    </span>
                  )}
                  {decision === 'pending' && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-stone-100 text-stone-500 flex items-center gap-1">
                      <Clock className="w-3 h-3"  strokeWidth={1.5}/>
                      در انتظار بررسی
                    </span>
                  )}
                </div>
                <div className="rounded-xl bg-slate-50 p-3">
                  {field.key === 'images' ? <SupplierReviewImages value={proposalValue(proposal, field.key)} />
                    : <p className="whitespace-pre-wrap break-words text-sm leading-7">{proposalValue(proposal, field.key) || 'ثبت نشده'}</p>}
                </div>
                {decision === 'rejected' && f?.reason && (
                  <div className="mt-2 text-sm bg-white border border-red-200 rounded-xl px-3 py-2">
                    <p className="text-xs font-bold text-red-600 mb-1">دلیل مدیر:</p>
                    <p className="leading-6">{f.reason}</p>
                  </div>
                )}
                {decision === 'rejected' && status === 'rejected' && (
                  <div className="mt-2 bg-white border border-amber-200 rounded-xl px-3 py-2.5">
                    <p className="text-xs font-bold text-amber-700 mb-0.5">اصلاح این فیلد:</p>
                    {editorFor(field.key)}
                  </div>
                )}
              </div>
            );
          })}
          {history.length > 0 && (
            <div className="px-5 py-4 bg-stone-50">
              <p className="font-bold text-sm mb-2">سوابق</p>
              {history.map((h: any, idx: number) => (
                <p key={idx} className="text-xs text-stone-500 py-0.5">
                  {new Date(h.created_at).toLocaleString('fa-IR')} — {h.action === 'resubmitted' ? 'ارسال مجدد شما' : h.action}{h.field_key ? ` (${h.field_key})` : ''}{h.reason ? `: ${h.reason}` : ''}
                </p>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white pt-3">
          <button type="button" onClick={onClose} disabled={submitting} className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm">بستن</button>
          {status === 'rejected' && (
            <button type="button" onClick={resubmit} disabled={submitting} className="px-5 py-2 text-sm font-bold rounded-xl bg-violet-600 text-white flex items-center gap-2 disabled:opacity-50">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin"  strokeWidth={1.5}/> : null}
              اصلاح و ارسال مجدد
            </button>
          )}
        </div>
      </div>
    </SupplierDialog>
  );
};
