import { useRef, useState } from 'react';
import { fa, MerchantImage } from '../common/MerchantUI';
import { supplierApi } from '../../services/supplierApi';
import { useToast } from '../../context/ToastContext';

export function reviewImageSource(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const src = value.trim();
  if (/^https?:\/\//i.test(src) || src.startsWith('/static/')) return src;
  return src.startsWith('static/') ? '/' + src : null;
}

export function reviewImageSources(value: unknown): string[] {
  const entries = Array.isArray(value) ? value : typeof value === 'string' ? value.split('\n') : [];
  return entries.flatMap(entry => reviewImageSource(entry) ?? []);
}

export function SupplierReviewImages({ value, merchant = false }: { value: unknown; merchant?: boolean }) {
  const Photo = merchant ? MerchantImage : 'img';
  const images = reviewImageSources(value);
  if (!images.length) return <p className="text-sm text-slate-600">تصویری ثبت نشده است.</p>;
  return <ul className="flex flex-wrap gap-2" aria-label="تصاویر کالا">{images.map((src, index) => (
    <li key={src + index} className="min-w-0">
      <a href={src} target="_blank" rel="noreferrer" className="block size-24 overflow-hidden rounded-xl border border-slate-200 bg-white focus-visible:ring-2 focus-visible:ring-brand">
        <Photo src={src} alt={'تصویر ' + (merchant ? fa(index + 1) : index + 1) + ' کالا'} loading="lazy" className="size-full object-contain" />
      </a>
    </li>
  ))}</ul>;
}

export function SupplierReviewImageEditor({ value, onChange, single = false, disabled = false, merchant = false, adminId }: {
  adminId?: string;
  merchant?: boolean;
  value: unknown;
  onChange: (images: string[]) => void;
  single?: boolean;
  disabled?: boolean;
}) {
  const { error } = useToast();
  const [busy, setBusy] = useState(false);
  const request = useRef(false);
  const images = reviewImageSources(value);
  const upload = async (files: File[]) => {
    if (!files.length || request.current || disabled) return;
    if (!single && images.length + files.length > 8) { error('حداکثر ۸ تصویر برای هر کالا مجاز است.'); return; }
    if (files.some(file => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024)) {
      error('تصویر JPG، PNG یا WEBP با حداکثر حجم ۲ مگابایت انتخاب کنید.');
      return;
    }
    request.current = true;
    setBusy(true);
    try {
      const uploaded: string[] = [];
      for (const file of files) uploaded.push((await supplierApi.uploadVariantImage(file, undefined, adminId)).imageUrl);
      onChange(single ? uploaded.slice(0, 1) : [...images, ...uploaded]);
    } catch (cause) {
      error(cause instanceof Error ? cause.message : 'بارگذاری تصویر انجام نشد.');
    } finally {
      request.current = false;
      setBusy(false);
    }
  };
  const locked = disabled || busy;
  const Photo = merchant ? MerchantImage : 'img';
  return <div className="mt-2 space-y-2">
    <div className="flex flex-wrap gap-2">
      {images.map((src, index) => <div key={src + index} className="w-24 rounded-xl border border-slate-200 p-1">
        <Photo src={src} alt={'پیش‌نمایش تصویر ' + (merchant ? fa(index + 1) : index + 1)} className="aspect-square w-full rounded-lg object-contain" />
        {!single && <div className="grid text-[11px] font-bold">
          {index === 0 ? <span className="py-2 text-center">تصویر شاخص</span>
            : <button type="button" disabled={locked} className="min-h-11 text-brand-deep" onClick={() => onChange([src, ...images.filter((_, i) => i !== index)])}>شاخص شود</button>}
          <button type="button" disabled={locked || images.length === 1} className="min-h-11 text-rose-700 disabled:opacity-40" onClick={() => onChange(images.filter((_, i) => i !== index))}>حذف</button>
        </div>}
      </div>)}
    </div>
    <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-brand-border px-3 text-sm font-bold text-brand-deep focus-within:ring-2 focus-within:ring-brand">
      {busy ? 'در حال بارگذاری…' : single ? 'جایگزینی تصویر' : 'افزودن تصویر'}
      <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" multiple={!single} disabled={locked}
        onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void upload(files); }} />
    </label>
  </div>;
}
