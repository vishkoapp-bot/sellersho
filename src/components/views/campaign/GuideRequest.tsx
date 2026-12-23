import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, BookOpen, ChevronDown, Download, Phone } from 'lucide-react';
import { ApiError } from '../../../services/apiClient';
import { campaignMobile, supplierName, type PartnerRole } from './campaignModel';
import { record, requestGuide } from './acquisition';
import { Start, useCampaign } from './CampaignNav';

const guide = {
  seller:[
    'با شمارهٔ موبایلت وارد شو. برای فروشگاه نام و نشانی انتخاب کن و شرایط همکاری رو قبل از تأیید بخون.',
    'در کاتالوگ سراغ محصولی برو که می‌تونی کاربردش رو توضیح بدی. موجودی و قیمت پایه رو بررسی و انتخابت رو ذخیره کن.',
    'درصد سود مجاز رو تنظیم کن. قیمت نهایی مشتری و هزینهٔ معرفی محصول رو کنار هم ببین.',
    'ویترین رو در موبایل باز کن. لینک محصول رو همراه توضیح کاربردش برای مخاطبی که بهش نیاز داره بفرست.',
    'سفارش ثبت‌شده رو از پنل پیگیری کن. بعد از تحویل و پایان دورهٔ نگهداری وجه، مبلغ قابل برداشت رو در بخش مالی ببین.',
  ],
  supplier:[
    'نام کسب‌وکار، شمارهٔ مدیر و اطلاعات انبار مبدأ رو آماده کن. قبل از ثبت‌نام، نسخهٔ رسمی قرارداد رو بخون.',
    'برای هر محصول، تصویر اصلی، نام دقیق، ویژگی‌ها، وزن و ابعاد بسته رو آماده کن.',
    'برای هر تنوع، قیمت عمده، انبار مبدأ و موجودی واقعی رو مشخص کن و پیشنهاد رو برای بازبینی بفرست.',
    'نتیجهٔ بازبینی رو در پنل ببین. بعد از تأیید و انتشار، فروشنده‌ها می‌تونن محصولت رو انتخاب کنن.',
    'سفارش‌های هر انبار رو به‌موقع بررسی کن. برای ارسال مستقیم به مجوز نیاز داری. وضعیت مطالبات و درخواست تسویه هم در بخش مالیه.',
  ],
};
const intro = { seller:'راهنمای شروع فروش با سلرشو',supplier:'راهنمای عرضهٔ محصول در سلرشو' };

function PublicGuide({role}: {role:PartnerRole}) {
  const download = () => {
    const content = [intro[role], ...guide[role].map((item,i)=>'۱۲۳۴۵'[i]+' ـ '+item),
      'https://sellersho.com/become-'+role].join('\r\n\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF',content],{type:'text/plain;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sellersho-'+role+'.txt';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  };
  return <details id="guide-public">
    <summary><BookOpen size={19} aria-hidden="true"/>{intro[role]}<ChevronDown size={17} aria-hidden="true"/></summary>
    <ol>{guide[role].map(item=><li key={item}>{item}</li>)}</ol>
    <div className="guide-buttons">
      <button type="button" className="partner-link" onClick={download}><Download aria-hidden="true" size={17}/>دانلود راهنما</button>
      <Start at="guide" role={role}/>
    </div>
  </details>;
}

export function GuideRequest({interactive}:{interactive:boolean}) {
  const {page} = useCampaign();
  const [role,setRole] = useState<PartnerRole>(page === 'supplier' ? 'supplier':'seller');
  const supplier = role === 'supplier';
  const [company,setCompany] = useState('');
  const [mobile,setMobile] = useState('');
  const [consent,setConsent] = useState(false);
  const [busy,setBusy] = useState(false);
  const [done,setDone] = useState<PartnerRole>();
  const [problem,setProblem] = useState<{field?:string;text:string}>();
  const [cooldown,setCooldown] = useState(0);
  const submitting = useRef(false);
  const confirmation = useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if (done) confirmation.current?.focus();},[done]);
  useEffect(()=>{
    if (!cooldown) return;
    const timer = window.setTimeout(()=>setCooldown(n => Math.max(0,n-1)),1000);
    return ()=>window.clearTimeout(timer);
  },[cooldown]);
  function invalid(field:string,text:string) {
    setProblem({field,text});
    document.getElementById(field)?.focus();
  }
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!interactive || busy || cooldown || submitting.current) return;
    const number = campaignMobile(mobile);
    const name = supplierName(company);
    if (supplier && !name) return invalid('lead-business','نام برند یا کسب‌وکارت رو با ۲ تا ۱۰۰ حرف و بدون لینک وارد کن.');
    if (!number) return invalid('lead-number','یک شماره موبایل معتبر وارد کن. مثلاً ۰۹۱۲۳۴۵۶۷۸۹');
    if (!consent) return invalid('lead-permission','برای پیگیری درخواستت، اجازهٔ تماس رو تأیید کن.');
    const website = String(new FormData(e.currentTarget).get('website')||'');
    submitting.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      await requestGuide(role,number,name || '',consent,website);
      setDone(role);
      setCompany('');
      setMobile('');
      setConsent(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status===429) {
        setProblem({text:'درخواست‌های زیادی فرستاده شده. کمی بعد دوباره تلاش کن.'});
        setCooldown(60);
      } else if (cause instanceof ApiError && cause.status===400) {
        setProblem({text:'شماره و نام کسب‌وکارت رو بررسی کن و دوباره تلاش کن.'});
      } else setProblem({text:'دریافت درخواست تأیید نشد. اتصال اینترنت رو بررسی کن و دوباره تلاش کن.'});
    } finally { submitting.current = false; setBusy(false); }
  }
  const fieldStatus = (id:string) => ({
    'aria-invalid':problem?.field===id,'aria-describedby':problem?.field===id ? 'lead-error' : undefined,
  });
  return <section id="guide-request" tabIndex={-1} aria-labelledby="guide-title" className="partner-wrap campaign-band guide-request">
    <div>
      <h2 id="guide-title">راهنما و درخواست تماس</h2>
      {page === 'general' && <div className="audience-tabs" role="group" aria-label="نوع راهنما">
        {(['seller','supplier'] as const).map(key=><button key={key} type="button" aria-pressed={key===role}
          disabled={!interactive || busy} onClick={()=>{
            if (role===key) return;
            setRole(key);
            setConsent(false);
            setProblem(undefined);
            setDone(undefined);
            record('role_selected',key,'guide');
          }}>
          {key==='seller'?'فروشنده‌ها':'تأمین‌کننده‌ها'}</button>)}
      </div>}
    </div>
    <div className="guide-options">
      <PublicGuide role={role}/>
      {done ? <div id="guide-delivered">
        <h3 ref={confirmation} tabIndex={-1}>درخواست تماست ثبت شد.</h3>
        <p>سلرشو می‌تونه برای پیگیری همین درخواست باهات تماس بگیره.</p>
      </div> : <details id="guide-contact">
        <summary><Phone size={19} aria-hidden="true"/>درخواست تماس با من<ChevronDown size={17} aria-hidden="true"/></summary>
        <form method="post" noValidate onSubmit={submit} aria-busy={busy} onFocus={()=>record('lead_form_started',role,'guide')}>
          <p className="guide-note">این درخواست باعث ساخت حساب یا پذیرش قرارداد نمی‌شه.</p>
          <fieldset disabled={!interactive || busy}>
            <legend className="sr-only">درخواست تماس</legend>
            {supplier && <label htmlFor="lead-business">نام برند یا کسب‌وکار
              <input type="text" id="lead-business" name="businessName" autoComplete="organization" required maxLength={100}
                value={company} {...fieldStatus('lead-business')} onChange={e=>{setCompany(e.target.value);setProblem(undefined);}}/>
            </label>}
            <label htmlFor="lead-number">شماره موبایل
              <input id="lead-number" name="leadMobile" dir="ltr" type="tel" required inputMode="tel" autoComplete="tel"
                placeholder="0912 345 6789…" value={mobile} maxLength={22} {...fieldStatus('lead-number')}
                onChange={e=>{setMobile(e.target.value);setProblem(undefined);}}/>
            </label>
            <input type="text" name="website" autoComplete="off" aria-hidden="true" tabIndex={-1} className="lead-trap"/>
            <label className="lead-consent">
              <input id="lead-permission" name="contactPermission" type="checkbox" required checked={consent} {...fieldStatus('lead-permission')}
                onChange={e=>{setConsent(e.target.checked);setProblem(undefined);}}/>
              برای همین درخواست، اجازهٔ تماس تلفنی و ارسال پیامک تأیید به سلرشو می‌دم.
            </label>
            {problem && <p id="lead-error" role="alert">{problem.text}</p>}
            <button className="partner-cta" type="submit" disabled={busy || cooldown>0}>
              {busy ? 'در حال ارسال…' : cooldown ? 'تلاش دوباره تا '+cooldown.toLocaleString('fa-IR')+' ثانیهٔ دیگر' :
                'ثبت درخواست تماس'}<ArrowLeft aria-hidden="true" size={18}/>
            </button>
          </fieldset>
        </form>
      </details>}
    </div>
  </section>;
}
