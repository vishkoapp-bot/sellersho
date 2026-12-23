import React, { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowDown } from 'lucide-react';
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

function Hero({quota}:{quota?:number | null}) {
  const {page,covered} = useCampaign();
  const supplier = page==='supplier';
  const headline = supplier ? ['محصولاتت رو به','فروشگاه‌های بیشتری برسون'] :
    page==='seller' ? ['فروشگاه خودت رو بساز،','بدون خرید اولیهٔ کالا'] : heroVariants[campaignVariant];
  const hasQuota = quota != null && quota > 0;
  return <section className="partner-cover">
    <div className="partner-wrap partner-hero">
      <div className="partner-copy">
        <h1>{headline.map((line,i)=><React.Fragment key={line}>{i!==0 && ' '}<span>{line}</span></React.Fragment>)}</h1>
        <p>{supplier ? supplierReach :
          <>{page==='seller'?'چیدن ویترین':'انتخاب کالا'}، تعیین سود و جذب مشتری با توئه. <span>ارسال با تأمین‌کننده یا انبار سلرشو.</span></>}</p>
        <div className="partner-actions">
          <Start at="hero" role={supplier?'supplier':'seller'}>{supplier?'ثبت‌نام تأمین‌کننده':hasQuota?'ساخت فروشگاه رایگان':'ساخت فروشگاه'}</Start>
          {page==='general' ? <SupplierIntroLink at="hero">{supplierAction}</SupplierIntroLink> :
            <a className="partner-link" href={supplier?'#terms':'#profit'} onClick={()=>record('secondary_cta_click',page,'hero')}>
              {supplier ? 'شرایط همکاری' : 'محاسبهٔ سود'}<ArrowDown aria-hidden="true" size={16}/></a>}
        </div>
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
  general: [
    ['فروشگاهت رو بساز', 'شمارهٔ موبایل و نام فروشگاهت رو وارد کن.'],
    ['ویترینت رو بچین', 'از کاتالوگ کالا انتخاب کن و سودت رو تعیین کن.'],
    ['فروشگاهت رو معرفی کن', 'لینک خرید رو به مشتری‌هات بده.'],
  ],
  seller: [
    ['انتخاب کالا', 'از کاتالوگ برای ویترینت کالا بردار.', 'catalog'],
    ['تعیین قیمت', 'درصد سود رو تغییر بده و قیمت رو ببین.', 'profit'],
    ['پیگیری سفارش', 'ارسال و تسویه رو از پنلت دنبال کن.', 'dashboard'],
  ],
  supplier: [
    ['ثبت‌نام', 'نام کسب‌وکار و موبایل مدیر رو وارد کن.'],
    ['معرفی کالا', 'عکس، قیمت عمده و موجودی رو وارد کن.'],
    ['عرضه در فروشگاه‌ها', 'فروشنده‌ها از بین کالاهای تأییدشده انتخاب می‌کنن.'],
  ],
} as const;

function Steps() {
  const {page,search} = useCampaign();
  const role:PartnerRole = page==='supplier'?'supplier':'seller';
  const titleId = page==='seller'?'seller-steps':'partner-choose';
  const title = page==='supplier'?'چطور تأمین‌کننده بشم؟':page==='seller'?'از انتخاب کالا تا تسویه':'چطور فروش رو شروع کنم؟';
  return <section className="partner-wrap campaign-band partner-guide" data-audience={role}
    data-observe="how_it_works_viewed" aria-labelledby={titleId}>
    <h2 id={titleId} tabIndex={-1}>{title}</h2>
    <div id={'guide-'+role}>
      <ol className="partner-steps" id={page==='seller'?'seller-route':undefined}>
        {steps[page].map(([label,description,target],i)=>
          <li key={label}>
            <span className="step-index" aria-hidden="true">{(i+1).toLocaleString('fa-IR')}</span>
            <div>
              <h3>{target ? <a href={'#'+target}>{label}<ArrowDown size={16} aria-hidden="true"/></a> : label}</h3>
              <p>{description}</p>
            </div>
          </li>)}
      </ol>
      {page==='general' && <div className="steps-end">
        <Start role="seller" at="steps"/>
        <a className="partner-link" href={partnerLink('/become-seller',search)}>راهنمای فروشنده</a>
      </div>}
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
  useEffect(()=>{
    record('landing_view',page);
  },[page]);
  // A campaign impression requires a visible, published benefit. Resolve
  // the observer again when the initial request, retry or refresh finishes.
  useEffect(()=>{
    if (main.current) return observeSections(main.current,page);
  },[page,launch.data]);
  useEffect(()=>{
    const followSection = () => {
      const id = location.hash.slice(1);
      if (!id || ['start','supplier-form','plans'].includes(id)) return;
      const target = document.getElementById(id);
      if (!target || !main.current?.contains(target)) return;
      if (target instanceof HTMLDetailsElement) {
        target.open = true;
        target.querySelector('summary')?.focus({preventScroll:true});
      } else target.focus({preventScroll:true});
      target.scrollIntoView({block:'start',behavior:'instant'});
    };
    followSection();
    window.addEventListener('hashchange',followSection);
    // A second visit to the same fragment should reopen a manually closed example or guide.
    const root = main.current;
    const clearClosedSection = ({target}:Event) => {
      if (target instanceof HTMLDetailsElement && !target.open && target.id && location.hash === '#'+target.id) {
        history.replaceState(history.state,'',location.pathname+location.search);
      }
    };
    root?.addEventListener('toggle',clearClosedSection,true);
    return () => {
      window.removeEventListener('hashchange',followSection);
      root?.removeEventListener('toggle',clearClosedSection,true);
    };
  },[page]);
  return <CampaignContext.Provider value={{page,roles:interactive?roles:undefined,search:interactive?search:'',onBack,start,covered}}>
    <div dir="rtl" className="partner-campaign" data-audience={page} id="partner-top" tabIndex={-1}>
      <CampaignHeader interactive={interactive}/>
      <main ref={main} id="main-content" tabIndex={-1}>
        <Hero quota={page==='seller'?trialQuota:offer?.quota}/>
        <Steps/>
        {page==='general' && <SupplyInvite/>}
        {page==='supplier' ? <SupplierTerms content={content}/> : <CampaignPricing min={interactive?min:undefined} max={interactive?max:undefined}/>}
        {page==='seller' && (interactive ? plans : <section id="plans" className="partner-wrap campaign-band"><div><h2>طرح رایگان فروشگاه</h2><p>ساخت اولین فروشگاه با طرح پایه رایگانه.</p></div></section>)}
        <PanelTour/>
        {page!=='supplier' && <><Operations content={content}/><Comparison/></>}
        <div id="offer-zone"><CampaignProgress launch={launch}/></div>
        {page==='supplier' && (interactive ? registration : <section id="supplier-form" className="partner-wrap campaign-band"><h2>ثبت‌نام تأمین‌کننده</h2><p>برای ثبت‌نام رسمی، قرارداد تأییدشده رو بخون و شمارهٔ موبایلت رو تأیید کن.</p></section>)}
        <GuideRequest interactive={interactive}/>
        <PartnerQuestions content={content} referral={interactive?referral:undefined}/>
      </main>
      <CloseCampaign content={content}/>
    </div>
  </CampaignContext.Provider>;
}
