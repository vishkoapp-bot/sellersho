import React, { useEffect, useRef, useState } from 'react';
import { BadgePercent } from 'lucide-react';
import { adminApi, type ProfitRates } from '../../services/adminApi';
import { ApiError } from '../../services/apiClient';
import { markedUpPrice } from '../../utils/money';
import { normalizeDigits } from '../../utils/validators';

const fields = [
  { key: 'platformPct', label: 'سهم پایه پلتفرم', max: 1000, hint: 'روی قیمت تأمین در همهٔ فروشگاه‌ها، مگر برای کالا یا دسته با نرخ اختصاصی.' },
  { key: 'centralProfitPct', label: 'سود بیشتر فروشگاه مرکزی', max: 100, hint: 'فقط در فروشگاه مرکزی، روی مبلغی که سهم پایه به آن اضافه شده است.' },
] as const;

const fa = (value: number) => value.toLocaleString('fa-IR');
const sampleCost = 100000;

function percent(input: string, max: number) {
  const text = normalizeDigits(input.trim()).replace('٫', '.');
  return /^\d+(?:\.\d{1,2})?$/.test(text) && Number(text) <= max ? Number(text) : null;
}

export function AdminProfitRates() {
  const [saved, setSaved] = useState<ProfitRates | null>(null);
  const [draft, setDraft] = useState({ platformPct: '', centralProfitPct: '' });
  const [readAttempt, setReadAttempt] = useState(0);
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(false);
  const saving = useRef(false);

  function showRates(rates: ProfitRates) {
    setSaved(rates);
    setDraft({ platformPct: String(rates.platformPct), centralProfitPct: String(rates.centralProfitPct) });
  }

  useEffect(() => {
    const controller = new AbortController();
    adminApi.getProfitRates(controller.signal).then(rates => {
      if (!controller.signal.aborted) showRates(rates);
    }).catch(() => {
      if (!controller.signal.aborted) setError('دریافت درصدهای فعلی ممکن نشد.');
    });
    return () => controller.abort();
  }, [readAttempt]);

  const platformPct = percent(draft.platformPct, fields[0].max);
  const centralProfitPct = percent(draft.centralProfitPct, fields[1].max);
  const rates = platformPct === null || centralProfitPct === null ? null : { platformPct, centralProfitPct };
  const changed = saved && rates && fields.some(({ key }) => saved[key] !== rates[key]);
  const base = rates && markedUpPrice(sampleCost, rates.platformPct);
  const final = rates && base !== null ? markedUpPrice(base, rates.centralProfitPct) : null;

  async function apply() {
    if (!saved || !rates || !changed || !review || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const result = await adminApi.changeProfitRates(saved, rates);
      if (fields.some(({ key }) => result[key] !== rates[key])) throw new Error();
      showRates(result);
      setApplied(true);
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 409
        ? 'درصدها در این فاصله تغییر کرده‌اند. برای بررسی مجدد، مقادیر فعلی را دریافت کنید.'
        : 'ذخیرهٔ درصدها تأیید نشد. پیش از تلاش دوباره، مقادیر فعلی را دریافت کنید.');
    } finally {
      saving.current = false;
      setBusy(false);
      setReview(false);
    }
  }

  return (
    <section aria-labelledby="profit-rates-title" className="space-y-4 rounded-xl border border-brand-border bg-white p-3 sm:p-5">
      <h3 id="profit-rates-title" className="flex items-center gap-2 text-sm font-bold text-brand-deep">
        <BadgePercent size={20} aria-hidden="true" />درصدهای سود پلتفرم
      </h3>
      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm leading-6 text-rose-800">
        {error}
        <button type="button" className="min-h-11 rounded-lg border px-3 font-bold" onClick={() => {
          setSaved(null);
          setError('');
          setReadAttempt(n => n + 1);
        }}>دریافت مقادیر فعلی</button>
      </div>}
      {!saved && !error && <p role="status" className="text-sm">در حال دریافت درصدهای فعلی…</p>}
      {saved && <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        if (changed && !error && !busy) setReview(true);
      }}>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map(({ key, label, max, hint }) => {
            const invalid = percent(draft[key], max) === null;
            return <div key={key} className="min-w-0 space-y-1.5">
              <label htmlFor={key} className="block text-sm font-bold text-slate-800">{label}</label>
              <div className="relative">
                <input id={key} dir="ltr" type="text" inputMode="decimal" autoComplete="off" maxLength={12}
                  className="min-h-11 w-full rounded-lg border border-slate-300 px-4 pr-10 text-right text-base font-bold focus-visible:outline-brand disabled:bg-slate-50 aria-invalid:border-rose-500"
                  aria-describedby={key + '-hint'} aria-invalid={invalid} value={draft[key]} disabled={busy || review || !!error}
                  onChange={event => { setApplied(false); setDraft({ ...draft, [key]: event.target.value }); }} />
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-slate-500">٪</span>
              </div>
              <p id={key + '-hint'} className={invalid ? 'text-xs leading-6 text-rose-700' : 'text-xs leading-6 text-slate-600'}>
                {invalid ? `عددی بین ۰ و ${fa(max)} با حداکثر دو رقم اعشار وارد کنید.` : hint}
              </p>
            </div>;
          })}
        </div>
        {base !== null && final !== null && <div className="rounded-xl bg-brand-soft p-3 text-brand-deep" aria-live="polite">
          <p className="text-xs leading-6">نمونه برای کالای {fa(sampleCost)} تومانی بدون تخفیف</p>
          <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-3">
            {([['قیمت پایه', base], ['قیمت فروش مرکزی', final], ['سود پلتفرم در فروش مرکزی', final - sampleCost]] as const).map(([label, amount]) =>
              <div key={label} className="flex flex-wrap items-center justify-between gap-1 sm:block">
                <dt className="text-xs leading-6">{label}</dt><dd className="font-bold">{fa(amount)} تومان</dd>
              </div>)}
          </dl>
        </div>}
        {applied && <p role="status" className="text-sm font-bold text-emerald-800">درصدها ذخیره و اعمال شدند.</p>}
        {review && rates && <div className="space-y-1 text-sm leading-6" role="status">
          {fields.map(({ key, label }) => saved[key] !== rates[key] &&
            <p key={key}>{label} از {fa(saved[key])}٪ به <strong>{fa(rates[key])}٪</strong> تغییر می‌کند.</p>)}
          <p>قیمت‌ها با تأیید شما به‌روز می‌شوند. مبلغ سفارش‌های ثبت‌شده تغییر نمی‌کند.</p>
        </div>}
        <div className="flex flex-wrap gap-2">
          {review ? <>
            <button type="button" disabled={busy} onClick={apply} className="min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white disabled:opacity-60">
              {busy ? 'در حال ذخیره…' : 'تأیید و اعمال درصدها'}
            </button>
            <button type="button" disabled={busy} onClick={() => setReview(false)} className="min-h-11 px-3 text-sm font-bold">بازگشت به ویرایش</button>
          </> : <>
            <button type="submit" disabled={!changed || !!error} className="min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white disabled:opacity-50">بررسی تغییرات</button>
            {(!rates || changed) && !error && <button type="button" onClick={() => showRates(saved)} className="min-h-11 px-3 text-sm font-bold">لغو تغییرات</button>}
          </>}
        </div>
      </form>}
    </section>
  );
}
