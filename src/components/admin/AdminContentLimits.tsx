import { useState, type FormEvent } from 'react';
import { adminApi } from '../../services/adminApi';
import { CONTENT_LIMIT_KEYS, CONTENT_LIMIT_PREFIX, DEFAULT_CONTENT_LIMITS, MAX_CONTENT_LIMITS, type ContentLimits } from '../../services/contentPolicy';
import { siteContentApi } from '../../services/siteContentApi';
import { toPersianDigits } from '../../utils/formatters';

const labels: Record<keyof ContentLimits, string> = {
  bannerTitle: 'عنوان بنر و بخش‌ها', bannerSubtitle: 'زیرعنوان بنر', button: 'متن دکمه', tagline: 'شعار فروشگاه',
  announcement: 'نوار اطلاع‌رسانی', shortDescription: 'توضیح کوتاه و پرسش', longDescription: 'توضیح بلند و پاسخ',
};

export function AdminContentLimits({ initial, onSave }: { initial: ContentLimits; onSave: (limits: ContentLimits) => void }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const changes = CONTENT_LIMIT_KEYS.filter(key => draft[key] !== saved[key]);
  const invalid = (key: keyof ContentLimits) => !Number.isInteger(draft[key]) || draft[key] < 1 || draft[key] > MAX_CONTENT_LIMITS[key];
  const change = (newDraft: ContentLimits) => {
    setDraft(newDraft);
    setError('');
    setSuccess(false);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !changes.length || CONTENT_LIMIT_KEYS.some(invalid)) return;
    setBusy(true);
    setError('');
    try {
      const result = await adminApi.updateAdminSiteContent(Object.fromEntries(changes.map(key => [CONTENT_LIMIT_PREFIX + key, String(draft[key])])));
      if (!result?.success) throw new Error('ذخیرهٔ محدودیت‌ها تأیید نشد.');
      siteContentApi.clearCache();
      setSaved(draft);
      onSave(draft);
      setSuccess(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'ذخیرهٔ محدودیت‌ها انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  return <section aria-labelledby="cms-limits-title" className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <h2 id="cms-limits-title" className="text-sm font-bold text-slate-900">محدودیت متن ویترین‌ها</h2>
    <p className="text-xs leading-6 text-slate-600">حداکثر تعداد نویسه برای همهٔ فروشگاه‌ها را مشخص کنید. تغییر محدودیت، متن‌های قبلی را حذف نمی‌کند و هنگام ذخیرهٔ بعدی بررسی می‌شود.</p>
    <form aria-label="محدودیت متن ویترین‌ها" onSubmit={submit}>
      <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-4">
        {CONTENT_LIMIT_KEYS.map(key => <label key={key} className="min-w-0 text-xs font-medium leading-6 text-slate-800">
          {labels[key]}
          <input type="number" dir="ltr" name={CONTENT_LIMIT_PREFIX + key} value={Number.isNaN(draft[key]) ? '' : draft[key]}
            min={1} max={MAX_CONTENT_LIMITS[key]} step={1} required aria-invalid={invalid(key)}
            onChange={event => change({ ...draft, [key]: event.target.valueAsNumber })}
            className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand aria-invalid:border-rose-600" />
          <span className={invalid(key) ? 'text-rose-800' : 'text-slate-500'}>۱ تا {toPersianDigits(MAX_CONTENT_LIMITS[key])} نویسه</span>
        </label>)}
      </fieldset>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy || !changes.length || CONTENT_LIMIT_KEYS.some(invalid)}
          className="min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? 'در حال ذخیره…' : 'ذخیرهٔ محدودیت‌ها'}</button>
        <button type="button" disabled={busy} onClick={() => change(DEFAULT_CONTENT_LIMITS)}
          className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-bold text-slate-700">بازگردانی مقادیر پیش‌فرض</button>
      </div>
      {success && <p role="status" className="mt-2 text-sm text-emerald-800">محدودیت‌ها ذخیره شد.</p>}
      {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
    </form>
  </section>;
}
