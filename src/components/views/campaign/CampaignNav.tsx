import { PlatformLogo } from '../../common/PlatformLogo';
import React, { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, Menu, X } from 'lucide-react';
import { WorkspaceMenu } from '../../common/WorkspaceMenu';
import { CENTRAL_SHOP_PATH } from '../../../utils/platformHost';
import { partnerLink } from '../../../utils/partnerLinks';
import { forgetProduct, rememberProduct, type PartnerProductHint } from '../../../services/partnerProductChoice';
import { record } from './acquisition';
import { primaryAction, type CampaignPage, type PartnerRole } from './campaignModel';
import type { CampaignContent } from '../../../services/partnerCampaign';

type Navigation = {
  page:CampaignPage; roles?:readonly string[]; search:string;
  onBack?:() => void; start?:() => void; covered?:boolean;
};
export const CampaignContext = createContext<Navigation>({page:'general', search:''});
export const useCampaign = () => useContext(CampaignContext);
const panelLabel = { seller:'پنل فروشنده', supplier:'پنل تأمین‌کننده' };
const path = {seller:'/become-seller', supplier:'/become-supplier'};
const anchor = {seller:'#start', supplier:'#supplier-form'};
const telegramSupportHref = 'https://t.me/+989331796649';

export function Start({ role, at, children, secondary=false, product }: {
  role:PartnerRole; at:string; children?:ReactNode; secondary?:boolean; product?:PartnerProductHint;
}) {
  const {roles, page, search, start} = useCampaign();
  const member = roles?.includes(role);
  const href = member ? '/' + role + (product ? '?tab=catalog' : '') : page === role
    ? anchor[role] : partnerLink(path[role]+anchor[role], search);
  const label = member ? (product ? 'انتخاب در کاتالوگ من' : 'ورود به '+panelLabel[role])
    : children || (role === 'seller' ? primaryAction : 'ثبت‌نام تأمین‌کننده');
  const follow = (event:MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (role === 'supplier') forgetProduct();
    if (product) {
      rememberProduct(product);
      record('product_selected',role,at);
    }
    if (!member) {
      record(at === 'campaign' ? 'campaign_cta_clicked' :
        at === 'hero' && !secondary ? 'hero_cta_click' : 'secondary_cta_click',role,at);
      record('role_selected',role,at);
      if (page === role) {
        if (role === 'seller' && start) {
          event.preventDefault();
          start();
        }
        if (role === 'supplier') record('signup_started',role,'registration');
      }
    }
  };
  return <a href={href} className={secondary ? 'partner-link' : 'partner-cta'} data-action={at}
    onClick={follow}>{label}<ArrowLeft aria-hidden="true" size={18}/></a>;
}

export function SupplierIntroLink({at, children}:{at:string; children:ReactNode}) {
  const {search} = useCampaign();
  return <a className="partner-link supplier-intro-link" href={partnerLink(path.supplier,search)} onClick={event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    forgetProduct();
    record('role_selected','supplier',at);
    record('secondary_cta_click','supplier',at);
  }}>{children}<ArrowLeft aria-hidden="true" size={17}/></a>;
}

export function CampaignHeader({interactive}:{interactive:boolean}) {
  const { roles, page, onBack, search } = useCampaign();
  const supplier = page === 'supplier';
  const [open,setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // A slow connection still has a real navigation link in the initial HTML.
  // Keep the disclosure open if a visitor followed it before hydration.
  useEffect(() => {
    if (!interactive || location.hash !== '#partner-nav') return;
    setOpen(true);
    history.replaceState(history.state,'',location.pathname+location.search);
  },[interactive]);
  useEffect(() => {
    if (!open) return;
    const close = (event:Event) => {
      if (!menu.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); button.current?.focus(); }
    };
    document.addEventListener('keydown',escape);
    document.addEventListener('pointerdown',close);
    document.addEventListener('focusin',close);
    return () => {
      document.removeEventListener('keydown',escape);
      document.removeEventListener('pointerdown',close);
      document.removeEventListener('focusin',close);
    };
  },[open]);

  return <header className="partner-header">
    <a href="#main-content" className="campaign-skip">رفتن به محتوای صفحه</a>
    <nav aria-label="همکاری با سلرشو" className="partner-wrap">
      <a className="partner-brand" href="#partner-top" aria-label="سلرشو، ابتدای صفحه">
        <PlatformLogo className="central-mark" />سلرشو
      </a>
      {interactive ? <button type="button" className="campaign-menu-toggle" aria-label={open ? 'بستن فهرست' : 'فهرست صفحه'}
        aria-controls="partner-nav" aria-expanded={open} ref={button} onClick={() => setOpen(!open)}>
        {open ? <X aria-hidden="true"/> : <Menu aria-hidden="true"/>}
      </button> : <a className="campaign-menu-toggle" href="#partner-nav" aria-label="فهرست صفحه">
        <Menu aria-hidden="true"/>
      </a>}
      <div id="partner-nav" ref={menu} data-open={open} onClick={() => setOpen(false)}>
        <a href={page==='seller'?'#seller-steps':'#partner-choose'}>{supplier ? 'مراحل همکاری' : 'مراحل فروش'}</a>
        {page==='general' && <a href="#supply">تأمین‌کننده‌ها</a>}
        {supplier ? <><a href="#terms">شرایط همکاری</a><a href="#dashboard">امکانات پنل</a></> :
          <><a href="#catalog">کاتالوگ</a><a href="#profit">محاسبهٔ سود</a><a className="partner-mobile-nav" href="#shop-example">ویترین نمونه</a></>}
        {page === 'seller' && <a href="#plans">طرح رایگان</a>}
        {page==='seller' && <a className="partner-mobile-nav" href={partnerLink('/become-supplier#terms',search)}>همکاری تأمین‌کننده‌ها</a>}
        <a className="partner-mobile-nav" href="#guide-request">راهنما و تماس</a>
        <a href="#partner-questions">سؤالات متداول</a>
        {page !== 'general' && <a className="partner-mobile-nav" href={partnerLink('/join#partner-choose',search)}>مسیرهای همکاری</a>}
        <a className="partner-shop" onClick={event => {
          if (onBack && !event.metaKey && !event.shiftKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); onBack(); }
        }} href={CENTRAL_SHOP_PATH}>خرید از فروشگاه</a>
      </div>
      <WorkspaceMenu campaign capabilities={roles} />
    </nav>
  </header>;
}

export function CloseCampaign({content}:{content?:CampaignContent}) {
  const {page,roles,search,covered} = useCampaign();
  const role = page === 'supplier' ? 'supplier' : 'seller';
  const [sticky,setSticky] = useState(false);
  useEffect(() => {
    if (covered) return;
    const hero = document.querySelector('.partner-actions .partner-cta');
    if (!hero || !('IntersectionObserver' in window)) return;
    // Keep the fixed action off entire interactive regions, including
    // the retry/loaded states of the offer and the guide confirmation.
    const suppress = document.querySelectorAll(`.partner-campaign :is(
      #guide-request, #supplier-form, #catalog, #offer-zone, .partner-questions, .campaign-closing, .partner-foot,
      .steps-end, .partner-steps a, .invite-actions, .real-work, #plans, #terms, .seller-compare > summary,
      .tour-choices, .panel-tour .audience-tabs, .tour-enlarge, .example-result .partner-cta
    )`);
    const check = () => {
      const keyboard = document.activeElement?.matches('input,textarea,select,[contenteditable="true"]') ||
        (window.visualViewport?.height || innerHeight) < innerHeight * .75;
      const visible = (node:Element) => {
        const box = node.getBoundingClientRect();
        return box.height > 0 && box.top < innerHeight && box.bottom > 0;
      };
      setSticky(!keyboard && hero.getBoundingClientRect().bottom < 0 && !Array.from(suppress).some(visible));
    };
    const observer = new IntersectionObserver(check);
    observer.observe(hero);
    suppress.forEach(el => observer.observe(el));
    check();
    const onFocus = () => requestAnimationFrame(check);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onFocus);
    window.visualViewport?.addEventListener('resize',check);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin',onFocus);
      document.removeEventListener('focusout',onFocus);
      window.visualViewport?.removeEventListener('resize',check);
    };
  }, [covered]);
  return <>
    <section className="campaign-closing" aria-labelledby="campaign-close-title">
      <div className="partner-wrap">
        <h2 id="campaign-close-title">{role === 'supplier' ? 'کالات رو به فروشنده‌ها معرفی کن' : 'با یک کالا شروع کن'}</h2>
        <Start role={role} at="final"/>
      </div>
    </section>
    <footer className="partner-foot">
      <div className="partner-wrap campaign-footer-layout">
        <div>
          <a href="#partner-top" className="partner-brand"><PlatformLogo className="central-mark" />سلرشو</a>
          {content?.supportPhone && <a href={'tel:'+content.supportPhone}>پشتیبانی <bdi dir="ltr">{content.supportPhone}</bdi></a>}
          <a href={telegramSupportHref} target="_blank" rel="noopener noreferrer">پشتیبانی تلگرام <bdi dir="ltr">09331796649</bdi></a>
        </div>
        <nav aria-label="مسیرهای سلرشو">
          {(['seller','supplier'] as const).map(key =>
            <a key={key} href={roles?.includes(key) ? '/'+key : partnerLink(path[key],search)}>
              {roles?.includes(key) ? panelLabel[key] : key === 'seller' ? 'ساخت فروشگاه' : 'عرضه محصولات'}</a>)}
          <a href={CENTRAL_SHOP_PATH}>خرید از فروشگاه</a>
          <a href={page==='supplier'?'#terms':partnerLink('/become-supplier#terms',search)}>شرایط همکاری و تسویه</a>
          <a href="/faq">راهنمای خرید و مرجوعی</a>
          {content?.privacyNotice && <a href="#campaign-privacy">حریم خصوصی</a>}
          <a href="#partner-questions">پرسش‌های همکاری</a>
        </nav>
        {content?.privacyNotice && <details id="campaign-privacy" className="campaign-footer-privacy">
          <summary>حریم خصوصی</summary><p>{content.privacyNotice}</p>
        </details>}
      </div>
    </footer>
    {sticky && !covered && <div className="campaign-fixed" role="region" aria-label="شروع سریع">
      <Start at="sticky" role={role}/>
    </div>}
  </>;
}
