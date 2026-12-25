import { useEffect, useState } from 'react';
import { apiRequest } from '../../services/apiClient';

type Profile={id:string;name:string;mobile:string;email:string;role:string;active:boolean;registeredAt:string;lockedUntil:string|null;storeCount:number;errorCount:number;sessionCount:number;capabilities:string[]};
type Event={id:string;category:string;action:string;result:string;description:string;requestId:string;route:string;endpoint:string;method:string;status:number;createdAt:string};
type Session={ref:string;route:string;browser:string;os:string;device:string;startedAt:string;lastSeenAt:string;expiresAt:string;revokedAt:string|null};
const date=(value?:string|null)=>value?new Date(value).toLocaleString('fa-IR'):'—';

export function UserMonitoringProfile({userId,onClose}:{userId:string;onClose:()=>void}){
  const [profile,setProfile]=useState<Profile|null>(null);const [events,setEvents]=useState<Event[]>([]);const [sessions,setSessions]=useState<Session[]>([]);
  const [tab,setTab]=useState<'overview'|'activity'|'errors'|'business'|'sessions'>('overview');const [offset,setOffset]=useState(0);const [error,setError]=useState('');const [loading,setLoading]=useState(false);
  useEffect(()=>{setOffset(0);setTab('overview');setProfile(null)},[userId]);
  useEffect(()=>{let cancelled=false;apiRequest<Profile>(`/admin/monitoring/users/${encodeURIComponent(userId)}`,{auth:true}).then(v=>{if(!cancelled)setProfile(v)}).catch(e=>{if(!cancelled)setError(e?.message||'دریافت پرونده ناموفق بود.')});return()=>{cancelled=true}},[userId]);
  useEffect(()=>{let cancelled=false;setLoading(true);setError('');const category=tab==='errors'?'error':tab==='business'?'business':'';
    const url=tab==='sessions'?`/admin/monitoring/sessions?userId=${encodeURIComponent(userId)}&limit=30&offset=${offset}`:`/admin/monitoring/events?userId=${encodeURIComponent(userId)}&category=${category}&limit=30&offset=${offset}`;
    apiRequest<any>(url,{auth:true}).then(v=>{if(cancelled)return;if(tab==='sessions')setSessions(v.sessions??[]);else setEvents(v.events??[])}).catch(e=>{if(!cancelled)setError(e?.message||'دریافت سوابق ناموفق بود.')}).finally(()=>{if(!cancelled)setLoading(false)});return()=>{cancelled=true};
  },[userId,tab,offset]);
  const navigate=(next:typeof tab)=>{setTab(next);setOffset(0)};
  const records=tab==='sessions'?sessions:events;
  return <section className="rounded-2xl border border-blue-200 bg-blue-50/40 p-4" aria-label="پروندهٔ مانیتورینگ کاربر">
    <div className="flex items-center justify-between"><h3 className="text-lg font-bold">پروندهٔ {profile?.name||userId}</h3><button className="rounded-lg border bg-white px-3 py-1" onClick={onClose}>بستن</button></div>
    <nav className="my-3 flex flex-wrap gap-2" aria-label="بخش‌های پرونده">{([['overview','حساب'],['activity','فعالیت'],['errors','خطاها و مشکلات کاربر'],['business','عملیات تجاری'],['sessions','نشست‌ها و دستگاه‌ها']] as const).map(([id,title])=><button key={id} type="button" aria-pressed={tab===id} className={`rounded-lg px-3 py-2 text-sm ${tab===id?'bg-slate-900 text-white':'border bg-white'}`} onClick={()=>navigate(id)}>{title}</button>)}</nav>
    {error&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{error}</p>}{loading&&<p role="status">در حال بارگذاری…</p>}
    {tab==='overview'&&profile&&<dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">{[['شناسه',profile.id],['شماره',profile.mobile],['ایمیل',profile.email||'—'],['نقش',profile.role],['وضعیت',profile.active?'فعال':'غیرفعال'],['ثبت‌نام',date(profile.registeredAt)],['قفل تا',date(profile.lockedUntil)],['فروشگاه‌ها',String(profile.storeCount)],['خطاهای ثبت‌شده',String(profile.errorCount)],['نشست‌های معتبر',String(profile.sessionCount)],['دسترسی‌ها',profile.capabilities.join('، ')||'—']].map(([k,v])=><div className="rounded-lg bg-white p-3" key={k}><dt className="text-slate-500">{k}</dt><dd className="mt-1 break-all font-medium">{v}</dd></div>)}</dl>}
    {tab==='sessions'&&<div className="space-y-2">{sessions.map(s=><article className="rounded-lg bg-white p-3 text-sm" key={s.ref}><b>{s.device} · {s.browser} · {s.os}</b><p dir="ltr">{s.route}</p><p>شروع: {date(s.startedAt)} · آخرین فعالیت: {date(s.lastSeenAt)} · انقضا: {date(s.expiresAt)} · {s.revokedAt?'لغوشده':'لغو نشده'}</p></article>)}</div>}
    {tab!=='overview'&&tab!=='sessions'&&<div className="space-y-2">{events.map(e=><article key={e.id} className="rounded-lg bg-white p-3 text-sm"><b>{e.action} · {e.result}</b><p>{e.description}</p><p dir="ltr" className="text-xs text-slate-500">{e.method} {e.endpoint} · {e.status} · {e.requestId}</p><time className="text-xs text-slate-500">{date(e.createdAt)}</time></article>)}</div>}
    {tab!=='overview'&&!loading&&records.length===0&&<p className="p-3 text-sm text-slate-500">سابقه‌ای در این بخش ثبت نشده است.</p>}
    {tab!=='overview'&&<div className="mt-3 flex gap-2"><button className="rounded-lg border bg-white px-3 py-1 disabled:opacity-40" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-30))}>قبلی</button><button className="rounded-lg border bg-white px-3 py-1 disabled:opacity-40" disabled={records.length<30} onClick={()=>setOffset(offset+30)}>بعدی</button></div>}
  </section>
}
