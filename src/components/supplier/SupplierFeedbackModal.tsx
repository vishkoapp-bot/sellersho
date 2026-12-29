import { SupplierGranularFeedback } from '../admin/ProductFieldReview';
import React, { useState, useCallback, useId } from 'react';
import { useToast } from '../../context/ToastContext';
import { supplierApi } from '../../services/supplierApi';
import { fa, inputAmount, inputDigits, PanelAction } from '../common/MerchantUI';
import { SupplierDialog } from './SupplierDialog';
import { SupplyDialogTitle, SupplierResourceState } from './SupplierPanel';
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
  { key: 'price_c', label: 'قیمت پیشنهادی شما (تومان)' },
  { key: 'stock', label: 'موجودی اولیه' },
  { key: 'variants', label: 'تنوع‌ها' },
  { key: 'category', label: 'دسته‌بندی' },
  { key: 'warranty', label: 'گارانتی' },
];

const digitGroup = new Intl.NumberFormat('fa-IR');
const parseDigits = (raw: string) => inputDigits(raw).replace(/[^0-9]/gu, '');
const formatNumber = (raw: string) => {
  const digits = parseDigits(raw);
  return digits ? digitGroup.format(BigInt(digits)) : '';
};

const strOf = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

const proposalValue = (proposal: any, key: string, preview = false): string => {
  const amount = (value: unknown) => {
    const raw = strOf(value);
    if (!preview) return raw;
    const digits = inputAmount(raw.trim());
    return /^\d+$/.test(digits) ? digitGroup.format(BigInt(digits)) : raw;
  };
  const get = (k: string) => (proposal && proposal[k] !== undefined && proposal[k] !== null ? proposal[k] : '');
  switch (key) {
    case 'title':
      return strOf(get('title'));
    case 'description':
      return strOf(get('description') || get('desc'));
    case 'price_c':
      return amount(proposal?.supplierBaseCost ?? proposal?.price_c ?? proposal?.cost);
    case 'stock':
      return amount(proposal?.stock ?? proposal?.initial_stock);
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
        return `${v.variant_name || v.name || ''} | ${amount(v.stock ?? (preview ? 'ثبت نشده' : 0))}${cost !== null && cost !== '' ? ` | ${amount(cost)}` : ''}${attrs ? ` | ${attrs}` : ''}`;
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
    const label = FIELDS.find(field => field.key === key)?.label ?? 'مقدار اصلاح‌شده';
    const base = 'supply-input';
    switch (key) {
      case 'description':
        return <textarea aria-label={label} rows={4} className={base} value={value} onChange={(e) => set(e.target.value)} placeholder="متن اصلاح‌شده توضیحات…" />;
      case 'price_c':
      case 'stock':
        return <input aria-label={label} type="text" inputMode="numeric" min="0" className={base} value={formatNumber(value)} onChange={(e) => set(inputDigits(e.target.value))} dir="ltr" placeholder="عدد اصلاح‌شده" />;
      case 'specs':
        return <textarea aria-label={label} rows={4} className={base} value={value} onChange={(e) => set(e.target.value)} dir="auto" placeholder="هر ویژگی در یک خط، نام و مقدار را با «:» جدا کنید." />;
      case 'images':
        return <SupplierReviewImageEditor merchant value={value} disabled={submitting} onChange={images => set(images.join('\n'))} />;
      case 'variants':
        return <textarea aria-label={label} rows={4} className={base} value={value} onChange={(e) => set(e.target.value)} dir="rtl" placeholder="هر تنوع در یک خط — قالب: نام تنوع | موجودی | قیمت پیشنهادی شما (تومان، اختیاری) | رنگ: مقدار، سایز: مقدار" />;
      case 'category':
        return <input aria-label={label} className={base} value={value} onChange={(e) => set(e.target.value)} placeholder="شناسه دسته‌بندی" />;
      default:
        return <input aria-label={label} className={base} value={value} onChange={(e) => set(e.target.value)} placeholder="مقدار اصلاح‌شده…" />;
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
      <SupplyDialogTitle id={titleId} title="نتیجه بررسی مدیر" onClose={onClose} />
      <SupplierResourceState loading={review.loading} error={review.error || 'نتیجهٔ بررسی دریافت نشد.'} retry={review.reload} />
    </SupplierDialog>;
  }

  if (fields.some(f => String(f.field_key).startsWith('/'))) return <SupplierGranularFeedback proposal={proposal} fields={fields} onClose={onClose} onResubmitted={onResubmitted}/>;

  return (
    <SupplierDialog titleId={titleId} onDismiss={submitting ? undefined : onClose} wide>
      <SupplyDialogTitle id={titleId} title="نتیجه بررسی مدیر" detail={proposal?.title} onClose={onClose} busy={submitting}
        help="نظر مدیر را بخوان و فقط مقدارهای نیازمند اصلاح را تغییر بده. بعد از ارسال، وضعیت را در بخش «در انتظار بررسی» ببین." />
      <div className="merchant-stack">
        {status === 'rejected' && <p role="status">
          {rejected.length ? fa(rejected.length) + ' مورد نیاز به اصلاح دارد.' : 'این پیشنهاد تأیید نشد.'}
          {proposal.rejection_reason && ' ' + proposal.rejection_reason}
        </p>}
        {status === 'approved' && <p role="status">کالا تأیید شده است.</p>}
        {status === 'pending' && <p role="status">پیشنهاد در انتظار بررسی مدیر است.</p>}
        {FIELDS.filter(field => fieldByKey[field.key]?.decision === 'rejected').map(field => (
          <section key={field.key} className="supply-form supply-rule">
            <h4>{field.label}</h4>
            {field.key === 'images' ? <SupplierReviewImages merchant value={proposalValue(proposal, field.key)} />
              : <p className="merchant-meta">مقدار فعلی · {proposalValue(proposal, field.key, true) || 'ثبت نشده'}</p>}
            {fieldByKey[field.key]?.reason && <p>نظر مدیر · {fieldByKey[field.key].reason}</p>}
            {status === 'rejected' && <div className="supply-form"><strong>مقدار اصلاح‌شده</strong>{editorFor(field.key)}</div>}
          </section>
        ))}
        <details className="supply-detail">
          <summary>سایر اطلاعات پیشنهاد</summary>
          {FIELDS.filter(field => fieldByKey[field.key]?.decision !== 'rejected').map(field => (
            <div key={field.key} className="supply-form supply-rule">
              <div className="supply-between">
                <strong>{field.label}</strong>
                <span className="supply-tag">{fieldByKey[field.key]?.decision === 'approved' ? 'تأیید شد' : 'در انتظار بررسی'}</span>
              </div>
              {field.key === 'images' ? <SupplierReviewImages merchant value={proposalValue(proposal, field.key)} />
                : <p className="whitespace-pre-line">{proposalValue(proposal, field.key, true) || 'ثبت نشده'}</p>}
            </div>
          ))}
        </details>
        {history.length > 0 && <details className="supply-detail">
          <summary>سوابق بررسی</summary>
          {history.map((event: any, index: number) => (
            <p key={index}>
              {new Date(event.created_at).toLocaleString('fa-IR')} · {event.action === 'resubmitted' ? 'ارسال مجدد شما' : event.action}
              {event.field_key && ' · ' + (FIELDS.find(field => field.key === event.field_key)?.label || event.field_key)}
              {event.reason && ' · ' + event.reason}
            </p>
          ))}
        </details>}
        <div className="supply-between">
          {status === 'rejected' && rejected.length > 0 && <PanelAction onClick={resubmit} pending={submitting}>اصلاح و ارسال مجدد</PanelAction>}
          <PanelAction secondary disabled={submitting} title={submitting ? 'در حال ارسال اصلاحات…' : undefined} onClick={onClose}>بستن</PanelAction>
        </div>
      </div>
    </SupplierDialog>
  );
};
