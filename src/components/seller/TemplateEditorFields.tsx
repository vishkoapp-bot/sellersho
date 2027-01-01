import { MerchantImage } from '../common/MerchantUI';
import { createContext, useContext, useId, useState } from 'react';
import { ImagePlus, LoaderCircle, Trash2 } from 'lucide-react';
import { isContentTextValid, uploadStoreImage, type ContentLimits } from '../../services/contentPolicy';
import { toPersianDigits } from '../../utils/formatters';
import { storeLogo, templateImage } from '../storefront/templates/templateContent';

export const PREVIEW_NOTE = 'پیش‌نمایش این تغییر در شبیه‌ساز همین صفحه نمایش داده می‌شود.';
export const SECTION_HELP: Record<string, string> = {
  announcement: 'پیام کوتاهی بالای منوی فروشگاه نشان می‌دهد.',
  hero: 'تصویر، عنوان و دکمهٔ ابتدای فروشگاه را تنظیم کن.',
  heroSlides: 'اسلایدهای ابتدای فروشگاه را با تصویر و مقصد جداگانه بساز.',
  categoryRail: 'دسته‌های دارای کالا را با تصویر و عنوان دلخواه نمایش می‌دهد.',
  categoryGrid: 'دسته‌های دیگر را در یک شبکهٔ تصویری نمایش می‌دهد.',
  banners: 'برای هر بنر تبلیغاتی یک تصویر و مقصد جداگانه انتخاب کن.',
  promo: 'بنرهای تصویری را به کالا یا بخشی از همین فروشگاه وصل کن.',
  deals: 'کالاهای دارای تخفیف را به ترتیب بیشترین تخفیف نمایش می‌دهد.',
  timedDeals: 'هنگام اجرای پیشنهاد ویژه، کالاها و زمان باقی‌مانده را نشان می‌دهد.',
  campaign: 'کالاهای کمپین فعال فروشگاه را تا پایان مهلت آن نمایش می‌دهد.',
  brands: 'نام برندهای موجود در فهرست کالاهای فروشگاه را نشان می‌دهد.',
  featured: 'کالاهای منتخب این فروشگاه را برجسته می‌کند.',
  bestsellers: 'کالاهای دارای فروش را بر اساس تعداد فروش مرتب می‌کند.',
  topRated: 'کالاهای دارای امتیاز را از بالاترین امتیاز نمایش می‌دهد.',
  discounted: 'کالاهای تخفیف‌دار فروشگاه را یک‌جا نشان می‌دهد.',
  products: 'فهرست کالاها، جست‌وجو و فیلترهای فروشگاه را نمایش می‌دهد.',
  allProducts: 'فهرست کامل کالاهای منتشرشدهٔ این فروشگاه را نشان می‌دهد.',
  lookbook: 'یک مجموعه را با تصویر بزرگ، عنوان و دکمه معرفی کن.',
  collections: 'تصاویر کالاهای هر دسته را کنار هم قرار می‌دهد.',
  trustStrip: 'فقط نشان‌های تأییدشدهٔ فروشگاه در این بخش نمایش داده می‌شوند.',
  testimonials: 'دیدگاه‌های تأییدشدهٔ خریداران این فروشگاه به‌صورت خودکار نمایش داده می‌شوند.',
  faq: 'پرسش‌ها و پاسخ‌های مشترک را مدیر پلتفرم منتشر می‌کند.',
  about: 'معرفی فروشگاه از نام و دسته‌های کالاهای منتشرشده ساخته می‌شود.',
};

export interface DestinationGroup {
  label: string;
  options: { value: string; label: string }[];
}

export const TemplateFieldContext = createContext<{
  limits: ContentLimits;
  slug: string;
  setUploading: (busy: boolean) => void;
  destinations: DestinationGroup[];
} | null>(null);

export const inputCls = 'min-h-11 w-full min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:ring-2 focus-visible:ring-brand aria-invalid:border-rose-500';
export const labelCls = 'mb-2 block text-xs font-bold leading-5 text-slate-700';

type FieldProps = { label: string; value: string; onChange: (value: string) => void };

export function TextField({ label, value, onChange, limitKey = 'bannerTitle', multiline }: FieldProps & {
  limitKey?: keyof ContentLimits; multiline?: boolean;
}) {
  const { limits } = useContext(TemplateFieldContext)!;
  const id = useId();
  const count = [...value].length;
  const max = limits[limitKey];
  const invalid = !isContentTextValid(value, max);
  const attrs = {
    id, value, className: inputCls, 'aria-invalid': invalid, 'aria-describedby': id + '-hint',
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.target.value),
  };
  return <div>
    <div className="flex items-baseline justify-between gap-2">
      <label htmlFor={id} className={labelCls}>{label}</label>
      <span className={invalid ? 'text-xs text-rose-700' : 'text-xs text-slate-500'}>{toPersianDigits(count)} از {toPersianDigits(max)}</span>
    </div>
    {multiline ? <textarea {...attrs} rows={3} /> : <input {...attrs} type="text" />}
    <span id={id + '-hint'} className="block text-xs leading-6 text-rose-700" aria-live="polite">
      {invalid && (count > max ? 'متن را کوتاه‌تر کن.' : 'پیوند، اطلاعات تماس و کد در متن مجاز نیست.')}
    </span>
  </div>;
}

export function DestinationField({ label, value, onChange }: FieldProps) {
  const { destinations } = useContext(TemplateFieldContext)!;
  const selected = value === 'page:products' ? '#products' : value === 'page:about' ? '#about' : value;
  const unavailable = !!selected && !destinations.some(group => group.options.some(option => option.value === selected));
  // Avoid mounting thousands of product options in every banner editor
  // before the control is used. Retain the selected option at all times.
  const [expanded, setExpanded] = useState(false);
  return <label className="block min-w-0">
    <span className={labelCls}>{label}</span>
    <select aria-label={label} value={selected} onChange={event => onChange(event.target.value)}
      onFocus={() => setExpanded(true)} onPointerDown={() => setExpanded(true)} className={inputCls}>
      <option value="">بدون پیوند</option>
      {unavailable && <option value={selected} disabled>مقصد در دسترس نیست</option>}
      {destinations.filter(group => group.options.length > 0).map(group => (
        <optgroup key={group.label} label={group.label}>
          {group.options.filter(option => expanded || group.options.length < 100 || option.value === selected)
            .map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </optgroup>
      ))}
    </select>
    {unavailable && <span className="mt-1 block text-xs leading-5 text-amber-800">اگر مقصد در دسترس نباشد، این بخش بدون پیوند نمایش داده می‌شود.</span>}
  </label>;
}

export function ImageField({ label, value, onChange, logo, defaultImage }: FieldProps & { logo?: boolean; defaultImage?: string }) {
  const { slug, setUploading } = useContext(TemplateFieldContext)!;
  const [uploading, setLocalUploading] = useState(false);
  const [error, setError] = useState('');
  const image = logo ? storeLogo({ logo: value }) : templateImage(value);
  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploading) return;
    setError('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !/\.(?:jpe?g|png|webp)$/i.test(file.name)
      || file.size === 0 || file.size > 5 * 1024 * 1024) {
      setError('یک تصویر JPG، PNG یا WebP تا ۵ مگابایت انتخاب کن.');
      return;
    }
    setUploading(true);
    setLocalUploading(true);
    try {
      const path = await uploadStoreImage(slug, file);
      if (!templateImage(path)) throw new Error();
      onChange(path);
    } catch {
      setError('بارگذاری تصویر انجام نشد. یک تصویر معتبر انتخاب کن و دوباره تلاش کن.');
    } finally {
      setUploading(false);
      setLocalUploading(false);
    }
  };
  return <div className="space-y-2" aria-busy={uploading}>
    <span className={labelCls}>{label}</span>
    {image && <MerchantImage key={image} src={image} alt={'پیش‌نمایش ' + label} className={logo ? 'size-20 rounded-lg border border-slate-200 bg-white object-contain' : 'max-h-40 w-full rounded-lg border border-slate-200 bg-white object-contain'} />}
    <div className="flex flex-wrap items-center gap-2">
      <label className="inline-flex min-h-12 relative cursor-pointer items-center gap-2 rounded-lg border border-brand-border bg-white px-3 text-xs font-bold text-brand-deep hover:bg-brand-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand">
        <input type="file" accept="image/jpeg,image/png,image/webp" className="absolute inset-0 size-full cursor-pointer opacity-0" aria-label={label} disabled={uploading} onChange={handleUpload} />
        {uploading ? <LoaderCircle className="size-4" /> : <ImagePlus className="size-4" />}
        {uploading ? 'در حال بارگذاری…' : image ? 'تغییر تصویر' : 'بارگذاری تصویر'}
      </label>
      {image && image === defaultImage && <span className="text-xs text-slate-600">تصویر پیش‌فرض قالب</span>}
      {image && image !== defaultImage && <button type="button" aria-label={'حذف ' + label}
        onClick={() => { setError(''); onChange(defaultImage ?? ''); }}
        disabled={uploading} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
        <Trash2 className="size-4" /> {defaultImage ? 'حذف و بازگشت به تصویر پیش‌فرض' : 'حذف تصویر'}
      </button>}
    </div>
    <p className="text-xs leading-5 text-slate-600">JPG، PNG یا WebP تا ۵ مگابایت. تصویر به‌صورت WebP ذخیره می‌شود.</p>
    {error && <p role="alert" className="text-xs leading-6 text-rose-700">{error}</p>}
  </div>;
}
