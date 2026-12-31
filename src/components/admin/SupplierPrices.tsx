import { useEffect, useState } from 'react';
import { apiRequest } from '../../services/apiClient';
import { adminApi } from '../../services/adminApi';
import { HelpExplainer } from '../common/HelpExplainer';

type Rule = { scope: string; days: number; capBps: number };
type Windows = { rules: Rule[]; categories: { id: string; title: string; parent?: string }[] };
function effectiveRule(data: Windows | undefined, scope: string) {
  if (!data) return;
  const seen = new Set<string>();
  while (scope && !seen.has(scope)) {
    seen.add(scope);
    const match = data.rules.find(r => r.scope === scope);
    if (match) return match;
    scope = data.categories.find(c => c.id === scope)?.parent ?? '';
  }
  return data.rules.find(r => !r.scope);
}
type Change = {
  id: string; product: string; variant?: string; supplier: string; before: number; after: number;
  base?: number; days?: number; capBps?: number; status: 'pending' | 'approved' | 'rejected'; auto: boolean; createdAt: string;
};
type Page = { items: Change[]; total: number; pending: number };
const fmt = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
const stamp = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
const control = 'min-h-11 min-w-0 max-w-full rounded-lg border border-brand-border bg-white px-3 py-2 text-base hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand-deep active:bg-brand-soft disabled:opacity-60';
const tabs = { all: 'همه', pending: 'در انتظار تأیید', automatic: 'اعمال فوری', approved: 'تأییدشده', rejected: 'ردشده' };
const digits = (s: string) => s.replace(/[۰-۹٠-٩]/g, c => String(c.charCodeAt(0) % 16)).replace(/٫/g, '.');
const amount = (n: number) => fmt.format(n) + ' تومان';

function PriceRules() {
  const [data, setData] = useState<Windows>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [scope, select] = useState('');
  const [search, filter] = useState('');
  const [days, setDays] = useState('');
  const [cap, setCap] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    let active = true;
    setFailed(false);
    apiRequest<Windows>('/admin/price-windows', { method: 'GET', auth: true }).then(result => {
      if (!result?.rules?.some(r => !r.scope) || !Array.isArray(result.categories)) throw Error();
      if (active) setData(result);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [reload]);
  const own = data?.rules.find(r => r.scope === scope);
  const rule = effectiveRule(data, scope);
  useEffect(() => {
    if (rule) { setDays(String(rule.days)); setCap(String(rule.capBps / 100)); }
  }, [rule,scope]);
  if (failed) return <div role="alert">دریافت تنظیمات ناموفق بود. <button className={control} onClick={() => setReload(n => n + 1)}>تلاش دوباره</button></div>;
  if (!data || !rule) return <p role="status">در حال دریافت سقف قیمت…</p>;
  const valid = /^\d+$/.test(days) && +days >= 1 && +days <= 3650 && /^\d+(\.\d{1,2})?$/.test(cap) && +cap <= 1000;
  async function save(remove: boolean) {
    if (busy || !data) return;
    setBusy(true); setNote('');
    const next = { scope, days: Number(days), capBps: Math.round(Number(cap)*100) };
    try {
      const res = await apiRequest<{saved: boolean;scope: string}>('/admin/price-windows', { auth: true,
        method: remove ? 'DELETE' : 'PUT', body: JSON.stringify(remove ? {scope} : next) });
      if (res?.saved !== true || res.scope !== scope) throw Error();
      setData({ ...data, rules: [...data.rules.filter(r => r.scope !== scope), ...remove ? [] : [next]] });
      setNote(remove ? 'قانون اختصاصی حذف شد.' : 'سقف جدید ذخیره شد.');
    } catch { setNote('ذخیره تأیید نشد. مقادیر را بررسی و دوباره تلاش کنید.'); }
    finally { setBusy(false); }
  }
  return <details className="py-3">
    <summary className="min-h-11 cursor-pointer font-bold focus-visible:ring-2">تنظیم سقف و بازهٔ زمانی · {fmt.format(data.rules.length-1)} دستهٔ اختصاصی</summary>
    <fieldset disabled={busy} className="grid gap-3 py-3 sm:grid-cols-2">
      <legend className="flex items-center gap-2 font-bold">قانون افزایش قیمت
        <HelpExplainer title="قانون افزایش قیمت" text="کمترین قیمت در بازه مبناست. تأیید دستی مدیر، قیمت مبنا را از نو تعیین می‌کند. دستهٔ بدون قانون از نزدیک‌ترین دستهٔ بالاتر یا قانون عمومی پیروی می‌کند. درخواست‌های قبلی در صف می‌مانند." />
      </legend>
      <label className="grid gap-1">جست‌وجوی دسته<input className={control} type="search" value={search} onChange={e => filter(e.target.value)} /></label>
      <label className="grid gap-1">دامنهٔ تغییر<select className={control} value={scope} onChange={e => { select(e.target.value); setNote(''); }}>
        <option value="">قانون عمومی</option>
        {data.categories.filter(c => c.id === scope || c.title.includes(search.trim())).map(c =>
          <option key={c.id} value={c.id}>{c.title}{data.rules.some(r=>r.scope===c.id) ? ' · اختصاصی' : ''}</option>)}
      </select></label>
      <label className="grid gap-1">بازه (روز)<input className={control} inputMode="numeric" value={days} onChange={e => setDays(digits(e.target.value))}/></label>
      <label className="grid gap-1">سقف افزایش (درصد)<input className={control} inputMode="decimal" value={cap} onChange={e => setCap(digits(e.target.value))}/></label>
      {scope && !own && <span className="sm:col-span-2">قانون فعلی از {rule.scope ? data.categories.find(c=>c.id===rule.scope)?.title : 'تنظیمات عمومی'} گرفته شده است.</span>}
      {!valid && <p role="alert">بازه بین ۱ و ۳٬۶۵۰ روز و درصد بین ۰ و ۱٬۰۰۰ با حداکثر دو رقم اعشار باشد.</p>}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button className={control} disabled={!valid} onClick={() => save(false)}>{busy ? 'در حال ثبت…' : scope ? 'ذخیره برای این دسته' : 'ذخیرهٔ قانون عمومی'}</button>
        {scope && own && <button className={control} onClick={() => save(true)}>حذف قانون اختصاصی</button>}
      </div>
    </fieldset>
    <p role="status">{note}</p>
  </details>;
}

export function SupplierPrices({focus,refreshKey}: {focus?: string; refreshKey?: string|number}) {
  const [target, setTarget] = useState(focus ?? new URLSearchParams(location.search).get('price') ?? '');
  const [status, setStatus] = useState<keyof typeof tabs>('all');
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<Page>();
  const [failed, setFailed] = useState(false);
  const [tick, reload] = useState(0);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let current = true;
    setResult(undefined); setFailed(false);
    const params = new URLSearchParams({status, page: String(page),id:target});
    apiRequest<Page>('/admin/supplier-prices?' + params, {auth:true,method:'GET'}).then(data=>{
      if (!Array.isArray(data?.items)) throw Error();
      if (current) setResult(data);
    }).catch(()=>{ if (current) setFailed(true); });
    return ()=>{ current=false; };
  },[status,page,tick,target,refreshKey]);
  async function decide(id:string, approved:boolean) {
    if (busy) return;
    setBusy(id); setMessage('');
    try {
      await adminApi.reviewPriceIncrease(id,approved);
      setMessage(approved ? 'قیمت تأیید و اعمال شد.' : 'درخواست رد شد. قیمت تغییر نکرد.');
      if (status==='pending' && result?.items.length===1 && page>0) setPage(page-1);
      reload(n=>n+1);
    } catch (err) { setMessage(err instanceof Error ? err.message : 'تصمیم ثبت نشد. دوباره تلاش کنید.'); }
    finally { setBusy(''); }
  }
  return <section className="grid min-w-0 gap-4 tabular-nums">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="text-xl font-bold">تغییرات قیمت تأمین‌کنندگان</h2>
      {result && <strong style={{color:'var(--m-clay)'}}>{fmt.format(result.pending)} در انتظار تأیید</strong>}
      <button className={control+' ms-auto'} onClick={()=>reload(n=>n+1)}>به‌روزرسانی</button>
    </div>
    <PriceRules/>
    <div className="flex flex-wrap gap-2">
      {Object.entries(tabs).map(([key,label])=><button key={key} aria-pressed={key===status && !target}
        className={control} style={key===status && !target ? {background:'var(--m-forest)',color:'var(--m-white)'} : undefined}
        onClick={()=>{ setTarget(''); setStatus(key as keyof typeof tabs); setPage(0); setMessage(''); }}>{label}</button>)}
    </div>
    <div role="status">{message}</div>
    {failed ? <div role="alert">بارگذاری تغییرات ناموفق بود. <button className={control} onClick={()=>reload(n=>n+1)}>تلاش دوباره</button></div> :
     !result ? <div className="grid gap-3" role="status">در حال دریافت قیمت‌ها…{[1,2,3].map(i=><div key={i} className="h-24 rounded-lg bg-brand-soft" />)}</div> :
     !result.items.length ? <div>تغییری در این فهرست نیست. <button className={control} onClick={()=>{setTarget(''); setPage(0);setStatus('all');reload(t=>t+1);}}>نمایش همه</button></div> :
     <ul className="grid divide-y divide-brand-border">
       {result.items.map(row=><li key={row.id} className="grid min-w-0 gap-3 p-4 lg:grid-cols-3" style={row.status==='pending'?{background:'var(--m-warm)'}:undefined}>
         <div className="min-w-0 break-words">
           <strong>{row.product}</strong>{row.variant && <p>{row.variant}</p>}
           <p>{row.supplier} · {stamp.format(new Date(row.createdAt))}</p>
         </div>
         <div>
           <span>از {amount(row.before)}</span><p className="font-bold">به {amount(row.after)}</p>
           {row.base != null && row.capBps != null && row.days != null && <p>مبنا {amount(row.base)} · سقف {fmt.format(row.capBps/100)}٪ در {fmt.format(row.days)} روز</p>}
         </div>
         <div>
           <strong style={{color: row.status==='pending'?'var(--m-clay)':'var(--m-ink)'}}>
             {row.status==='pending' ? row.base ? 'بالاتر از سقف · در انتظار تأیید' : 'در انتظار تأیید' : row.status==='rejected' ? 'ردشده' : row.auto ? 'اعمال فوری' : 'تأیید مدیر'}
           </strong>
           <p>{row.after>row.before?'افزایش':'کاهش'} {fmt.format(Math.abs(row.after-row.before)*100/row.before)}٪ نسبت به قیمت قبلی</p>
           {row.status==='pending' && <div className="flex flex-wrap gap-2">
             <button className={control} disabled={!!busy} onClick={()=>decide(row.id,true)}>{busy===row.id?'در حال ثبت…':'تأیید و اعمال'}</button>
             <button className={control} disabled={!!busy} onClick={()=>decide(row.id,false)}>رد درخواست</button>
           </div>}
         </div>
       </li>)}
     </ul>}
    {result && result.total>30 && <nav className="flex items-center justify-between gap-2">
      <button className={control} disabled={!page} onClick={()=>setPage(page-1)}>قبلی</button>
      <span>{fmt.format(page+1)} از {fmt.format(Math.ceil(result.total/30))}</span>
      <button className={control} disabled={(page+1)*30>=result.total} onClick={()=>setPage(page+1)}>بعدی</button>
    </nav>}
  </section>;
}
