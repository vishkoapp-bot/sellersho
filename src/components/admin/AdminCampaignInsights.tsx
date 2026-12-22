import { useEffect, useRef, useState } from 'react';
import {
  conversionSteps, leadStatuses, pageSize, readFunnel, readQueue, saveStatus,
  type CampaignQueue, type ConversionReport, type FunnelFilters, type Lead, type LeadStatus, type ReportGroup,
} from '../../services/partnerGrowthAdmin';

const actions = 'min-h-11 rounded-lg border border-brand-border px-3 text-sm font-bold text-brand-deep disabled:opacity-50';
const box = 'min-w-0 rounded-xl border border-brand-border bg-white p-4 sm:p-6';
const fa = new Intl.NumberFormat('fa-IR');
const date = new Intl.DateTimeFormat('fa-IR',{timeZone:'Asia/Tehran',dateStyle:'medium',timeStyle:'short'});
const options = Object.entries(leadStatuses).map(([key,text])=><option key={key} value={key}>{text}</option>);

function Retry({message,retry}:{message:string;retry:()=>void}) {
  return <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-rose-800">
    {message}<button type="button" className={actions} onClick={retry}>تلاش دوباره</button>
  </p>;
}

function LeadRow({lead,busy,save}:{lead:Lead;busy:boolean;save:(lead:Lead,value:LeadStatus)=>void}) {
  const [next,setNext] = useState(lead.status);
  const supplier = lead.role==='supplier';
  const source = [lead.utmSource,lead.utmMedium,lead.utmCampaign,lead.utmContent].filter(Boolean).join(' / ');
  return <article className="grid min-w-0 items-center gap-3 py-4 sm:grid-cols-[1fr_auto]">
    <div className="min-w-0 space-y-1 text-sm leading-7 [overflow-wrap:anywhere]">
      <h4 className="flex flex-wrap items-center gap-x-2 font-bold text-slate-900">
        {supplier ? 'تأمین‌کننده' : 'فروشنده'}
        {lead.businessName && <bdi> · {lead.businessName}</bdi>}
        <span className="text-xs text-brand-deep">{leadStatuses[lead.status]}</span>
      </h4>
      <a dir="ltr" className="inline-flex min-h-11 items-center text-base font-bold tabular-nums text-brand-deep underline underline-offset-4"
        href={'tel:'+lead.mobile}>{lead.mobile}</a>
      <p className="text-xs leading-6 text-slate-600">رضایت برای تماس در {date.format(new Date(lead.consentedAt))} به وقت تهران</p>
      <details>
        <summary className="min-h-11 cursor-pointer py-2 font-bold">منبع و زمان ثبت</summary>
        <p>صفحهٔ ورود <bdi>{lead.page}</bdi></p>
        {source && <p>منبع، رسانه و کمپین <bdi>{source}</bdi></p>}
        <p>ثبت در {date.format(new Date(lead.createdAt))}</p>
        <p>آخرین تغییر در {date.format(new Date(lead.updatedAt))}</p>
      </details>
    </div>
    <form className="grid min-w-0 gap-2 text-sm" onSubmit={e=>{e.preventDefault(); if(!busy && next !== lead.status) save(lead,next);}}>
      <label className="grid gap-2">وضعیت پیگیری
        <select className={actions+' w-full bg-white'} value={next} disabled={busy}
          onChange={e=>setNext(e.target.value as LeadStatus)}>{options}</select>
      </label>
      <button className="min-h-11 rounded-lg bg-brand-deep px-3 font-bold text-white disabled:opacity-50"
        disabled={busy || next===lead.status}>ذخیرهٔ وضعیت</button>
    </form>
  </article>;
}

export function CampaignLeads() {
  const [status,filter] = useState<LeadStatus|''>('');
  const [page,setPage] = useState(0);
  const [queue,setQueue] = useState<CampaignQueue>();
  const [failed,setFailed] = useState(false);
  const [change,setChange] = useState<'saving'|'failed'|'saved'>();
  const [attempt,refresh] = useState(0);
  const write = useRef<AbortController|null>(null);
  const busy = change==='saving';
  useEffect(()=>()=>write.current?.abort(),[]);
  useEffect(()=>{
    const request = new AbortController();
    setQueue(undefined);
    setFailed(false);
    void readQueue(request.signal,status,page).then(result=>{
      if (request.signal.aborted) return;
      if (page && !result.leads.length) setPage(Math.max(0,Math.ceil(result.total / pageSize)-1));
      else setQueue(result);
    }).catch(()=>{if(!request.signal.aborted)setFailed(true);});
    return ()=>request.abort();
  },[attempt,status,page]);

  async function save(lead:Lead,next:LeadStatus) {
    if (write.current) return;
    const request = new AbortController();
    write.current = request;
    setChange('saving');
    try {
      await saveStatus(lead.id,next,request.signal);
      if (request.signal.aborted) return;
      setChange('saved');
      refresh(n=>n+1);
    } catch {
      if (!request.signal.aborted) setChange('failed');
    } finally {
      write.current = null;
    }
  }
  const reload = () => {setChange(undefined); refresh(n=>n+1);};
  return <section id="campaign-leads" className={box} aria-labelledby="leads-title">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h3 id="leads-title" className="self-center font-bold">درخواست‌های راهنما و همکاری</h3>
      <label className="grid gap-2 text-sm">وضعیت
        <select id="campaign-lead-filter" disabled={busy} className={actions} value={status}
          onChange={e=>{setPage(0); filter(e.target.value as LeadStatus|'');setChange(undefined);}}>
          <option value="">همه</option>{options}
        </select>
      </label>
      <button className={actions} onClick={reload} type="button" disabled={busy}>تازه‌سازی</button>
    </div>
    <p className="my-3 text-sm leading-7 text-slate-600">فقط دربارهٔ درخواست ثبت‌شده تماس بگیرید. تغییر وضعیت به‌تنهایی پیامکی ارسال نمی‌کند.</p>
    {change==='failed' && <p role="alert" className="text-sm text-rose-800">ذخیرهٔ وضعیت تأیید نشد. برای بررسی، فهرست را تازه کنید.</p>}
    {change==='saved' && <p role="status" className="text-sm text-emerald-800">وضعیت درخواست به‌روز شد.</p>}
    {failed ? <Retry message="دریافت درخواست‌ها انجام نشد." retry={reload}/> :
      !queue ? <p role="status">دریافت درخواست‌ها…</p> :
      queue.leads.length===0 ? <p role="status">درخواستی با این وضعیت پیدا نشد.</p> : <>
        <p className="py-2 text-sm font-bold">{fa.format(queue.total)} درخواست</p>
        <div className="divide-y divide-brand-border">
          {queue.leads.map(lead=><LeadRow key={lead.id} lead={lead} busy={busy} save={save}/>)}
        </div>
        {queue.total>pageSize && <div className="flex flex-wrap items-center justify-between gap-2">
          <button className={actions} type="button" disabled={busy || !page} onClick={()=>setPage(n=>n-1)}>قبلی</button>
          <span className="text-sm">صفحهٔ {fa.format(page+1)} از {fa.format(Math.ceil(queue.total / pageSize))}</span>
          <button className={actions} type="button" disabled={busy || (page+1)*pageSize>=queue.total} onClick={()=>setPage(n=>n+1)}>بعدی</button>
        </div>}
      </>}
  </section>;
}

export function CampaignFunnel() {
  const [data,setData] = useState<ConversionReport>();
  const [failed,setFailed] = useState(false);
  const [attempt,refresh] = useState(0);
  const [editable,setEditable] = useState<FunnelFilters>({});
  const [filters,setFilters] = useState<FunnelFilters>({});
  useEffect(()=>{
    const controller = new AbortController();
    setData(undefined);
    setFailed(false);
    void readFunnel(controller.signal,filters).then(result=>{
      if (!controller.signal.aborted) setData(result);
    }).catch(()=>{if(!controller.signal.aborted) setFailed(true);});
    return ()=>controller.abort();
  },[attempt,filters]);
  const reload = ()=>refresh(n=>n+1);
  const labels = {general:'ورودی عمومی',seller:'فروشنده',supplier:'تأمین‌کننده'};
  const groups = (Object.keys(labels) as ReportGroup[]).filter(role=>!filters.role || filters.role===role);
  const hasEvents = groups.some(role=>data?.[role]?.some(step=>step.count>0));
  return <section id="campaign-funnel" className={box} aria-labelledby="funnel-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="funnel-title" className="font-bold">مسیر جذب تا اولین نتیجه</h3>
      <button onClick={reload} type="button" className={actions}>تازه‌سازی</button>
    </div>
    <p className="my-3 text-sm leading-7 text-slate-700">هر برگهٔ مرورگر در هر مرحله یک‌بار شمرده می‌شود. نرخ عبور سهم نشست‌هایی است که پس از مرحلهٔ قبلی، در همین بازه به مرحلهٔ بعد رسیده‌اند.</p>
    <p className="mb-4 text-sm leading-7 text-slate-600">بازدید عمومی جدا گزارش می‌شود. ورود مستقیم و کاربران واردشده ممکن است فقط در مراحل بعد دیده شوند. گزارش برای داده‌های ثبت‌شده در همین محیط است و داده‌های قبل از شروع رهگیری در دسترس نیستند.</p>
    <form className="mb-5 grid gap-3 rounded-lg bg-brand-soft p-3 text-sm sm:grid-cols-2"
      onSubmit={event=>{event.preventDefault();setFilters({...editable});}}>
      <label className="grid gap-1">از تاریخ به وقت تهران
        <input type="date" dir="ltr" className={actions+' min-w-0 bg-white'} value={editable.from??''} max={editable.through||undefined}
          onChange={event=>setEditable({...editable,from:event.target.value})}/>
      </label>
      <label className="grid gap-1">تا تاریخ به وقت تهران
        <input type="date" dir="ltr" className={actions+' min-w-0 bg-white'} value={editable.through??''} min={editable.from||undefined}
          onChange={event=>setEditable({...editable,through:event.target.value})}/>
      </label>
      <label className="grid gap-1">نقش
        <select className={actions+' min-w-0 bg-white'} value={editable.role??''}
          onChange={event=>setEditable({...editable,role:event.target.value as FunnelFilters['role']})}>
          <option value="">همه</option>{(Object.keys(labels) as ReportGroup[]).map(role=><option key={role} value={role}>{labels[role]}</option>)}
        </select>
      </label>
      <label className="grid gap-1">دستگاه
        <select className={actions+' min-w-0 bg-white'} value={editable.device??''}
          onChange={event=>setEditable({...editable,device:event.target.value as FunnelFilters['device']})}>
          <option value="">همه</option><option value="mobile">موبایل</option><option value="tablet">تبلت</option><option value="desktop">دسکتاپ</option>
        </select>
      </label>
      <label className="grid gap-1">منبع ورودی
        <input name="source" dir="auto" maxLength={96} className={actions+' min-w-0 bg-white'} value={editable.source??''}
          onChange={event=>setEditable({...editable,source:event.target.value})}/>
      </label>
      <label className="grid gap-1">نام کمپین ورودی
        <input name="campaign" dir="auto" maxLength={96} className={actions+' min-w-0 bg-white'} value={editable.campaign??''}
          onChange={event=>setEditable({...editable,campaign:event.target.value})}/>
      </label>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button className={actions+' bg-white'} type="submit">اعمال فیلتر</button>
        <button className="min-h-11 px-3 text-brand-deep underline underline-offset-4" type="button" onClick={()=>{setEditable({});setFilters({});}}>پاک کردن فیلترها</button>
      </div>
    </form>
    {failed ? <Retry message="گزارش دریافت نشد." retry={reload}/> :
      !data ? <p role="status">دریافت آمار…</p> :
      <div className="grid gap-6 sm:grid-cols-2">
        {!hasEvents && <p role="status" className="text-sm sm:col-span-2">در این بازه و با فیلترهای انتخاب‌شده داده‌ای ثبت نشده است.</p>}
        {groups.map(role=>{
          const rows = data[role];
          if (!rows?.length) return null;
          const max = Math.max(1,...rows.map(step=>step.count));
          return <section key={role} className={role==='general'?'sm:col-span-2':''}>
            <h4 className="mb-3 font-bold text-brand-deep">{labels[role]}</h4>
            <dl className="space-y-4 text-sm">
              {rows.map(({event,count,previous,progressed})=>
                <div key={event} className="relative grid grid-cols-[1fr_auto] items-center gap-2 pb-3">
                  <dt>{conversionSteps[event]}</dt>
                  <dd className="font-bold tabular-nums">{fa.format(count)}
                    {Boolean(previous) && <span className="ms-2 text-xs font-normal text-slate-700">
                      عبور {new Intl.NumberFormat('fa-IR',{style:'percent',maximumFractionDigits:1}).format((progressed??0)/previous!)}
                    </span>}
                    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1.5 overflow-hidden rounded-full bg-brand-soft">
                      <span className="block h-full rounded-full bg-brand-deep" style={{width:count/max*100+'%'}}/>
                    </span>
                  </dd>
                </div>)}
            </dl>
          </section>;
        })}
      </div>}
  </section>;
}
