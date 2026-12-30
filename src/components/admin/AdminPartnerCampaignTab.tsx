import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpLeft } from 'lucide-react';
import { ApiError } from '../../services/apiClient';
import { campaignEndDate, launchSettings, type LaunchSettings } from '../../services/partnerCampaign';
import { normalizeDigits } from '../../utils/validators';
import { formatPrice, toPersianDigits } from '../../utils/formatters';

import { AdminCampaignContent } from './AdminCampaignContent';

const CampaignLeads = lazy(() => import('./AdminCampaignInsights').then(m=>({default:m.CampaignLeads})));
const CampaignFunnel = lazy(() => import('./AdminCampaignInsights').then(m=>({default:m.CampaignFunnel})));
const sections = { timing:'زمان و سهمیه', content:'متن و مزایا', leads:'پیگیری درخواست‌ها', funnel:'قیف تبدیل' };

export function AdminPartnerCampaignTab() {
  const [active,navigate] = useState<keyof typeof sections>('timing');
  const [editing,setEditing] = useState(false);
  const [contentSync,setContentSync] = useState(0);
  const [rejected,setRejected] = useState(false);
  const [settings, setSettings] = useState<LaunchSettings>();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<'duration'|'content'|'draft'|false>(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const durationDays = Number(value);
  const valid = /^\d{1,3}$/.test(value) && durationDays >= 1 && durationDays <= 365;
  const changed = Boolean(settings && settings.durationDays !== durationDays);

  const endsNow = settings && settings.daysRemaining > 0 && valid &&
    durationDays <= settings.durationDays - settings.daysRemaining;
  const canSave = valid && changed && !busy && !editing && !error && (!endsNow || confirmEnd);

  async function sync(edit?: Parameters<typeof launchSettings>[1]) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setRejected(false);
    setSaved(false);
    setConfirmEnd(false);
    setError('');
    try {
      const updated = await launchSettings(controller.signal, edit);
      if (controller.signal.aborted) return;
      setSettings(updated);
      setContentSync(current => current + 1);
      setEditing(false);
      setValue(String(updated.durationDays));
      setSaved(edit?.content ? 'content' : edit?.draft ? 'draft' : edit ? 'duration' : false);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if ((edit?.content || edit?.draft) && cause instanceof ApiError && cause.status === 400) {
        setRejected(true);
        return;
      }
      setError(cause instanceof ApiError && cause.status === 409
        ? (edit?.content || edit?.draft ? 'محتوای کمپین را شخص دیگری تغییر داده است. برای ادامه، آخرین نسخه را دریافت کنید.' :
          'مدت کمپین را شخص دیگری تغییر داده است. آخرین تنظیمات را دریافت کنید.')
        : edit ? 'ذخیرهٔ تغییر تأیید نشد. پیش از تلاش دوباره آخرین تنظیمات را بگیرید.' : 'دریافت اطلاعات کمپین ممکن نشد.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    void sync();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (canSave && settings) {
      void sync({ durationDays, revision: settings.revision });
    }
  }

  const retry = error && <div role="alert" className="space-y-2 text-sm text-rose-800">{error}
    {editing && <p>پس از دریافت موفق نسخهٔ تازه، ویرایش ذخیره‌نشده و تأیید انتشار پاک می‌شوند.</p>}
    <button type="button" onClick={() => void sync()} className="block min-h-11 font-bold underline underline-offset-4">
      {editing ? 'کنار گذاشتن تغییرات و دریافت آخرین نسخه' : 'دریافت آخرین تنظیمات'}
    </button>
  </div>;

  return <section className="mx-auto max-w-3xl space-y-4 pb-6" aria-labelledby="launch-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-bold" id="launch-title">جذب فروشنده و تأمین‌کننده</h2>
      <a href="/join" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-brand-deep underline underline-offset-4">
        مشاهدهٔ صفحهٔ کمپین <ArrowUpLeft size={16} aria-hidden="true" />
      </a>
    </div>
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-brand-soft p-1 sm:grid-cols-4" role="group" aria-label="بخش‌های کمپین">
      {(Object.keys(sections) as Array<keyof typeof sections>).map(key=>
        <button type="button" key={key} aria-pressed={key===active} disabled={busy}
          onClick={()=>navigate(key)} className="min-h-11 rounded-lg px-1 text-sm font-bold text-brand-deep aria-pressed:bg-white">
          {sections[key]}</button>)}
    </div>
    {(active==='leads' || active==='funnel') &&
      <Suspense fallback={<p role="status">در حال آماده‌سازی…</p>}>
        {active==='leads'? <CampaignLeads/> : <CampaignFunnel/>}
      </Suspense>}
    <div hidden={active!=='timing' && active!=='content'} className="space-y-4">
    {!settings && !error && <div role="status" aria-label="دریافت تنظیمات کمپین" className="h-52 rounded-xl bg-brand-soft motion-safe:animate-pulse" />}
    {settings && <>
      <div hidden={active!=='timing'} className="office-campaign space-y-4">
      {editing && <p role="status" className="text-sm text-amber-900">برای تغییر زمان، ابتدا ویرایش «متن و مزایا» را ذخیره یا لغو کنید.</p>}
      <form className="space-y-4 rounded-xl border border-brand-border bg-white p-4 sm:p-6" onSubmit={submit} aria-busy={busy}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-border pb-4">
          <h3 className="font-bold">{settings.sellerState==='upcoming'?'کمپین هنوز شروع نشده است':settings.daysRemaining ? toPersianDigits(settings.daysRemaining) + ' روز تا پایان کمپین' : 'کمپین پایان یافته است'}</h3>
          <p className="text-sm text-slate-600">شروع در {new Date(settings.startedAt).toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <label htmlFor="launch-duration" className="grid gap-2 text-sm font-bold">
            مدت کل کمپین (روز)
            <input id="launch-duration" inputMode="numeric" autoComplete="off" dir="ltr"
              value={toPersianDigits(value)} onChange={event => {
                setValue(normalizeDigits(event.target.value.trim()));
                setSaved(false);
                setConfirmEnd(false);
              }}
              aria-invalid={!valid} aria-describedby="launch-preview launch-help" disabled={busy || editing}
              className="min-h-11 w-full min-w-0 rounded-lg border border-brand-border px-3 text-end text-base tabular-nums" />
          </label>
          <button type="submit" disabled={!canSave}
            className="min-h-11 rounded-lg bg-brand-deep px-5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? 'لطفاً صبر کنید…' : 'ذخیرهٔ مدت کمپین'}
          </button>
        </div>
        <p id="launch-preview" aria-live="polite" className="text-sm font-bold leading-7 text-brand-deep">
          {valid ? <>{changed ? 'مهلت پیشنهادی' : 'مهلت فعلی'} تا پایان {campaignEndDate(settings, durationDays - settings.durationDays)} به وقت تهران</>
            : <span className="text-rose-800">یک عدد صحیح بین ۱ تا ۳۶۵ وارد کنید.</span>}
        </p>
        <p id="launch-help" className="text-sm leading-7 text-slate-600">روز شروع جزو مدت کمپین است. با تغییر مدت، تاریخ شروع ثابت می‌ماند و ثبت‌نام‌ها از نو شمرده نمی‌شوند.</p>
        {endsNow && <label className="flex min-h-11 items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm font-bold leading-6 text-amber-950">
          <input type="checkbox" className="size-4 shrink-0 accent-brand-deep" checked={confirmEnd}
            onChange={event => setConfirmEnd(event.target.checked)} />
          تاریخ انتخابی گذشته است. تأیید می‌کنم که کمپین همین حالا پایان یابد.
        </label>}
        {saved==='duration' && <p role="status" className="text-sm font-bold text-emerald-800">مدت کمپین ذخیره شد.</p>}
      </form>
      <section className="rounded-xl border border-brand-border bg-white p-4 sm:p-6" aria-label="ظرفیت کمپین">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">سهمیهٔ وزنی مدیریت</h3>
          {!changed && !editing && !error && <button type="button" disabled={busy} onClick={() => void sync()}
            className="min-h-11 text-sm font-bold text-brand-deep underline underline-offset-4">تازه‌سازی</button>}
        </div>
        <dl className="mt-2 divide-y divide-brand-border">
          {([['فروشنده',settings.sellerRemaining,settings.sellerUnits],['تأمین‌کننده',settings.supplierRemaining,settings.supplierUnits]] as const).map(([role, left, cost]) =>
            <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm" key={role}>
              <dt>{role}<span className="mt-1 block text-xs text-slate-600">کاهش به ازای هر ثبت‌نام {toPersianDigits(cost)} واحد</span></dt>
              <dd className="font-bold tabular-nums">{formatPrice(left)} واحد</dd>
            </div>)}
        </dl>
        <p className="text-xs leading-6 text-slate-600">سامانه برای نمایش مزایای این دوره از سهمیهٔ وزنی استفاده می‌کند. ثبت‌نام عادی سایت با پایان دوره یا تکمیل سهمیه ادامه دارد.</p>
      </section>
      </div>
      <div hidden={active!=='content'} className="space-y-3">
        {changed && <p role="status" className="text-sm text-amber-900">برای ویرایش محتوا، ابتدا تغییر مدت را ذخیره کنید یا به مقدار قبلی برگردانید.</p>}
        <AdminCampaignContent key={contentSync} published={settings.content} savedDraft={settings.draft} busy={busy}
          blocked={changed || !!error} saved={saved==='content' || saved==='draft' ? saved : false}
          onChange={dirty=>{setEditing(dirty); setSaved(false); setRejected(false);}}
          onSave={draft=>void sync({revision:settings.revision, durationDays:settings.durationDays, draft})}
          onPublish={content=>void sync({revision:settings.revision, durationDays:settings.durationDays, content})}/>
        {rejected && <p role="alert" className="text-sm text-rose-800">متن یا شمارهٔ واردشده معتبر نیست. اطلاعات تماس را فقط در کادر تلفن بنویسید و پیوندها را بردارید.</p>}
      </div>
    </>}
    {retry}
    </div>
  </section>;
}
