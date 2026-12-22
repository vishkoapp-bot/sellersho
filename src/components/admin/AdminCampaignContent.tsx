import { useEffect, useState } from 'react';
import { uploadBannerImage } from '../../services/contentPolicy';
import { normalizeDigits } from '../../utils/validators';
import type { CampaignContent } from '../../services/partnerCampaign';

type Draft = Record<keyof CampaignContent, string>;
const toDraft = (value: CampaignContent): Draft => ({
  ...value,
  operationsImage:value.operationsImage??'', operationsCaption:value.operationsCaption??'',
  privacyNotice:value.privacyNotice??'', returnsPolicy:value.returnsPolicy??'',
  sellerBenefits: value.sellerBenefits.join('\n'), supplierBenefits: value.supplierBenefits.join('\n'),
});

const fields: Array<{key:keyof CampaignContent; label:string; limit:number; list?:boolean}> = [
  {key:'title', label:'عنوان دوره', limit:100},
  {key:'supportPhone', label:'تلفن عمومی پشتیبانی با کد شهر یا اپراتور', limit:11},
  {key:'sellerBenefits', label:'مزایای فروشنده', limit:160, list:true},
  {key:'supplierBenefits', label:'مزایای تأمین‌کننده', limit:160, list:true},
  {key:'supplierCommission', label:'مبنای کارمزد تأمین‌کننده', limit:500},
  {key:'supplierSettlement', label:'شرایط تسویهٔ تأمین‌کننده', limit:500},
  {key:'about', label:'معرفی سلرشو', limit:500},
  {key:'privacyNotice', label:'حریم خصوصی و نحوهٔ تماس', limit:500},
  {key:'returnsPolicy', label:'شرایط مرجوعی', limit:500},
];

function lines(text:string) {
  return text.split(/\r?\n/).map(item=>item.trim()).filter(Boolean);
}

function invalid(field:typeof fields[number], value:string) {
  if (!value.trim()) return '';
  if (field.key === 'supportPhone') {
    return /^0[1-9]\d{9}$/.test(normalizeDigits(value.trim())) ? '' : 'شماره باید ۱۱ رقم باشد و با صفر شروع شود.';
  }
  if (/[<>]|(?:https?:\/\/|www\.)/i.test(value)) return 'فقط متن ساده، بدون کد یا پیوند بنویسید.';
  if (field.list) {
    const items = lines(value);
    if (items.length > 6) return 'حداکثر ۶ مورد مجاز است.';
    if (items.some(item=>item.length > field.limit)) return 'هر سطر حداکثر ۱۶۰ نویسه باشد.';
    if (new Set(items).size !== items.length) return 'موارد تکراری را حذف کنید.';
  }
  return '';
}

type Props = {
  published:CampaignContent;
  savedDraft?:CampaignContent;
  busy:boolean;
  blocked:boolean;
  saved:'draft'|'content'|false;
  onChange:(dirty:boolean)=>void;
  onSave:(next:CampaignContent)=>void;
  onPublish:(next:CampaignContent)=>void;
};

const fieldId = (key:keyof Draft) => key==='supportPhone' ? 'campaign-phone' : 'campaign-'+key;

export function AdminCampaignContent({published,savedDraft,busy,blocked,saved,onChange,onSave,onPublish}:Props) {
  const [draft,setDraft] = useState(()=>toDraft(savedDraft ?? published));
  const [confirmed,setConfirmed] = useState(false);
  const [uploading,setUploading] = useState(false);
  const [uploadError,setUploadError] = useState('');
  const [role,setRole] = useState<'seller'|'supplier'>('seller');
  const [device,setDevice] = useState<'mobile'|'desktop'>('mobile');
  const original = toDraft(published);
  const latest = savedDraft ? toDraft(savedDraft) : original;
  const differs = (a:Draft,b:Draft) => (Object.keys(a) as (keyof Draft)[]).some(key=>a[key]!==b[key]);
  const dirty = differs(draft,latest);
  const publishable = differs(draft,original);
  const captionError = draft.operationsImage && (!draft.operationsCaption.trim() ? 'برای دسترسی‌پذیری، محتوای تصویر را شرح دهید.' :
    invalid({key:'operationsCaption',label:'توضیح تصویر',limit:160},draft.operationsCaption));
  const valid = !busy && !blocked && !uploading && !captionError && fields.every(f=>!invalid(f,draft[f.key]));
  const benefits = lines(role==='seller' ? draft.sellerBenefits : draft.supplierBenefits);
  const titleRequired = !draft.title.trim() && !!(lines(draft.sellerBenefits).length || lines(draft.supplierBenefits).length);
  const readiness = fields.map(field=>({key:field.key,label:field.label,ready:!!draft[field.key].trim() && !invalid(field,draft[field.key])}));
  const image = {key:'operationsImage' as const,label:'تصویر عملیات',ready:!!draft.operationsImage && !captionError};
  const checks = [...readiness,image];

  useEffect(()=>{
    if (!dirty && !uploading) return;
    function warn(event:BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty,uploading]);

  function update(next:Draft) {
    setDraft(next);
    setConfirmed(false);
    onChange(differs(next,latest));
  }

  function payload():CampaignContent {
    return {
      title:draft.title.trim(), supportPhone:normalizeDigits(draft.supportPhone.trim()),
      sellerBenefits:lines(draft.sellerBenefits), supplierBenefits:lines(draft.supplierBenefits),
      about:draft.about.trim(), supplierCommission:draft.supplierCommission.trim(),
      supplierSettlement:draft.supplierSettlement.trim(),
      operationsImage:draft.operationsImage,operationsCaption:draft.operationsCaption.trim(),
      privacyNotice:draft.privacyNotice.trim(),returnsPolicy:draft.returnsPolicy.trim(),
    };
  }

  async function chooseImage(file:File) {
    setUploadError('');
    setUploading(true);
    setConfirmed(false);
    onChange(true);
    try {
      const operationsImage = await uploadBannerImage(file);
      update({...draft,operationsImage,operationsCaption:''});
    } catch {
      setUploadError('بارگذاری انجام نشد. فایل JPG، PNG یا WebP تا ۵ مگابایت انتخاب و دوباره تلاش کنید.');
      onChange(dirty);
    } finally {
      setUploading(false);
    }
  }

  return <form id="campaign-editor" aria-busy={busy} className="space-y-5 rounded-xl border border-brand-border bg-white p-4 sm:p-6"
    onSubmit={event=>{
      event.preventDefault();
      if (valid && publishable && confirmed && !titleRequired) onPublish(payload());
    }}>
    <div className="space-y-2">
      <h3 className="font-bold">محتوای عمومی کمپین</h3>
      <p className="text-sm text-brand-deep">{savedDraft ? 'پیش‌نویس ذخیره‌شده' : 'ویرایش بر پایهٔ نسخهٔ عمومی'}{dirty ? ' · تغییرات ذخیره‌نشده' : ''}</p>
      <p className="text-sm leading-7 text-slate-700">فقط مزایایی را بنویسید که امکان ارائهٔ آن‌ها برای این دوره تأیید شده است. مزایای هر گروه در مهلت فعال و تا تکمیل سهمیهٔ همان گروه نمایش داده می‌شود.</p>
      <p className="text-sm leading-7 text-slate-700">برای حذف هر مورد، کادر آن را خالی بگذارید. معرفی، تلفن و شرایط همکاری مستقل از زمان کمپین هستند.</p>
    </div>
    <div className="grid gap-4 rounded-lg bg-brand-soft p-4 sm:grid-cols-2">
      {([true,false] as const).map(ready=><div key={String(ready)}>
        <h4 className="text-sm font-bold">{ready?'موارد آمادهٔ انتشار':'اطلاعات ناقص'}</h4>
        <ul className="mt-1 space-y-1 text-sm">
          {checks.filter(check=>Boolean(check.ready)===ready).map(({key,label})=><li key={key}>
            <a className="inline-flex min-h-11 items-center underline underline-offset-4" href={'#'+(key==='operationsImage'?'campaign-image':fieldId(key))}>{label}</a>
          </li>)}
          {!checks.some(check=>Boolean(check.ready)===ready) && <li className="mt-2 text-slate-600">موردی وجود ندارد.</li>}
        </ul>
      </div>)}
    </div>
    <section aria-labelledby="campaign-draft-preview" className="space-y-3 rounded-lg border border-brand-border p-4">
      <h4 className="font-bold" id="campaign-draft-preview">پیش‌نمایش محتوای پیش‌نویس</h4>
      <div className="flex flex-wrap gap-2">
        <label className="grid gap-1 text-sm">نقش
          <select className="min-h-11 rounded-md border border-brand-border px-2" value={role} onChange={event=>setRole(event.target.value as typeof role)}>
            <option value="seller">فروشنده</option><option value="supplier">تأمین‌کننده</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm">عرض نمایش
          <select className="min-h-11 rounded-md border border-brand-border px-2" value={device} onChange={event=>setDevice(event.target.value as typeof device)}>
            <option value="mobile">موبایل</option><option value="desktop">دسکتاپ</option>
          </select>
        </label>
      </div>
      <div dir="rtl" className={'mx-auto space-y-3 rounded-xl bg-brand-soft p-4 text-sm leading-7 [overflow-wrap:anywhere] '+(device==='mobile'?'max-w-[360px]':'w-full')}>
        <h5 className="text-base font-bold text-brand-deep">{draft.title.trim() || 'عنوان دوره هنوز وارد نشده است.'}</h5>
        {benefits.length>0 && <ul className="list-disc ps-5">{benefits.map((value,index)=><li key={index}>{value}</li>)}</ul>}
        {role==='supplier' && <p>{[draft.supplierCommission,draft.supplierSettlement].filter(Boolean).join(' · ')}</p>}
        {draft.about && <p>{draft.about}</p>}
        {draft.supportPhone && <p>پشتیبانی <bdi dir="ltr">{draft.supportPhone}</bdi></p>}
        {draft.operationsImage && draft.operationsCaption && <img className="max-h-40 rounded-lg object-contain" src={draft.operationsImage} alt={draft.operationsCaption}/>}
      </div>
    </section>
    <fieldset disabled={busy || blocked || uploading} className="grid min-w-0 gap-4 sm:grid-cols-2">
      <legend className="sr-only">ویرایش اطلاعات عمومی</legend>
      {fields.map(field=>{
        const {key,limit,label,list} = field;
        const id = fieldId(key);
        const problem = invalid(field,draft[key]);
        const props = {
          id, value:draft[key], 'aria-invalid':!!problem, 'aria-describedby':id+'-help',
          maxLength:list ? 6*(limit+1) : limit,
          className:'min-h-11 min-w-0 w-full rounded-lg border border-brand-border bg-white p-2 text-base font-normal focus-visible:outline-2 focus-visible:outline-brand-deep aria-invalid:border-rose-700',
          onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>update({...draft, [key]:e.target.value}),
        };
        return <div key={key} className={'grid min-w-0 content-start gap-1 text-sm '+(key==='about'?'sm:col-span-2':'')}>
          <label htmlFor={id} className="font-bold leading-6">{label}</label>
          {key === 'title' ? <input {...props}/> : key === 'supportPhone' ?
            <input {...props} type="tel" dir="ltr" autoComplete="off"/> : <textarea {...props} rows={list ? 4 : 3}/>}
          <span id={id+'-help'} className={'text-xs leading-6 '+(problem?'text-rose-800':'text-slate-600')}>
            {problem || (list ? 'هر مزیت در یک سطر، تا ۶ سطر و ۱۶۰ نویسه در هر سطر' : key==='supportPhone' ?
              'شماره برای همهٔ بازدیدکنندگان قابل مشاهده خواهد بود.' :
              draft[key].length.toLocaleString('fa-IR')+' از '+limit.toLocaleString('fa-IR')+' نویسه')}
          </span>
        </div>;
      })}
      <div className="grid min-w-0 gap-2 border-t border-brand-border pt-4 text-sm leading-7 sm:col-span-2">
        <label className="font-bold" htmlFor="campaign-image">عکس واقعی از انبار یا بسته‌بندی، اختیاری</label>
        <p id="campaign-image-help">از تصویر مجاز و بدون آدرس، برچسب مرسوله یا اطلاعات شخصی استفاده کنید. حداکثر حجم ۵ مگابایت است.</p>
        <div className="relative flex min-h-11 items-center justify-self-start rounded-lg border border-brand-border bg-brand-soft px-4 font-bold focus-within:outline-2 focus-within:outline-offset-2">
          <span aria-hidden="true">{draft.operationsImage ? 'تعویض عکس' : 'انتخاب عکس از دستگاه'}</span>
          <input id="campaign-image" type="file" aria-describedby="campaign-image-help" accept="image/png,image/jpeg,image/webp"
            aria-label={draft.operationsImage ? 'تعویض عکس انبار یا بسته‌بندی' : 'انتخاب عکس از دستگاه'}
            className="absolute inset-0 size-full min-w-0 cursor-pointer opacity-0"
            onChange={event=>{
              const image=event.currentTarget.files?.[0];
              event.currentTarget.value='';
              if(image) void chooseImage(image);
            }}/>
        </div>
        {uploading && <p role="status">در حال بارگذاری تصویر…</p>}
        {uploadError && <p role="alert" className="text-rose-800">{uploadError}</p>}
        {draft.operationsImage && <>
          <img className="max-h-52 rounded-lg object-contain" src={draft.operationsImage} alt="پیش‌نمایش تصویر ثبت‌شده"/>
          <label htmlFor="campaign-image-caption">توضیح تصویر، حداکثر ۱۶۰ نویسه</label>
          <input id="campaign-image-caption" required maxLength={160} aria-describedby={captionError?'campaign-image-error':undefined}
            value={draft.operationsCaption} onChange={event=>update({...draft, operationsCaption:event.target.value})}
            className="min-h-11 rounded-lg border border-brand-border p-2 text-base"/>
          {captionError && <p className="text-rose-800" id="campaign-image-error">{captionError}</p>}
          <button type="button" className="min-h-11 justify-self-start text-rose-800 underline" onClick={()=>{
            setUploadError('');
            update({...draft,operationsImage:'',operationsCaption:''});
          }}>حذف تصویر از صفحه</button>
        </>}
      </div>
      <label className="flex min-h-11 items-start gap-2 text-sm leading-7 sm:col-span-2">
        <input id="campaign-confirm" type="checkbox" className="mt-1 size-4 shrink-0 accent-brand-deep" checked={confirmed}
          onChange={event=>setConfirmed(event.target.checked)}/>
        درستی اطلاعات، مجوز نمایش عکس و شماره و ارائهٔ مزایای نوشته‌شده را برای انتشار عمومی تأیید می‌کنم.
      </label>
    </fieldset>
    {titleRequired && <p role="status" className="text-sm text-amber-900">پیش از انتشار مزایا، عنوان دوره را وارد کنید.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={!valid || !dirty} onClick={()=>{if (valid && dirty) onSave(payload());}}
        className="min-h-11 rounded-lg border border-brand-border px-5 text-sm font-bold text-brand-deep disabled:opacity-50">ذخیرهٔ پیش‌نویس</button>
      <button type="submit" disabled={!valid || !publishable || !confirmed || titleRequired} className="min-h-11 rounded-lg bg-brand-deep px-5 text-sm font-bold text-white disabled:opacity-50">
        {busy ? 'در حال ذخیره…':'ذخیره و انتشار محتوا'}
      </button>
      {dirty && <button type="button" disabled={busy || uploading} className="min-h-11 px-2 text-sm font-bold underline"
        onClick={()=>update(latest)}>لغو تغییرات</button>}
      {saved && <p role="status" className="text-sm font-bold text-emerald-800">{saved==='draft'?'پیش‌نویس ذخیره شد.':'محتوای کمپین منتشر شد.'}</p>}
    </div>
  </form>;
}
