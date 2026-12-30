import { OfficeFacts, OfficeList } from './OfficeList';
import { useEffect, useRef, useState } from 'react';
import { Edit2, RefreshCw } from 'lucide-react';
import { normalizeDigits } from '../../utils/validators';
import { ApiError } from '../../services/apiClient';
import { getSellerPlans, updateSellerPlan, type SellerPlan } from '../../services/sellerMembership';
import { planCapacity } from '../seller/SellerSubscriptionTab';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand-border bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg disabled:opacity-50';
const fields = [
  ['price', 'قیمت دوره به تومان', 1, 1000000000],
  ['maxStores', 'تعداد فروشگاه', 1, 100],
  ['productLimit', 'مجموع کالاهای حساب', 1, 100000],
  ['nicheLimit', 'تعداد نیچ', 1, 10000],
  ['allowedCustomDomains', 'دامنهٔ اختصاصی', 0, 100],
] as const;
const displayPrice = (plan: SellerPlan) => plan.price ? plan.price.toLocaleString('fa-IR') + ' تومان ' + plan.durationLabel : 'رایگان';
const editable = (plan: SellerPlan) => fields.filter(([key]) => {
  if (plan.id === 'base') return key === 'productLimit' || key === 'nicheLimit';
  if (plan.id === 'platinum') return key !== 'productLimit' && key !== 'nicheLimit';
  return true;
});

function EditPlan({ original, close, saved }: { original: SellerPlan; close: () => void; saved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(editable(original).map(([key]) => [key, String(original[key])])));
  const [preview, setPreview] = useState<SellerPlan>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const changed = editable(original).filter(([key]) => Number(values[key]) !== original[key]);
  function review() {
    const next = { ...original };
    for (const [key,label,min,max] of editable(original)) {
      const n = Number(values[key]);
      if (!/^[0-9]+$/.test(values[key]) || !Number.isSafeInteger(n) || n < min || n > max) {
        setError(label + ' باید عددی بین ' + min.toLocaleString('fa-IR') + ' و ' + max.toLocaleString('fa-IR') + ' باشد.');
        return;
      }
      next[key] = n;
    }
    setError('');
    setPreview(next);
  }
  async function submit() {
    if (!preview || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await updateSellerPlan(preview);
      saved();
    } catch (e) {
      setError(e instanceof ApiError && e.status > 0 && e.status < 500 ? e.message : 'نتیجهٔ ذخیره مشخص نیست. فهرست را دوباره بارگذاری کنید.');
    } finally { saving.current = false; setBusy(false); }
  }
  return <SupplierDialog titleId="plan-editor" onDismiss={busy ? undefined : close}>
    <div className="space-y-3 p-4 text-sm">
      <SupplierDialogHeading id="plan-editor" title={'طرح ' + original.name} detail={original.durationLabel} busy={busy} onClose={close} />
      {preview ? <>
        <p>تغییرات زیر روی همهٔ حساب‌های این طرح و خریدهای بعدی اعمال می‌شود.</p>
        <dl className="divide-y divide-brand-border rounded-xl border border-brand-border px-3">
          {changed.map(([key,label]) => <div key={key} className="flex flex-wrap justify-between gap-2 py-3">
            <dt>{label}</dt><dd className="font-bold">{original[key].toLocaleString('fa-IR')} به {preview[key].toLocaleString('fa-IR')}</dd>
          </div>)}
        </dl>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className="min-h-11 rounded-xl bg-brand-deep px-4 font-bold text-white" onClick={() => void submit()}>{busy ? 'در حال ذخیره…' : 'تأیید و انتشار تغییرات'}</button>
          <button type="button" disabled={busy} className={button} onClick={() => {setError(''); setPreview(undefined);}}>بازگشت به ویرایش</button>
        </div>
      </> : <form className="grid gap-3" onSubmit={event => {event.preventDefault(); review();}}>
        {editable(original).map(([key,label]) => <label key={key} className="grid gap-1 font-bold">
          {label}
          <input value={values[key]} required maxLength={14} name={key} dir="ltr" inputMode="numeric"
            className="min-h-11 rounded-xl border bg-white px-3 font-normal"
            onChange={event => setValues({...values, [key]: normalizeDigits(event.target.value).replace(/[,٬]/g,'')})} />
        </label>)}
        {original.id === 'platinum' && <p>محصول و نیچ نامحدود است. پرداخت فقط سالانه انجام می‌شود.</p>}
        {original.id === 'base' && <p>این طرح همیشه رایگان و شامل یک فروشگاه بدون دامنهٔ اختصاصی است.</p>}
        <button className={button} type="submit" disabled={!changed.length}>مرور تغییرات</button>
      </form>}
      {error && <p role="alert" className="text-sm leading-6 text-red-800">{error}</p>}
    </div>
  </SupplierDialog>;
}

export function AdminMembershipPlans() {
  const [plans, setPlans] = useState<SellerPlan[]>();
  const [editing, setEditing] = useState<SellerPlan>();
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const request = new AbortController();
    setPlans(undefined);
    void getSellerPlans(request.signal, true).then(rows => {
      if (!request.signal.aborted) setPlans(rows);
    }).catch(() => { if (!request.signal.aborted) setPlans([]); });
    return () => request.abort();
  }, [revision]);
  return <section aria-labelledby="membership-title" className="panel-surface divide-y divide-brand-border text-sm leading-6">
    <OfficeList rows={plans ?? []} open={plan => { setMessage(''); setEditing(plan); }} action="ویرایش طرح"
      render={plan => <OfficeFacts title={plan.name} rows={[
        ['قیمت', displayPrice(plan)], ['ظرفیت حساب', planCapacity(plan)], ['وضعیت', plan.isActive ? 'فعال' : 'غیرفعال'],
      ]} />}>
    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div>
        <h3 id="membership-title" className="text-base font-bold">اشتراک دراپ‌شیپرها</h3>
        <p className="mt-1 text-slate-600">محدودیت‌ها برای مجموع فروشگاه‌های هر حساب است. اولین انتخاب طرح پولی یک ماه رایگان دارد.</p>
      </div>
      <button type="button" className={button} disabled={!plans} onClick={() => {setMessage(''); setRevision(n => n+1);}}><RefreshCw size={16}/>به‌روزرسانی</button>
    </div>
    {message && <p role="status" className="p-3 text-brand-deep">{message}</p>}
    {!plans ? <div role="status" aria-label="دریافت طرح‌ها" className="h-28 bg-brand-bg motion-safe:animate-pulse"/> :
      !plans.length ? <p role="alert" className="p-4">دریافت طرح‌های اشتراک انجام نشد. دوباره تلاش کنید.</p> :
      plans.map(plan => <article key={plan.id} data-office-row={plan.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h4 className="font-bold">{plan.name} · {displayPrice(plan)}{!plan.isActive && ' · غیرفعال'}</h4>
          <p className="mt-1 text-slate-600">{planCapacity(plan)}</p>
        </div>
        <button type="button" className={button} aria-label={'ویرایش طرح ' + plan.name} onClick={() => { setMessage(''); setEditing(plan); }}><Edit2 aria-hidden size={16}/>ویرایش</button>
      </article>)}
      </OfficeList>
    {editing && <EditPlan original={editing} close={() => setEditing(undefined)} saved={() => {
      setEditing(undefined); setRevision(n => n+1); setMessage('طرح ' + editing.name + ' به‌روز شد.');
    }} />}
  </section>;
}
