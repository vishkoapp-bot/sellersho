import React, { useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, PackageOpen, ShoppingBag, Store } from 'lucide-react';
import { CENTRAL_SHOP_PATH } from '../../utils/platformHost';
import { partnerLink } from '../../utils/partnerLinks';
import { SellerJourney } from './SellerJourney';

type Role = 'seller' | 'supplier';
const paths = {
  seller: {
    name: 'دراپ‌شیپر', link: '/become-seller', start: '/become-seller#start', panel: '/seller', icon: Store,
    intent: 'می‌خواهم آنلاین بفروشم',
    steps: [
      ['ویترینت را بساز', 'با کد پیامکی وارد شو و نام و نشانی فروشگاهت را انتخاب کن.'],
      ['کالا بچین', 'از کاتالوگ سلرشو کالا بردار و سود هر فروش را تنظیم کن.'],
      ['لینکت را به اشتراک بگذار', 'مشتری از ویترین تو خرید می‌کند. تأمین‌کننده یا انبار مرکزی سفارش را می‌فرستد.'],
    ],
    more: 'هزینه‌ها و محاسبهٔ سود',
  },
  supplier: {
    name: 'تأمین‌کننده', link: '/become-supplier', start: '/become-supplier#supplier-form', panel: '/supplier', icon: PackageOpen,
    intent: 'کالا برای عرضه دارم',
    steps: [
      ['کسب‌وکارت را معرفی کن', 'نام برند و شمارهٔ موبایلت را ثبت کن. با کد پیامکی وارد پنل شو.'],
      ['اولین کالا را پیشنهاد بده', 'عکس، مشخصات، قیمت عمده و موجودی را برای بازبینی بفرست.'],
      ['سفارش‌ها را مدیریت کن', 'فروشندگان می‌توانند کالای تأییدشده را به ویترینشان اضافه کنند. ارسال و تسویه را در پنل پیگیری کن.'],
    ],
    more: 'شرایط همکاری و تسویه',
  },
} as const;

export function CampaignHeader({ role, onBack }: { role?: Role; onBack?: () => void }) {
  const panelMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const menu = panelMenu.current;
      if (menu?.open && !menu.contains(e.target as Node)) menu.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, []);
  return <header className="partner-header">
    <nav aria-label="همکاری با سلرشو" className="partner-wrap">
      <a className="partner-brand" href={CENTRAL_SHOP_PATH} aria-label="فروشگاه سلرشو" onClick={e => {
        if (onBack && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onBack(); }
      }}><span className="central-mark"><ShoppingBag size={21}/></span>سلرشو</a>
      {role && <a className="partner-back" href={partnerLink('/join#partner-choose', location.search)}>مسیرهای همکاری</a>}
      {!role && <><a className="partner-return" href="#partner-choose">مراحل همکاری</a>
        <a className="partner-return" href="#partner-questions">پرسش‌های متداول</a></>}
      {!role && <a className="partner-shop" href={CENTRAL_SHOP_PATH}>فروشگاه</a>}
      <details ref={panelMenu} className="partner-menu" onKeyDown={e => {
        if (e.key === 'Escape') {
          e.currentTarget.open = false;
          e.currentTarget.querySelector('summary')?.focus();
        }
      }}>
        <summary>ورود به پنل <ChevronDown size={16}/></summary>
        <div>
          {Object.values(paths).map(({ name, panel, icon: Icon }) =>
            <a href={panel} key={panel}><Icon size={18}/>پنل {name}</a>)}
        </div>
      </details>
    </nav>
  </header>;
}

export function CampaignHeadline() {
  return <h1 aria-label="آینده کسب و کار خودت رو بساز">
    آینده{' '}
    <span className="partner-fork">
      <span>کسب و کار</span>
      <svg viewBox="0 0 72 76" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" aria-hidden="true">
        <path d="M36 73Q36 24 68 4M36 73Q32 17 4 12"/>
      </svg>
    </span>{' '}
    خودت رو بساز
  </h1>;
}

export function CampaignSteps({ role, action }: { role: Role; action?: ReactNode }) {
  return <>
    <ol className="partner-steps">
      {paths[role].steps.map(([title, copy], i) => <li key={title}>
        <span aria-hidden="true">{'۱۲۳'[i]}</span><div><h3>{title}</h3><p>{copy}</p></div>
      </li>)}
    </ol>
    {action}
  </>;
}

export function PartnerQuestions({ questions, children }: {questions: string[][]; children?: ReactNode}) {
  return <section className="partner-block partner-questions">
    <h2 id="partner-questions">پرسش‌های متداول</h2>
    <div>{questions.map(([question, answer]) => <details key={question}>
      <summary>{question}<ChevronDown size={18}/></summary>
      <p>{answer}</p>
    </details>)}
    {children}</div>
  </section>;
}

// Shared by the build-time guest document and the interactive campaign.
export function JoinContent({ roles = [], search = '' }: { roles?: readonly string[]; search?: string }) {
  const choices = ['seller', 'supplier'] as const;
  const destination = (key: Role) => roles.includes(key)
    ? paths[key].panel : partnerLink(paths[key].start, search);
  return <div dir="rtl" className="partner-campaign">
    <CampaignHeader />
    <main id="main-content" tabIndex={-1}>
      <section className="partner-cover">
        <div className="partner-wrap partner-hero">
          <div className="partner-copy seller-intro">
            <CampaignHeadline />
            <p>بدون خرید عمده، فروشگاه آنلاین خودت را بساز. اگر تولیدکننده یا عمده‌فروشی، کالایت را به فروشندگان سلرشو معرفی کن.</p>
            <div className="partner-actions">
              {choices.map(key => {
                const { name, icon: Icon } = paths[key];
                const member = roles.includes(key);
                return <a className={key === 'seller' ? 'partner-cta' : 'partner-cta partner-cta--alt'}
                  key={key} href={destination(key)}>
                  <Icon size={19}/>{member ? 'ورود به پنل ' : 'ثبت‌نام '}{name}<ArrowLeft size={17}/>
                </a>;
              })}
            </div>
          </div>
          <SellerJourney />
        </div>
      </section>
      <div className="partner-wrap">
        <section className="partner-block partner-guide" aria-labelledby="partner-choose">
          <div className="partner-heading">
            <h2 id="partner-choose">کدام مسیر برای توست؟</h2>
            <div role="radiogroup" aria-label="مقایسهٔ مسیرهای همکاری" className="partner-switch">
              {choices.map(role => <label key={role}>
                <input type="radio" name="partner-role" value={role} defaultChecked={role === 'seller'}
                  aria-controls={`guide-${role}`} />
                <span>{paths[role].intent}</span>
              </label>)}
            </div>
          </div>
          {choices.map(role => <div key={role} id={`guide-${role}`} role="region" aria-label={paths[role].intent}>
            <h3 className="partner-guide-fallback">{paths[role].intent}</h3>
            <CampaignSteps role={role} action={<div className="partner-guide-links">
              <a className="partner-cta" href={destination(role)}>
                {roles.includes(role) ? 'ورود به پنل ' : 'ثبت‌نام '}{paths[role].name}<ArrowLeft size={17}/>
              </a>
              <a className="partner-link" href={partnerLink(paths[role].link, search)}>{paths[role].more}</a>
            </div>} />
          </div>)}
        </section>
        <PartnerQuestions questions={[
          ['برای شروع فروش باید کالا بخرم؟', 'برای دراپ‌شیپینگ نیازی به خرید و نگهداری موجودی نداری. قیمت و ظرفیت پلن‌های فروشگاه را در صفحهٔ دراپ‌شیپر ببین.'],
          ['تأمین‌کننده چه چیزی را مدیریت می‌کند؟', 'قیمت عمده، موجودی، مشخصات کالا و روش تأمین را در پنل ثبت می‌کنی. فروشندگان از بین کالاهای تأییدشده انتخاب می‌کنند.'],
          ['بعد از ثبت سفارش، چه کسی بسته را ارسال می‌کند؟', 'بسته به روش تأمین کالا، سفارش از انبار مرکزی یا مستقیم از انبار تأمین‌کننده به مشتری می‌رسد.'],
        ]}/>
      </div>
    </main>
    <footer className="partner-foot"><div className="partner-wrap">
      <a href={partnerLink('/become-seller', search)}>ساخت فروشگاه <ArrowLeft size={17}/></a>
      <a href={partnerLink('/become-supplier', search)}>عرضهٔ کالا <ArrowLeft size={17}/></a>
    </div></footer>
  </div>;
}
