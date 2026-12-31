import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { adminSectionHref, approvalFilters, type AdminSection } from './AdminNavigation';
import { canReviewInCenter, decideRequest, initialFilters, readCenter, type RequestPage, type RequestSummary } from '../../services/requestCenter';

const kinds: Record<string, string> = {
  ...approvalFilters, challenge: 'چالش انحصار', early: 'برداشت زودهنگام', withdrawal: 'برداشت مشتری',
  settlement: 'تسویه', shipping: 'روش ارسال', trust: 'اینماد', price: 'افزایش قیمت', ticket: 'تیکت پشتیبانی',
  dispute: 'اعتراض سفارش', return: 'مرجوعی', back: 'بازپس‌گیری مرجوعی', recall: 'برگشت از انبار',
  inbound: 'ورود محموله', qc: 'مغایرت انبار', review: 'نظر مشتری', report: 'گزارش نظر', partner: 'همکاری',
  store: 'پذیرش فروشگاه', supplier: 'پذیرش تأمین‌کننده', payment: 'بررسی پرداخت',
  product_gallery_update: 'تصاویر کالا', product_variant_create: 'تنوع جدید', product_variant_create_bulk: 'تنوع‌های جدید',
};
const roles: Record<string, string> = {
  admin: 'مدیر', super_admin: 'سوپرادمین', supplier: 'تأمین‌کننده', dropshipper: 'دراپ‌شیپر', seller: 'فروشنده', customer: 'مشتری', public: 'متقاضی', system: 'سیستم', unknown: 'نامشخص',
};
const states: Record<string, string> = {
  pending_approval: 'در انتظار پذیرش', waiting: 'نیازمند رسیدگی', all: 'همهٔ وضعیت‌ها', other: 'سایر وضعیت‌ها', open: 'باز', assigned: 'ارجاع‌شده',
  requested: 'درخواست‌شده', approved: 'تأییدشده', rejected: 'ردشده', pending: 'در انتظار', closed: 'بسته',
  processing: 'در حال پردازش', resolved: 'رسیدگی‌شده', new: 'جدید', contacted: 'تماس گرفته شد', enabled: 'فعال',
  disabled: 'غیرفعال', completed: 'تکمیل‌شده', transfer_confirmed: 'انتقال تأیید شد', paid: 'پرداخت‌شده', cancelled: 'لغوشده',
  published: 'منتشرشده', hidden: 'پنهان', received: 'دریافت‌شده', receiving: 'در حال دریافت', scheduled: 'زمان‌بندی‌شده',
  awaiting_return_test: 'در انتظار بررسی بازگشت', shipped: 'ارسال‌شده', in_transit: 'در مسیر', refunded: 'بازپرداخت‌شده',
  putaway_completed: 'جانمایی‌شده', qc_rejected: 'رد کنترل کیفیت', packed: 'بسته‌بندی‌شده', pickup_pending: 'در انتظار دریافت',
  postal_pending: 'در انتظار پست', received_pending_qc: 'در انتظار کنترل کیفیت', qc_failed: 'رد کنترل کیفیت', shipped_back: 'برگردانده‌شده',
};
const fields: Record<string, string> = {
  slug:'نشانی فروشگاه', supplierId:'شناسهٔ تأمین‌کننده', amount: 'مبلغ', fee: 'کارمزد', net: 'خالص', payout: 'شناسهٔ تسویه', brand: 'برند', category: 'دسته', holder: 'کالای فعلی',
  variant: 'تنوع', price: 'قیمت پیشنهادی', branch: 'نوع چالش', previous: 'مقدار قبلی', proposed: 'پیشنهاد', quantity: 'تعداد',
};
const sections: Partial<Record<string, AdminSection>> = {
  settlement: 'finance-payouts', shipping: 'suppliers', trust: 'stores', price: 'supplier-prices', ticket: 'support-tickets',
  dispute: 'support-disputes', return: 'support-returns', back: 'operations', recall: 'operations', inbound: 'operations',
  qc: 'operations', review: 'reviews', report: 'reviews', partner: 'partner-campaign', supplier: 'suppliers', payment: 'finance-pending-payments',
};
const number = new Intl.NumberFormat('fa-IR');
const date = (v: string) => new Date(v).toLocaleString('fa-IR', {dateStyle: 'short', timeStyle: 'short'});
const control = 'min-h-11 min-w-0 rounded-lg border border-brand-border bg-white px-3 py-2 text-base hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand-deep active:bg-brand-soft disabled:opacity-60';
const keyFor = (row: RequestSummary) => row.kind + ':' + row.id;

function Decision({item, refresh}: {item: RequestSummary; refresh: (message: string) => void}) {
  const [choice, setChoice] = useState<'approved' | 'rejected'>();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  async function save() {
    if (!choice || lock.current) return;
    lock.current = true;
    setSaving(true);
    setError('');
    try {
      await decideRequest(item, choice, reason);
      refresh(choice === 'rejected' ? 'رد درخواست ثبت شد.' : item.kind === 'store' ? 'فروشگاه تأیید شد.' : item.kind === 'challenge' ? 'چالش تأیید شد.' : 'درخواست تأیید شد. انتقال وجه مرحله‌ای جداگانه است.');
    } catch (e) {
      setError(e instanceof Error && /[آ-ی]/.test(e.message) ? e.message : 'ثبت تصمیم تأیید نشد. وضعیت را مجدداً بررسی کنید.');
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return <div className="space-y-2">
    {!choice ? <div className="flex gap-2">
      <button className={control} onClick={() => setChoice('approved')}>تأیید</button>
      <button className={control} onClick={() => setChoice('rejected')}>رد درخواست</button>
    </div> : <>
      {choice === 'rejected' ? <label className="block">دلیل رد برای متقاضی
        <textarea className={control + ' block w-full'} required value={reason} onChange={e => setReason(e.target.value)} />
      </label> : <p>{item.kind === 'store' ? 'فروشگاه فعال شود؟' : item.kind === 'challenge' ? 'اجازهٔ ادامهٔ ثبت کالا صادر شود؟' : 'درخواست تأیید شود؟ این کار انتقال وجه نیست.'}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={control + ' min-w-32 font-bold'} aria-busy={saving} disabled={saving} onClick={save}>{saving ? 'در حال ثبت…' : choice === 'rejected' ? 'ثبت رد درخواست' : 'ثبت تأیید'}</button>
        <button className={control} disabled={saving} onClick={() => { setChoice(undefined); setError(''); }}>انصراف</button>
      </div>
    </>}
  </div>;
}

type Props = { initial?: {kind:string;id:string}; closeTarget: () => void; refreshKey?: number | string; openApproval: (id: string) => void; children: React.ReactNode };
export function RequestCenter({initial, closeTarget, refreshKey, openApproval, children}: Props) {
  const [expanded, setExpanded] = useState(!!initial);
  const [filters, set] = useState(initial ? {...initialFilters,kind:initial.kind,q:initial.id,status:'all'} : initialFilters);
  const [page, setPage] = useState<RequestPage>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, reload] = useState(0);
  const [opened, open] = useState(initial ? initial.kind + ':' + initial.id : '');
  const [notice, notify] = useState('');
  const refresh = () => reload(n => n + 1);
  const change = (patch: Partial<typeof initialFilters>) => {
    set(old => ({ ...old, offset: 0, ...patch }));
    setPage(undefined);
    setLoading(true);
    open('');
    notify('');
  };
  useEffect(() => {
    const tick = () => { if (!document.hidden) refresh(); };
    const timer = window.setInterval(tick, 30000);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); };
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    const load = window.setTimeout(async () => {
      setLoading(true);
      try {
        const data = await readCenter(filters, abort.signal);
        if (abort.signal.aborted) return;
        if (!data.items.length && filters.offset && data.total <= filters.offset) {
          set(old => ({...old, offset: Math.max(0, Math.floor((data.total - 1) / 25) * 25)}));
          return;
        }
        setPage(data);
        setError(false);
      } catch {
        if (!abort.signal.aborted) setError(true);
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }, filters.q ? 250 : 0);
    return () => { window.clearTimeout(load); abort.abort(); };
  }, [revision, refreshKey, filters]);
  const select = (key: 'kind' | 'role' | 'status', label: string, options: string[], names: Record<string, string>) =>
    <label className="min-w-0 text-sm">{label}
      <select className={control + ' block w-full'} value={filters[key]} onChange={e => change({ [key]: e.target.value })}>
        {key !== 'status' && <option value="">همه</option>}
        {Array.from(new Set([...options, filters[key]])).filter(Boolean).map(k => <option key={k} value={k}>{names[k] ?? k}</option>)}
      </select>
    </label>;
  return <>
    <section className="panel-surface mb-4 min-w-0 space-y-3 p-3 text-brand-deep sm:p-4" aria-label="مرکز درخواست‌ها">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-lg font-bold">مرکز درخواست‌ها</h2>
          {!error && page && <p className="text-sm tabular-nums">{number.format(page.pending)} درخواست نیازمند رسیدگی در همهٔ صف‌ها</p>}
          {!page && loading && <div role="status" className="h-6 w-44 rounded-lg bg-brand-soft" aria-label="دریافت شمارنده" />}
        </div>
        <button className={control + ' flex items-center gap-2'} aria-expanded={expanded} onClick={() => { if (initial) closeTarget(); else { setExpanded(!expanded); refresh(); } }}>
          {expanded ? 'بازگشت به صندوق تأییدها' : 'همهٔ صف‌ها و سوابق'} <ChevronDown size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
      {error && <div role="alert">دریافت درخواست‌ها ناموفق بود. <button className={control} onClick={refresh}>تلاش مجدد</button></div>}
      {expanded && <>
        <div className="grid min-w-0 grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          <label className="min-w-0 text-sm">جست‌وجو
            <input type="search" className={control + ' block w-full'} placeholder="نام یا شناسه" value={filters.q} onChange={e => change({q: e.target.value})} />
          </label>
          {select('kind','نوع درخواست',page?.kinds ?? [],kinds)}
          {select('role','نقش',page?.roles ?? [],roles)}
          {select('status','وضعیت',['waiting','all','other',...(page?.statuses ?? [])],states)}
          {(['from','until'] as const).map(k => <label className="min-w-0 text-sm" key={k}>{k === 'from' ? 'از تاریخ' : 'تا تاریخ'}
            <input type="date" className={control + ' block w-full'} value={filters[k]} onChange={e => change({[k]: e.target.value})} />
          </label>)}
        </div>
        {notice && <p role="status">{notice}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {page && !error && <strong>{number.format(page.total)} نتیجه</strong>}
          <button className={control + ' flex items-center gap-2'} onClick={refresh} disabled={loading}><RefreshCw size={16} strokeWidth={1.5} aria-hidden />{loading ? 'دریافت…' : 'تازه‌سازی'}</button>
        </div>
        {!page && loading && <div className="h-24 rounded-lg bg-brand-soft" role="status" aria-label="دریافت فهرست" />}
        {!error && page?.total === 0 && <p>درخواستی با این فیلترها پیدا نشد. <button className={control} onClick={() => change({...initialFilters,status:'all'})}>نمایش همهٔ سوابق</button></p>}
        <ul className="divide-y divide-brand-border [overflow-wrap:anywhere]" aria-busy={loading}>
          {page?.items.map(row => {
            const id = keyFor(row);
            const section = row.kind === 'settlement' && row.waiting ? undefined : sections[row.kind];
            const destination = row.kind === 'price' ? ['price',row.id] : row.kind === 'ticket' ? ['ticket',row.id]
              : row.kind === 'return' ? ['return',row.id]
              : row.kind === 'supplier' ? ['supplier',row.id]
              : row.kind === 'shipping' ? ['supplier',row.detail?.supplierId]
              : row.kind === 'trust' ? ['store',row.detail?.slug] : null;
            const href = section && adminSectionHref(section) + (destination?.[1] ? '&' + destination[0] + '=' + encodeURIComponent(destination[1]) : '');
            const selected = opened === id;
            return <li key={id}>
              <button aria-expanded={selected} onClick={() => open(selected ? '' : id)}
                className="grid min-h-11 w-full grid-cols-2 items-center gap-2 rounded-lg py-3 text-start hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand-deep active:bg-brand-soft md:grid-cols-4">
                <span className="font-bold">{kinds[row.kind] ?? row.kind}</span>
                <span>{row.title || row.name || row.id}</span>
                <span className="text-sm tabular-nums">{date(row.created)}</span>
                <span className="flex items-center justify-end gap-2">{states[row.status] ?? row.status}<ChevronDown size={16} strokeWidth={1.5} aria-hidden /></span>
              </button>
              {selected && <div className="space-y-3 pb-4">
                <dl className="grid grid-cols-2 gap-3 rounded-lg bg-brand-soft p-3 text-sm sm:grid-cols-3">
                  {Object.entries({'شناسهٔ درخواست':row.id,'درخواست‌دهنده':row.name,'نقش':roles[row.role] ?? row.role,'شناسهٔ مبدأ':row.owner,'موضوع':row.target,
                    'زمان بررسی':row.reviewed && date(row.reviewed),'بررسی‌کننده':row.reviewer,'توضیح تصمیم':row.reason,...row.detail})
                  .filter(([,v]) => v != null && v !== '').map(([key,v]) => <div key={key} className="min-w-0">
                    <dt>{fields[key] ?? key}</dt><dd dir="auto" className="font-bold tabular-nums">{typeof v === 'number' ? number.format(v) + (['amount','fee','net','price'].includes(key) ? ' تومان' : '') : v === 'same_variant' ? 'همان تنوع' : v === 'new_variants' ? 'تنوع جدید' : v}</dd>
                  </div>)}
                </dl>
                {!!row.history?.length && <details>
                  <summary className="min-h-11 cursor-pointer rounded-lg py-2 hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand-deep">سوابق بررسی ({number.format(row.history.length)})</summary>
                  <ol className="divide-y divide-brand-border">
                    {row.history.map((entry,index) => <li key={index} className="py-2 text-sm">
                      <strong>{states[entry.action] ?? (entry.action === 'resubmitted' ? 'ارسال مجدد' : entry.action)}</strong>
                      {' · '}{roles[entry.role] ?? entry.role} · {date(entry.at)}
                      {entry.field && <bdi className="mx-2">{entry.field}</bdi>}
                      {entry.reason && <p>{entry.reason}</p>}
                    </li>)}
                  </ol>
                </details>}
                {href ? <a className={control + ' inline-flex items-center'} href={href}>رفتن به بخش {kinds[row.kind]}</a>
                  : canReviewInCenter(row.kind) ? row.waiting && !error && <Decision item={row} refresh={message => {notify(message);open('');setPage(undefined);refresh();}} />
                  : row.waiting && <button className={control} onClick={() => openApproval(row.id)}>بررسی همین درخواست</button>}
              </div>}
            </li>;
          })}
        </ul>
        {page && page.total > 25 && <div className="flex items-center justify-between gap-2">
          <button className={control} disabled={!filters.offset} onClick={() => change({offset: filters.offset - 25})}>قبلی</button>
          <span>صفحهٔ {number.format(filters.offset/25 + 1)} از {number.format(Math.ceil(page.total/25))}</span>
          <button className={control} disabled={filters.offset + 25 >= page.total} onClick={() => change({offset: filters.offset + 25})}>بعدی</button>
        </div>}
      </>}
    </section>
    {!expanded && children}
  </>;
}
