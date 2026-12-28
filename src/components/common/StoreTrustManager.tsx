import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, ExternalLink } from 'lucide-react';
import { normalizeDigits } from '../../utils/validators';
import { storeTrustRequest, trustSealLinks, trustStatusText, type StoreTrust } from '../../services/storeTrust';
import { ApiError } from '../../services/apiClient';
import { PanelAction, PanelLoading, PanelTitle } from './MerchantUI';

const button = 'inline-flex min-h-11 items-center gap-2 rounded-xl border border-brand-border bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg disabled:opacity-50';
const field = 'mt-1 min-h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 font-normal';
type Props = { role: 'seller' | 'admin'; storeId: string; domains?: string[] };
type Decision = 'approve' | 'reject' | 'verify' | 'unverify' | 'remove' | 'submit';

function readable(value: StoreTrust) {
  return typeof value?.platformVerified === 'boolean' && Object.hasOwn(trustStatusText, value.status)
    && Number.isSafeInteger(value.revision) && (value.status === 'none' || (value.domain && trustSealLinks(value)));
}

export function StoreTrustManager({ role, storeId, domains = [] }: Props) {
  const [trust, setTrust] = useState<StoreTrust>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [checked, setChecked] = useState(false);
  const [alter, setAlter] = useState<Decision>();
  const [busy, setBusy] = useState(false);
  const [domain, setDomain] = useState('');
  const [enamadId, setId] = useState('');
  const [code, setCode] = useState('');
  const inFlight = useRef(false);
  const chosenDomain = domains.includes(domain) ? domain : domains[0];
  const admin = role === 'admin';
  const verification = trust ? trustSealLinks(trust) : null;

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setSaved(false);
    setTrust(undefined);
    setChecked(false);
    setAlter(undefined);
    void storeTrustRequest(storeId, role, undefined, controller.signal).then(result => {
      if (!readable(result)) throw new Error();
      if (controller.signal.aborted) return;
      setTrust(result);
      setDomain(result.domain);
      setId(result.enamadId);
      setCode(result.code);
    }).catch(() => { if (!controller.signal.aborted) setError('وضعیت نشان‌های این فروشگاه دریافت نشد.'); });
    return () => controller.abort();
  }, [storeId, role, retry]);

  async function send(action: Decision) {
    if (inFlight.current || !trust || (action === 'approve' && !checked)) return;
    if (action === 'submit' && (!chosenDomain || !trustSealLinks({ enamadId, code }))) {
      setError('شناسهٔ عددی و کد اینماد را جداگانه وارد کنید. پیوند یا کد HTML پذیرفته نمی‌شود.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const body = action === 'submit' ? { domain: chosenDomain, enamadId, code } : {};
      const next = await storeTrustRequest(storeId, role, { action, revision: trust.revision, ...body });
      if (!readable(next) || next.revision !== trust.revision + 1) throw new Error();
      setTrust(next);
      setId(next.enamadId);
      setCode(next.code);
      setChecked(false);
      setAlter(undefined);
      setSaved(true);
    } catch (e) {
      setError(e instanceof ApiError && e.status > 0 && e.status < 500 ? e.message : 'نتیجهٔ ذخیره مشخص نیست. وضعیت را به‌روز کنید.');
    } finally { inFlight.current = false; setBusy(false); }
  }
  return <section className={admin ? 'min-w-0 space-y-3 rounded-xl border border-brand-border bg-white p-3 text-sm leading-6' : 'merchant-stack'} aria-label="نشان‌های اعتماد">
    {admin ? <>
    <h3 className="flex items-center gap-2 font-bold"><BadgeCheck size={18} aria-hidden /> نشان‌های اعتماد فروشگاه</h3>
    {!trust && !error && <div role="status" aria-label="بررسی نشان‌ها" className="h-10 rounded-lg bg-brand-bg motion-safe:animate-pulse" />}
    </> : <>
      <PanelTitle title="نشان‌های اعتماد فروشگاه"
          help="سلرشو بعد از بررسی فروشگاه نشان خود را فعال می‌کند. اینماد جداست و پس از تأیید مدیر فقط روی دامنهٔ تأییدشده نمایش داده می‌شود. در فرم اینماد فقط مقدار شناسه و کد را وارد کن، نه پیوند یا کد HTML." />
      {!trust && !error && <PanelLoading label="بررسی نشان‌ها" rows={2} />}
    </>}
    {trust && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>نشان تأیید سلرشو · <strong>{trust.platformVerified ? 'فعال' : 'غیرفعال'}</strong></p>
        {admin && <button className={button} type="button" disabled={busy} onClick={() => setAlter(trust.platformVerified ? 'unverify' : 'verify')}>
          {trust.platformVerified ? 'برداشتن نشان' : 'اعطای نشان سلرشو'}
        </button>}
      </div>

      <p className="border-t border-brand-border pt-3">اینماد · <strong>{trustStatusText[trust.status]}</strong></p>
      {trust.domain && <bdi className="block break-all font-bold" dir="ltr">{trust.domain}</bdi>}
      {admin ? verification && <>
        <a className="inline-flex min-h-11 items-center gap-2 font-bold text-brand-deep underline" href={verification.href} target="_blank" rel="noopener" referrerPolicy="origin">استعلام در سامانهٔ اینماد <ExternalLink size={16} aria-hidden /></a>
        {trust.status === 'pending' && <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5 shrink-0" checked={checked} onChange={event => setChecked(event.target.checked)} />
          اعتبار نماد و مطابقت دامنه با استعلام رسمی را بررسی کردم.
        </label>}
        <div className="flex flex-wrap gap-2">
          {trust.status === 'pending' && <button type="button" className={button} disabled={busy || !checked} onClick={() => void send('approve')}>تأیید اینماد</button>}
          {trust.status !== 'rejected' && <button type="button" className={button} disabled={busy} onClick={() => setAlter('reject')}>{trust.status === 'approved' ? 'لغو تأیید اینماد' : 'رد اینماد'}</button>}
        </div>
      </> : <>
        {!domains.length && <p className="merchant-meta">برای ثبت اینماد، ابتدا دامنهٔ اختصاصی فروشگاه را فعال کن.</p>}
        {domains.length > 0 && <form className="merchant-stack" onSubmit={event => {event.preventDefault(); void send('submit');}}>
          <label className="block font-bold">دامنه
            <select dir="ltr" className={field} value={chosenDomain} onChange={event => setDomain(event.target.value)}>{domains.map(d => <option key={d}>{d}</option>)}</select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 font-bold">شناسهٔ عددی (id)
              <input dir="ltr" name="enamadId" inputMode="numeric" autoComplete="off" className={field} maxLength={12} value={enamadId} onChange={e => setId(normalizeDigits(e.target.value.trim()))} required />
            </label>
            <label className="min-w-0 font-bold">کد اینماد (Code)
              <input dir="ltr" name="sealCode" autoComplete="off" spellCheck={false} className={field} maxLength={128} value={code} onChange={e => setCode(normalizeDigits(e.target.value.trim()))} required />
            </label>
          </div>
          {trust.status === 'approved' && <p>با ارسال اطلاعات جدید، نمایش نماد قبلی تا بررسی دوباره متوقف می‌شود.</p>}
          <PanelAction type="submit" pending={busy && !alter} secondary
            reason={trust.status !== 'rejected' && chosenDomain === trust.domain && enamadId === trust.enamadId && code === trust.code
              ? 'این اطلاعات قبلاً برای بررسی ارسال شده است.' : undefined}>ارسال اینماد برای بررسی</PanelAction>
        </form>}
        {trust.status !== 'none' && <button type="button" className={button} disabled={busy} onClick={() => setAlter('remove')}>حذف اینماد</button>}
      </>}
      {alter && <div className="space-y-2 rounded-xl bg-brand-bg p-3">
        <p>{alter === 'verify' ? 'صلاحیت فروشگاه برای دریافت نشان سلرشو بررسی شده است؟' : alter === 'unverify' ? 'نشان سلرشو از فروشگاه برداشته شود؟' : alter === 'remove' ? 'اینماد از فروشگاه حذف شود؟' : 'درخواست یا تأیید اینماد لغو شود؟'}</p>
        <div className="flex gap-2">
          <button className={button} type="button" disabled={busy} onClick={() => void send(alter)}>تأیید</button>
          <button className={button} type="button" disabled={busy} onClick={() => setAlter(undefined)}>انصراف</button>
        </div>
      </div>}
    </>}
    {error && <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-rose-700">{error}</p><button className={button} type="button" onClick={() => setRetry(n => n+1)}>به‌روزرسانی وضعیت</button></div>}
    {saved && <p role="status" className="font-bold text-brand-deep">تغییرات نشان‌ها ذخیره شد.</p>}
  </section>;
}
