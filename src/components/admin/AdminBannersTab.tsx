import { OfficeFacts, OfficeList } from './OfficeList';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Image, Pencil, Plus, RefreshCw } from 'lucide-react';
import { adminApi, type AdminBannerDto } from '../../services/adminApi';
import { apiRequest } from '../../services/apiClient';
import { centralCampaignImage, isCentralDestination } from '../../services/bannersApi';
import { useContentLimits, isContentTextValid, isUploadPath, uploadBannerImage } from '../../services/contentPolicy';
import { ContentCounter } from '../common/ContentCounter';
import { BannerDestinationPicker } from './BannerDestinationPicker';
import { toPersianDigits } from '../../utils/formatters';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';

const placements = {
  hero: 'بنر اصلی صفحهٔ نخست',
  secondary: 'اسلایدر دوم',
  promo: 'پیشنهادهای تصویری',
  tile: 'کاشی‌های تصویری',
} as const;
type Placement = keyof typeof placements;
const placementLabel = (position: string) => placements[position as Placement] ?? position;
const button = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg disabled:opacity-50';
const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-base text-slate-900 sm:text-sm';

function bannerStatus(banner: AdminBannerDto, now = Date.now()) {
  if (!banner.isActive) return 'غیرفعال';
  if (banner.startsAt && Date.parse(banner.startsAt) > now) return 'زمان‌بندی‌شده';
  if (banner.endsAt && Date.parse(banner.endsAt) <= now) return 'پایان‌یافته';
  return 'فعال';
}

function BannerImage({ url, className }: { url: string; className: string }) {
  const [failedURL, setFailedURL] = useState('');
  const src = /^(?:\/(?![\/\\])|https?:\/\/)/i.test(url.trim()) ? centralCampaignImage(url) : '';
  return src && failedURL !== src
    ? <img src={src} alt="" loading="lazy" className={className} onError={() => setFailedURL(src)} />
    : <span className={`${className} grid place-items-center bg-brand-bg text-slate-500`}><Image size={21} aria-hidden="true" /><span className="sr-only">تصویر قابل نمایش نیست</span></span>;
}

export function AdminBannersListView({ banners, onEdit }: { banners: AdminBannerDto[]; onEdit?: (banner: AdminBannerDto) => void }) {
  if (!banners.length) return <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">بنری ثبت نشده است.</p>;
  return <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
    {banners.map(banner => {
      const status = bannerStatus(banner);
      return <li key={banner.id} data-office-row={banner.id} className="flex flex-wrap items-center gap-2.5 px-3 py-2.5 sm:px-4">
      <BannerImage key={banner.imageUrl} url={banner.imageUrl} className="h-12 w-20 shrink-0 rounded-md object-cover sm:h-14 sm:w-24" />
      <div className="min-w-0 flex-1">
        <h4 className="text-sm font-extrabold leading-5 text-slate-900 [overflow-wrap:anywhere]">{banner.title}</h4>
        <p className="text-xs leading-5 text-slate-600">{placementLabel(banner.position)} · ترتیب {toPersianDigits(banner.sortOrder)}</p>
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-2">
        <span className={'rounded-md px-1.5 py-0.5 text-xs font-bold ' + (status === 'فعال' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700')}>{status}</span>
        {onEdit && <button type="button" className={button} onClick={() => onEdit(banner)} aria-label={`ویرایش ${banner.title}`}><Pencil size={14} aria-hidden="true" /> ویرایش</button>}
      </div>
      </li>;
    })}
  </ul>;
}

const toLocalTime = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '';
};
const saveTime = (input: string, original?: string | null) =>
  input === toLocalTime(original) ? original ?? null : input ? new Date(input).toISOString() : null;

function BannerEditor({ banner, onClose, onSaved }: { banner: AdminBannerDto; onClose: () => void; onSaved: (banner: AdminBannerDto) => void }) {
  const titleId = useId();
  const limits = useContentLimits();
  const [draft, setDraft] = useState({ ...banner, linkUrl: isCentralDestination(banner.linkUrl ?? '') ? banner.linkUrl ?? '' : '' });
  const [start, setStart] = useState(toLocalTime(banner.startsAt));
  const [end, setEnd] = useState(toLocalTime(banner.endsAt));
  const [busy, setBusy] = useState<'upload' | 'save'>();
  const [error, setError] = useState('');
  const title = banner.id ? 'ویرایش بنر' : 'بنر جدید';
  const patch = (values: Partial<AdminBannerDto>) => setDraft(current => ({ ...current, ...values }));

  async function upload(file?: File) {
    if (!file || busy) return;
    setError('');
    setBusy('upload');
    try {
      patch({ imageUrl: await uploadBannerImage(file) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'بارگذاری تصویر انجام نشد.');
    } finally {
      setBusy(undefined);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!draft.title.trim() || !isContentTextValid(draft.title, limits.bannerTitle) || !isContentTextValid(draft.subtitle ?? '', limits.bannerSubtitle)) {
      setError('عنوان و زیرعنوان را در محدودهٔ مجاز و بدون کد، پیوند و اطلاعات تماس وارد کنید.');
      return;
    }
    if (!draft.imageUrl || (banner.imageUrl !== draft.imageUrl && !isUploadPath(draft.imageUrl, 'banners'))) {
      setError('ابتدا تصویر بنر را بارگذاری کنید.');
      return;
    }
    if (!isCentralDestination(draft.linkUrl)) {
      setError('مقصد بنر را از فهرست انتخاب کنید.');
      return;
    }
    if (start && end && new Date(start).getTime() >= new Date(end).getTime()) {
      setError('زمان پایان باید بعد از زمان شروع باشد.');
      return;
    }
    setError('');
    setBusy('save');
    try {
      const { id, ...values } = draft;
      const payload = { ...values, title: values.title.trim(), subtitle: values.subtitle ?? '', imageUrl: values.imageUrl.trim(), linkUrl: values.linkUrl?.trim() ?? '',
        startsAt: saveTime(start, banner.startsAt), endsAt: saveTime(end, banner.endsAt) };
      const previous = { ...banner, subtitle: banner.subtitle ?? '', linkUrl: banner.linkUrl ?? '', startsAt: banner.startsAt ?? null, endsAt: banner.endsAt ?? null };
      const changes = id ? Object.fromEntries(Object.entries(payload).filter(([key, value]) => value !== previous[key as keyof typeof previous])) : payload;
      if (id && Object.keys(changes).length === 0) {
        onClose();
        return;
      }
      const result = await apiRequest<{ success: boolean; id: string }>(id ? `/admin/banners/${encodeURIComponent(id)}` : '/admin/banners', {
        method: id ? 'PATCH' : 'POST', auth: true, body: JSON.stringify(changes),
      });
      if (!result?.success || !result.id) throw new Error('تأیید ذخیرهٔ بنر دریافت نشد.');
      onSaved({ ...payload, id: result.id });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ذخیرهٔ بنر انجام نشد.');
    } finally {
      setBusy(undefined);
    }
  }

  return <SupplierDialog titleId={titleId} onDismiss={busy ? undefined : onClose} wide>
    <SupplierDialogHeading id={titleId} title={title} detail={banner.title} onClose={onClose} busy={!!busy} />
    <form onSubmit={save} className="space-y-3">
      <fieldset disabled={!!busy} className="grid min-w-0 gap-2.5 sm:grid-cols-2">
        <div className="space-y-2 rounded-xl border border-slate-200 bg-brand-bg p-2.5 sm:col-span-2">
          <BannerImage key={draft.imageUrl} url={draft.imageUrl} className="h-32 w-full rounded-md object-contain sm:h-44" />
          <label className="block text-xs font-bold">تصویر بنر <input type="file" accept="image/jpeg,image/png,image/webp" className={field}
            onChange={event => { void upload(event.target.files?.[0]); event.target.value = ''; }} /></label>
          <p className="text-xs leading-6 text-slate-600">تصویر JPG، PNG یا WebP تا ۵ مگابایت انتخاب کنید. تصویر بارگذاری‌شده با فرمت WebP ذخیره می‌شود.</p>
        </div>
        <label className="text-xs font-bold">عنوان <input name="bannerTitle" required value={draft.title} onChange={event => patch({ title: event.target.value })} className={field} />
          <ContentCounter value={draft.title} limit={limits.bannerTitle} />
        </label>
        <label className="text-xs font-bold">زیرعنوان <input name="bannerSubtitle" value={draft.subtitle ?? ''} onChange={event => patch({ subtitle: event.target.value })} className={field} />
          <ContentCounter value={draft.subtitle ?? ''} limit={limits.bannerSubtitle} />
        </label>
        <BannerDestinationPicker value={draft.linkUrl} onChange={linkUrl => patch({ linkUrl })} />
        <label className="text-xs font-bold">جایگاه نمایش <select name="bannerPosition" value={draft.position} onChange={event => patch({ position: event.target.value })} className={field}>
          {Object.entries(placements).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="text-xs font-bold">ترتیب در این جایگاه <input dir="ltr" type="number" required step={1} value={Number.isNaN(draft.sortOrder) ? '' : draft.sortOrder} onChange={event => patch({ sortOrder: event.target.valueAsNumber })} className={field} /></label>
        <label className="flex min-h-11 items-center gap-2 text-sm font-bold sm:col-span-2"><input type="checkbox" checked={draft.isActive} onChange={event => patch({ isActive: event.target.checked })} /> نمایش در سایت</label>
        <details className="rounded-lg border border-slate-200 px-2.5 sm:col-span-2">
          <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-bold">زمان‌بندی نمایش{(start || end) && ' · تنظیم شده'}</summary>
          <div className="grid gap-2 pb-2.5 sm:grid-cols-2">
            <p className="text-xs text-slate-600 sm:col-span-2">ساعت دستگاه شما مبناست. زمان شروع یا پایان را می‌توانید خالی بگذارید.</p>
            <label className="text-xs font-bold">شروع نمایش <input type="datetime-local" dir="ltr" value={start} onChange={event => setStart(event.target.value)} className={field} /></label>
            <label className="text-xs font-bold">پایان نمایش <input type="datetime-local" dir="ltr" value={end} onChange={event => setEnd(event.target.value)} className={field} /></label>
          </div>
        </details>
      </fieldset>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
      {busy === 'upload' && <p role="status" className="text-sm text-slate-700">در حال بارگذاری تصویر…</p>}
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-2.5">
        <button type="button" onClick={onClose} disabled={!!busy} className={button}>انصراف</button>
        <button type="submit" disabled={!!busy} className="min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white disabled:opacity-50">{busy === 'save' ? 'در حال ذخیره…' : 'ذخیره بنر'}</button>
      </div>
    </form>
  </SupplierDialog>;
}

export function AdminBannersTab() {
  const [banners, setBanners] = useState<AdminBannerDto[]>([]);
  const [placement, setPlacement] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<AdminBannerDto>();
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    void adminApi.getAdminBanners().then(items => { if (active) setBanners(items); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'دریافت بنرها انجام نشد.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);
  const visible = banners.filter(banner => !placement || banner.position === placement)
    .sort((a, b) => a.position.localeCompare(b.position) || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  const reload = () => { setError(''); setLoading(true); setRevision(value => value + 1); };
  return <section className="space-y-2.5 pb-6" aria-label="مدیریت بنرها">
    <OfficeList rows={visible} open={setEditing} action="ویرایش بنر"
      render={banner => <>
        <BannerImage key={banner.imageUrl} url={banner.imageUrl} className="mt-4 w-full rounded-xl object-contain" />
        <OfficeFacts title={banner.title} rows={[
          ['جایگاه', placementLabel(banner.position)], ['ترتیب', toPersianDigits(banner.sortOrder)],
          ['وضعیت', bannerStatus(banner)],
        ]} />
      </>}>
    <header className="flex flex-wrap items-end justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:px-4">
      <label className="w-full text-xs font-bold sm:w-auto">جایگاه نمایش <select value={placement} onChange={event => setPlacement(event.target.value)} className={field}>
        <option value="">همهٔ جایگاه‌ها</option>
        {Object.entries(placements).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={reload} disabled={loading} className={button}><RefreshCw size={15} aria-hidden="true" /> به‌روزرسانی</button>
        <button type="button" onClick={() => setEditing({ id: '', title: '', position: placement || 'hero', imageUrl: '', isActive: false, sortOrder: 0 })}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-brand-deep px-3 text-sm font-bold text-white"><Plus size={16} aria-hidden="true" /> بنر جدید</button>
      </div>
    </header>
    {loading && <p role="status" className="p-2 text-sm text-slate-700">در حال دریافت بنرها…</p>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{notice}</p>}
    {(!loading && !error || visible.length > 0) && <AdminBannersListView banners={visible} onEdit={setEditing} />}
      </OfficeList>
    {editing && <BannerEditor banner={editing} onClose={() => setEditing(undefined)} onSaved={saved => {
      setBanners(items => [...items.filter(banner => banner.id !== saved.id), saved]);
      setPlacement(saved.position);
      setEditing(undefined);
      setNotice('بنر ذخیره شد.');
      reload();
    }} />}
  </section>;
}
