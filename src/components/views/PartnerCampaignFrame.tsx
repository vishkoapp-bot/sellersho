import React, { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowDown, Check, CircleDollarSign, Layers, Link2, PackageCheck, Store, Truck } from 'lucide-react';
import { partnerArt, supplierSrcSet } from '../../seo/partnerPages';
import { partnerLink } from '../../utils/partnerLinks';
import { SellerJourney } from './SellerJourney';
import { CampaignProgress, useLaunch } from './CampaignProgress';
import { observeSections, record } from './campaign/acquisition';
import { CampaignContext, CampaignHeader, CloseCampaign, Start, SupplierIntroLink, useCampaign } from './campaign/CampaignNav';
import { campaignVariant, heroVariants, supplierAction, type CampaignPage, type PartnerRole } from './campaign/campaignModel';
import { CampaignPricing } from './campaign/CampaignPricing';
import { Comparison, Operations, SupplierTerms, SupplyInvite, supplierReach } from './campaign/Operations';
import { PartnerQuestions } from './campaign/PartnerQuestions';
import { GuideRequest } from './campaign/GuideRequest';
import { PanelTour } from './campaign/PanelTour';
import { usePartnerOffers } from './usePartnerOffers';

function Hero({activeBenefit, quota}:{activeBenefit?:string; quota?:number | null}) {
  const {page,covered} = useCampaign();
  const supplier = page==='supplier';
  const headline = supplier ? ['محصولاتت رو به','فروشگاه‌های بیشتری برسون'] :
    page==='seller' ? ['فروشگاه خودت رو بساز،','بدون خرید اولیهٔ کالا'] : heroVariants[campaignVariant];
  const benefits = supplier ? ['تعیین قیمت عمده','مدیریت موجودی و سفارش'] :
    ['بدون خرید موجودی','بدون نیاز به انبار'];
  const hasQuota = quota != null && quota > 0;
  return <section className="partner-cover">
    <div className="partner-wrap partner-hero">
      <div className="partner-copy">
        <h1>{headline.map((line,i)=><React.Fragment key={line}>{i!==0 && ' '}<span>{line}</span></React.Fragment>)}</h1>
        <p>{supplier ? supplierReach :
          <>کالا رو از کاتالوگ انتخاب کن، سودت رو تعیین کن و لینک بده. جذب مشتری با توئه. ارسال با تأمین‌کننده یا انبار سلرشو.</>}</p>
        <div className="partner-actions">
          <Start at="hero" role={supplier?'supplier':'seller'}>{supplier?'ساخت حساب تأمین‌کننده':hasQuota?'فروشگاهم رو رایگان بسازم':'فروشگاهم رو بسازم'}</Start>
          {page==='general' ? <a className="partner-link" href="#partner-choose">ببینم چطور کار می‌کنه</a> :
            <a className="partner-link" href={supplier?'#terms':'#plans'} onClick={()=>record('secondary_cta_click',page,'hero')}>
              {supplier ? 'بررسی هزینه‌ها و شرایط همکاری' : 'امکانات طرح رایگان'}</a>}
        </div>
        {!supplier && <p className="hero-plan-note">{hasQuota
          ? <>اولین فروشگاه رایگان، تا {quota.toLocaleString('fa-IR')} کالا</>
          : 'شروع با تأیید شمارهٔ موبایل'}</p>}
        <ul className="partner-perks">{benefits.map(item=><li key={item}><Check size={16} aria-hidden="true"/>{item}</li>)}</ul>
        {(page==='general' || activeBenefit) && <div className="hero-links">
          {page==='general' && <SupplierIntroLink at="hero">{supplierAction}</SupplierIntroLink>}
          {activeBenefit && <a className="partner-link hero-offer" href="#offer-zone"
            onClick={()=>record('campaign_cta_clicked',supplier?'supplier':'seller','hero')}>{activeBenefit}</a>}
        </div>}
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
    ['فروشگاهت رو بساز','با موبایلت وارد شو و اسم فروشگاهت رو انتخاب کن.'],
    ['محصول انتخاب کن','از کالاهای موجود کاتالوگ، ویترینت رو بچین.'],
    ['سودت رو تعیین کن','قیمت نهایی رو با درصد انتخابی توی پنل بررسی کن.'],
    ['لینک رو به مشتری بده','ویترینت رو به مشتری معرفی کن تا از همون‌جا سفارش بده.'],
    ['ارسال و تسویه رو پیگیری کن','وضعیت سفارش و مبلغ قابل برداشت رو در پنل ببین.'],
  ],
  supplier:[
    ['درخواست بده','نام کسب‌وکار و شمارهٔ مدیر رو وارد کن.'],
    ['کالا رو ثبت کن','عکس، مشخصات، قیمت عمده و موجودی هر تنوع رو بده.'],
    ['نتیجهٔ بررسی رو ببین','بعد از تأیید، کالا در دسترس فروشنده‌ها قرار می‌گیره.'],
    ['سفارش‌ها رو پیگیری کن','سفارش هر انبار و سهمت از فروش رو در پنل ببین.'],
  ],
};
const stepIcons = {seller:[Store, Layers, CircleDollarSign, Link2, PackageCheck], supplier:[Store, Layers, PackageCheck, Truck]};

const sellerRoute = [
  ['catalog','انتخاب کالا'],
  ['profit','محاسبهٔ سود'],
  ['plans','طرح رایگان'],
  ['dashboard','دیدن پنل'],
];

function SellerRoute() {
  return <section className="partner-wrap seller-route" id="seller-route" aria-labelledby="partner-choose" data-observe="how_it_works_viewed">
    <h2 id="partner-choose" tabIndex={-1}>قبل از شروع</h2>
    <ol>{sellerRoute.map(([target,label])=><li key={target}>
      <a href={'#'+target}>
        <strong>{label}</strong><ArrowDown size={16} aria-hidden="true"/>
      </a>
    </li>)}</ol>
  </section>;
}

function Steps() {
  const {page,search} = useCampaign();
  const role:PartnerRole = page==='supplier'?'supplier':'seller';
  const titleId = page==='seller'?'seller-steps':'partner-choose';
  return <section className="partner-wrap campaign-band partner-guide" data-audience={role} data-observe="how_it_works_viewed" aria-labelledby={titleId}>
    <div className="partner-heading">
      <h2 id={titleId} tabIndex={-1}>{role==='seller'?'تا اولین فروش':'از ثبت کالا تا اولین سفارش'}</h2>
      {page==='general' && <SupplierIntroLink at="steps">محصول دارم</SupplierIntroLink>}
    </div>
    <div id={'guide-'+role}>
      <ol className="partner-steps">
        {steps[role].map(([title,description],i)=>{
          const Icon = stepIcons[role][i];
          return <li key={title}>
            <div className="step-index" aria-hidden="true"><Icon size={20}/></div>
            <div><h3>{title}</h3><p>{description}</p></div>
          </li>;
        })}
      </ol>
      {page==='general' && <div className="steps-end">
        <Start role="seller" at="steps"/>
        <a className="partner-link" href={partnerLink('/become-seller',search)}>جزئیات ساخت فروشگاه</a>
      </div>}
      {role==='supplier' && <div className="steps-end"><a className="partner-link" href="#guide-request">راهنمای همکاری رو می‌خوام</a></div>}
    </div>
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
  trialQuota?:number|null;
};

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// Pure public shell for the build-time HTML too. Keep account, tariff and
// registration controls outside of static markup and out of tenant routes.
export function JoinContent({page='general', roles, search='', onBack, start, covered, plans, registration, min, max, referral, trialQuota}:Props) {
  const main = useRef<HTMLElement>(null);
  const interactive = useSyncExternalStore(subscribe, client, server);
  const launch = useLaunch();
  const { offer } = usePartnerOffers(page!=='general');
  const content = launch.data?.content;
  const activeBenefit = page==='supplier'
    ? launch.data?.supplierState==='active' ? content?.supplierBenefits[0] : undefined
    : launch.data?.sellerState==='active' ? content?.sellerBenefits[0] : undefined;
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
        <Hero activeBenefit={activeBenefit} quota={page==='seller'?trialQuota:offer?.quota}/>
        {page==='seller' && <SellerRoute/>}
        <Steps/>
        {page==='supplier' ? <SupplierTerms content={content}/> : <CampaignPricing min={interactive?min:undefined} max={interactive?max:undefined}/>}
        {page==='seller' && (interactive ? plans : <section id="plans" className="partner-wrap campaign-band"><h2>ساخت رایگان فروشگاه</h2><p>ساخت اولین فروشگاه با طرح پایه رایگانه.</p></section>)}
        <PanelTour/>
        {page!=='supplier' && <Comparison/>}
        {page==='general' && <SupplyInvite/>}
        <Operations content={content}/>
        <div id="offer-zone"><CampaignProgress launch={launch}/></div>
        {page==='supplier' && (interactive ? registration : <section id="supplier-form" className="partner-wrap campaign-band"><h2>ثبت‌نام تأمین‌کننده</h2><p>برای ثبت‌نام رسمی، قرارداد تأییدشده رو بخون و شمارهٔ موبایلت رو تأیید کن.</p></section>)}
        <GuideRequest interactive={interactive}/>
        <PartnerQuestions content={content} referral={interactive?referral:undefined}/>
      </main>
      <CloseCampaign content={content}/>
    </div>
  </CampaignContext.Provider>;
}
