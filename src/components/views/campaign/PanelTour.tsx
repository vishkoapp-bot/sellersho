import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Maximize2, X } from 'lucide-react';
import { record } from './acquisition';
import { useCampaign } from './CampaignNav';

const views = {
  seller:[
    ['catalog','انتخاب محصولات','کالاهای موجود رو ببین، انتخاب کن و بعد از بررسی در ویترین ذخیره کن.'],
    ['appearance','ظاهر فروشگاه','قالب رو انتخاب کن و پیش‌نمایش ویترین رو قبل از انتشار ببین.'],
    ['campaigns','کمپین فروش','برای محصولاتت تخفیف زمان‌دار بساز و بازهٔ اجرای اون رو مشخص کن.'],
    ['orders','سفارش و سود','در مثال چراغ مطالعه، مبلغ فروش، سود ناخالص و وضعیت ارسال رو کنار هم می‌بینی.'],
  ],
  supplier:[
    ['product','ثبت محصول','مشخصات و عکس‌ها رو در یک مسیر وارد کن و نتیجهٔ بازبینی رو ببین.'],
    ['inventory','قیمت و موجودی','قیمت عمده و موجودی هر تنوع رو برای انبار مبدأ بررسی کن.'],
    ['shipping','ارسال محموله','محمولهٔ انبار مرکزی رو آماده کن و برچسب کارتن رو بگیر.'],
  ],
};

export function PanelTour() {
  const {page} = useCampaign();
  const role = page === 'supplier'?'supplier':'seller';
  const tabs = views[role];
  const [selected,select] = useState(0);
  const [screen,setScreen] = useState<boolean>();
  const [preference,setPreference] = useState<boolean>();
  const mobile = preference ?? screen;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const query = matchMedia('(max-width:760px)');
    const resize = () => setScreen(query.matches);
    resize();
    query.addEventListener('change',resize);
    return ()=>query.removeEventListener('change',resize);
  },[]);
  const [failed,setFailed] = useState(false);
  const [id,title,description] = tabs[selected];
  const file = '/storefront/campaigns/panel-'+role+'-'+id;
  const src = file+(mobile?'-mobile':'')+'.webp';
  const alt = 'نمای '+title+' در پنل '+(role==='supplier'?'تأمین‌کننده':'فروشنده');
  function change(tab:number,phone?:boolean) {
    select(tab);
    if (phone!==undefined) setPreference(phone);
    setFailed(false);
    record('dashboard_demo_opened',role,tabs[tab][0]);
  }
  return <section className="panel-tour campaign-band" id="dashboard" aria-labelledby="panel-tour-title" tabIndex={-1}>
    <div className="partner-wrap">
      <div>
        <h2 id="panel-tour-title">{role === 'seller'?'همه‌چیز برای مدیریت کسب‌وکارت، در یک پنل':'از ثبت کالا تا ارسال محموله در پنل تأمین‌کننده'}</h2>
        <div className="tour-choices" data-audience={role} role="group" aria-label="امکانات پنل">
          {tabs.map(([slug,label],index)=><button type="button" key={slug} aria-controls="panel-example"
            onClick={()=>change(index)} aria-pressed={selected===index}>{label}<ArrowLeft size={18} aria-hidden="true"/></button>)}
        </div>
        <p aria-live="polite">{description}</p>
      </div>
      <figure id="panel-example">
        <figcaption>
          <div className="audience-tabs" role="group" aria-label="اندازهٔ پیش‌نمایش">
            <button type="button" aria-pressed={!mobile} onClick={()=>change(selected,false)}>دسکتاپ</button>
            <button type="button" aria-pressed={!!mobile} onClick={()=>change(selected,true)}>موبایل</button>
          </div>
          <span>پنل واقعی با دادهٔ آموزشی</span>
        </figcaption>
        <div className="tour-screen" data-mobile={mobile ?? "auto"}>
          {failed ? <p>تصویر پنل دریافت نشد. <button className="partner-link" onClick={()=>setFailed(false)}>تلاش دوباره</button></p> :
            <picture>
              {preference === undefined && <source media="(max-width:760px)" srcSet={file+'-mobile.webp'} width="780" height="1170"/>}
              <img alt={alt} src={src} decoding="async" loading="lazy" width={mobile?780:1280}
                height={mobile?1170:800} onError={()=>setFailed(true)}/>
            </picture>}
        </div>
        {!failed && <button type="button" className="tour-enlarge" aria-haspopup="dialog" aria-controls="panel-enlarged"
          onClick={()=>{dialog.current?.showModal();record('dashboard_demo_opened',role,id);}}>
          <Maximize2 size={16} aria-hidden="true"/> بزرگ‌نمایی تصویر
        </button>}
        <dialog id="panel-enlarged" className="panel-picture" ref={dialog} aria-label={alt}>
          <div><h3>{title}</h3>
            <button type="button" onClick={()=>dialog.current?.close()} aria-label="بستن تصویر پنل"><X aria-hidden="true" size={21}/></button>
          </div>
          <div tabIndex={0} role="region" aria-label="تصویر پنل در اندازهٔ بزرگ" data-phone={!!mobile}>
            <img loading="lazy" src={src} alt={alt} width={mobile?780:1280} height={mobile?1170:800}/>
          </div>
        </dialog>
      </figure>
    </div>
  </section>;
}
