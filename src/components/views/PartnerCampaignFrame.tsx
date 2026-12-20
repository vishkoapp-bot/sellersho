import React, { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowDown, Check, CircleDollarSign, Layers, PackageCheck, Store } from 'lucide-react';
import { partnerLink } from '../../utils/partnerLinks';
import { partnerArt, supplierSrcSet } from '../../seo/partnerPages';
import { SellerJourney } from './SellerJourney';
import { CampaignProgress, useLaunch } from './CampaignProgress';
import { observeSections, record } from './campaign/acquisition';
import { CampaignContext, CampaignHeader, CloseCampaign, Start, useCampaign } from './campaign/CampaignNav';
import { campaignVariant, heroVariants, supplierAction, type CampaignPage, type PartnerRole } from './campaign/campaignModel';
import { CampaignPricing } from './campaign/CampaignPricing';
import { Comparison, Operations, SupplierTerms, SupplyInvite } from './campaign/Operations';
import { PartnerQuestions } from './campaign/PartnerQuestions';
import { GuideRequest } from './campaign/GuideRequest';
import { PanelTour } from './campaign/PanelTour';

function Hero() {
  const {page,covered} = useCampaign();
  const supplier = page==='supplier';
  const headline = supplier ? ['محصولاتت رو از طریق','فروشگاه‌های بیشتری بفروش'] :
    page==='seller' ? ['فروشگاه اینترنتی بساز،','بدون خرید اولیه'] : heroVariants[campaignVariant];
  const benefits = supplier ? ['تعیین قیمت عمده','مدیریت موجودی و سفارش'] :
    ['بدون نیاز به انبار','طرح پایه رایگان'];
  return <section className="partner-cover">
    <div className="partner-wrap partner-hero">
      <div className="partner-copy">
        <h1>{headline.map((line,i)=><React.Fragment key={line}>{i!==0 && ' '}<span>{line}</span></React.Fragment>)}</h1>
        <p>{supplier ? 'هر کالا رو یک‌بار ثبت کن تا فروشنده‌های سلرشو بتونن اون رو به ویترین خودشون اضافه کنن.' :
          <><span>کالا انتخاب کن، سودت رو تعیین کن و بفروش.</span>{' '}
            <span>ارسال رو به تأمین‌کننده یا انبار سلرشو بسپار.</span></>}</p>
        <div className="partner-actions">
          <Start at="hero" role={supplier?'supplier':'seller'}/>
          {page==='general' ? <Start at="hero" role="supplier" secondary>{supplierAction}</Start> :
            <a className="partner-link" href={supplier?'#terms':'#plans'} onClick={()=>record('secondary_cta_click',page,'hero')}>
              {supplier?'مشاهده شرایط همکاری':'هزینهٔ شروع'}</a>}
        </div>
        <ul className="partner-perks">{benefits.map(item=><li key={item}><Check size={16} aria-hidden="true"/>{item}</li>)}</ul>
      </div>
      {supplier ? <picture>
        <source type="image/avif" srcSet={supplierSrcSet} sizes={partnerArt.sizes}/>
        <img className="partner-art" {...partnerArt} width="1536" height="1024" fetchPriority="high"/>
      </picture> :
        <SellerJourney covered={covered}/>}
    </div>
  </section>;
}

const steps = {
  seller:[
    ['فروشگاهت رو بساز','با شماره موبایلت وارد شو. نام و نشانی اینترنتی فروشگاهت رو انتخاب کن.'],
    ['محصولاتت رو انتخاب کن','از بین کالاهای تأییدشده انتخاب کن و به ویترینت اضافه کن.'],
    ['سودت رو مشخص کن','درصد سود مجاز رو انتخاب کن و لینک محصول رو به مشتری‌هات بده.'],
    ['فروش رو پیگیری کن','تأمین‌کننده یا انبار مرکزی سفارش رو می‌فرسته. بعد از طی مراحل تسویه، سهمت قابل برداشته.'],
  ],
  supplier:[
    ['شرایط رو بررسی کن','برای همکاری رسمی، نام کسب‌وکار و شمارهٔ مدیر رو وارد کن و متن قرارداد رو بخون.'],
    ['اولین کالا رو ثبت کن','تصاویر، مشخصات و تنوع‌ها رو اضافه کن. موجودی هر انبار و قیمت عمده رو وارد کن.'],
    ['نتیجهٔ بازبینی رو ببین','بعد از تأیید و انتشار، فروشنده‌ها می‌تونن کالای موجودت رو در ویترینشون بذارن.'],
    ['سفارش‌ها رو مدیریت کن','وضعیت سفارش‌های هر مبدأ و مبلغ قابل برداشت رو در پنلت پیگیری کن.'],
  ],
};
const stepIcons = [Store, Layers, CircleDollarSign, PackageCheck];

const sellerRoute = [
  ['catalog','کالای اولت رو پیدا کن','کالاها رو بر اساس دسته ببین و یکیشون رو در ویترین امتحان کن.'],
  ['profit','قیمت فروش رو حساب کن','درصد سود رو تغییر بده و نتیجه رو با یک مثال ببین.'],
  ['plans','هزینه‌ها رو ببین','سقف طرح پایه رو با نیاز فروشگاهت مقایسه کن.'],
  ['dashboard','داخل پنل رو ببین','با انتخاب کالا، چیدن ویترین و معرفی محصول آشنا شو.'],
];

function SellerRoute() {
  return <section className="partner-wrap seller-route" id="seller-route" aria-labelledby="partner-choose" data-observe="how_it_works_viewed">
    <h2 id="partner-choose" tabIndex={-1}>قبل از ساخت فروشگاه، از اینجا شروع کن</h2>
    <ol>{sellerRoute.map(([target,label,description],index)=><li key={target}>
      <a href={'#'+target}>
        <span aria-hidden="true">{'۱۲۳۴'[index]}</span><strong>{label}</strong><ArrowDown size={16} aria-hidden="true"/>
        <small>{description}</small>
      </a>
    </li>)}</ol>
  </section>;
}

function Steps() {
  const {page,search} = useCampaign();
  const [role,setRole] = useState<PartnerRole>(page==='supplier'?'supplier':'seller');
  const choices = page==='general' ? (['seller','supplier'] as const) : [role];
  return <section className="partner-wrap campaign-band partner-guide" data-observe="how_it_works_viewed" aria-labelledby="partner-choose">
    <div className="partner-heading">
      <h2 id="partner-choose" tabIndex={-1}>{role==='seller'?'از انتخاب محصول تا اولین فروش، چطور پیش می‌ری؟':'از معرفی محصول تا اولین سفارش'}</h2>
      {page==='general' && <div className="partner-switch" role="radiogroup" aria-label="مراحل همکاری">
        {choices.map(key=><label key={key}>
          <input type="radio" name="partner-role" value={key} aria-controls={'guide-'+key}
            checked={role===key} onChange={()=>{setRole(key);record('role_selected',key,'steps');}}/>
          <span>{key==='seller'?'فروشنده‌ام':'محصول دارم'}</span>
        </label>)}
      </div>}
    </div>
    {choices.map(key=><div key={key} id={'guide-'+key} hidden={key!==role}>
      <ol className="partner-steps">
        {steps[key].map(([title,description],i)=>{
          const Icon = key==='supplier' && i===2 ? PackageCheck : stepIcons[i];
          return <li key={title}>
            <div className="step-index" aria-hidden="true"><Icon size={20}/>{'۱۲۳۴'[i]}</div>
            <div><h3>{title}</h3><p>{description}</p></div>
          </li>;
        })}
      </ol>
      <div className="steps-end">
        <Start role={key} at="steps"/>
        {page==='general' && <a className="partner-link" href={partnerLink(key==='seller'?'/become-seller':'/become-supplier#terms',search)}>
          {key==='seller'?'جزئیات ساخت فروشگاه':'شرایط عرضهٔ کالا'}</a>}
      </div>
    </div>)}
  </section>;
}

type Props = {
  page?:CampaignPage;
  roles?:readonly string[];
  search?:string;
  onBack?:()=>void;
  start?:()=>void;
  covered?:boolean;
  plans?:ReactNode;
  registration?:ReactNode;
  min?:number;max?:number;
  referral?:number|null;
};

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// Pure public shell for the build-time HTML too. Keep account, tariff and
// registration controls outside of static markup and out of tenant routes.
export function JoinContent({page='general', roles, search='', onBack, start, covered, plans, registration, min, max, referral}:Props) {
  const main = useRef<HTMLElement>(null);
  const interactive = useSyncExternalStore(subscribe, client, server);
  const launch = useLaunch();
  const content = launch.data?.content;
  useEffect(()=>{
    record('landing_view',page);
  },[page]);
  // A campaign impression requires a visible, published benefit. Resolve
  // the observer again when the initial request, retry or refresh finishes.
  useEffect(()=>{
    if (main.current) return observeSections(main.current,page);
  },[page,launch.data]);
  useEffect(()=>{
    const id = location.hash.slice(1);
    if (!id || ['start','supplier-form','plans'].includes(id)) return;
    const target = document.getElementById(id);
    if (!main.current?.contains(target) || !target) return;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start',behavior:'instant'});
  },[page]);
  return <CampaignContext.Provider value={{page,roles:interactive?roles:undefined,search:interactive?search:'',onBack,start,covered}}>
    <div dir="rtl" className="partner-campaign" data-audience={page} id="partner-top" tabIndex={-1}>
      <CampaignHeader interactive={interactive}/>
      <main ref={main} id="main-content" tabIndex={-1}>
        <Hero/>
        {page==='seller' ? <SellerRoute/> : <Steps/>}
        {page==='supplier' ? <SupplierTerms content={content}/> : <CampaignPricing min={interactive?min:undefined} max={interactive?max:undefined}/>}
        {page==='seller' && (interactive ? plans : <section id="plans" className="partner-wrap campaign-band"><h2>هزینهٔ راه‌اندازی فروشگاه</h2><p>ساخت اولین فروشگاه با طرح پایه رایگانه.</p></section>)}
        <PanelTour/>
        {page==='general' && <><Comparison/><SupplyInvite/></>}
        {page==='seller' && <details className="seller-compare">
          <summary className="partner-wrap">این روش چه فرقی با فروش سنتی داره؟</summary>
          <Comparison/>
        </details>}
        <Operations content={content}/>
        <div id="offer-zone"><CampaignProgress launch={launch}/></div>
        {page==='supplier' && (interactive ? registration : <section id="supplier-form" className="partner-wrap campaign-band"><h2>ثبت‌نام تأمین‌کننده</h2><p>برای ثبت‌نام رسمی، قرارداد تأییدشده رو بخون و شمارهٔ موبایلت رو تأیید کن.</p></section>)}
        <GuideRequest interactive={interactive}/>
        <PartnerQuestions content={content} referral={interactive?referral:undefined}/>
      </main>
      <CloseCampaign/>
    </div>
  </CampaignContext.Provider>;
}
