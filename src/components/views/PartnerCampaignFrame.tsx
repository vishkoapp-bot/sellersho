import React, { type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, PackageOpen, ShoppingBag, Store } from 'lucide-react';
import { CENTRAL_SHOP_PATH } from '../../utils/platformHost';
import { partnerLink } from '../../utils/partnerLinks';
import { SellerJourney } from './SellerJourney';
import { WorkspaceMenu } from '../common/WorkspaceMenu';
import { CampaignProgress } from './CampaignProgress';

type Role = 'seller' | 'supplier';
const paths = {
  seller: {
    name: 'دراپ‌شیپر', link: '/become-seller', start: '/become-seller#start', panel: '/seller', icon: Store,
    intent: 'می‌خواهم آنلاین بفروشم',
    steps: [
      ['فروشگاهت را بساز', 'با کد پیامکی وارد شو. یک نام و یک نشانی اینترنتی برای فروشگاهت انتخاب کن.'],
      ['کالایت را انتخاب کن', 'کالاهای دلخواهت را از فهرست سلرشو به ویترینت اضافه کن و درصد سود هر کالا را تعیین کن.'],
      ['ویترینت را معرفی کن', 'لینک فروشگاه را برای مشتری بفرست. وقتی خرید کرد، تأمین‌کننده یا انبار مرکزی بسته را برایش می‌فرستد.'],
    ],
    more: 'هزینه‌ها و محاسبهٔ سود',
  },
  supplier: {
    name: 'تأمین‌کننده', link: '/become-supplier', start: '/become-supplier#supplier-form', panel: '/supplier', icon: PackageOpen,
    intent: 'کالا برای عرضه دارم',
    steps: [
      ['کسب‌وکارت را معرفی کن', 'نام برند و شمارهٔ موبایلت را بنویس. قرارداد را بخوان و با کد پیامکی وارد پنل شو.'],
      ['اولین کالا را ثبت کن', 'عکس، مشخصات، قیمت عمده و موجودی را وارد کن. پس از تأیید، فروشندگان می‌توانند کالایت را در ویترینشان بگذارند.'],
      ['از سفارش تا تسویه را ببین', 'سفارش‌های هر انبار را جدا ببین، وضعیت ارسال را پیگیری کن و مبلغ قابل برداشت را در پنل بررسی کن.'],
    ],
    more: 'شرایط همکاری و تسویه',
  },
} as const;

export function CampaignHeader({ role, onBack, roles }: { role?: Role; onBack?: () => void; roles?: readonly string[] }) {
  return <header className="partner-header">
    <nav aria-label="همکاری با سلرشو" className="partner-wrap">
      <a className="partner-brand" href={CENTRAL_SHOP_PATH} aria-label="فروشگاه سلرشو" onClick={e => {
        if (onBack && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onBack(); }
      }}><span className="central-mark"><ShoppingBag size={21}/></span>سلرشو</a>
      {role && <a className="partner-back" href={partnerLink('/join#partner-choose', location.search)}>مسیرهای همکاری</a>}
      {!role && <><a className="partner-return" href="#partner-choose">مراحل همکاری</a>
        <a className="partner-return" href="#partner-questions">پرسش‌های متداول</a></>}
      {!role && <a className="partner-shop" href={CENTRAL_SHOP_PATH}>فروشگاه</a>}
      <WorkspaceMenu campaign capabilities={roles} />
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

export const dropshipperFAQ = ['دراپ‌شیپر دقیقاً چه کار می‌کند؟', 'مثلاً یک چراغ از فهرست سلرشو انتخاب می‌کنی، قیمت فروشش را مشخص می‌کنی و لینک آن را به مشتری می‌دهی. کار تو معرفی کالا و جذب مشتری است. لازم نیست چراغ را بخری، انبار کنی یا به پست ببری.'];
export const profitFAQ = ['سود دراپ‌شیپر از کجا می‌آید؟', 'اگر قیمت خرید یک کالا یک میلیون تومان باشد و آن را یک میلیون و دویست هزار تومان بفروشی، اختلاف این دو قیمت ۲۰۰ هزار تومان است. برای حساب کردن سود خالص باید تخفیف‌ها و هزینه‌های احتمالی را هم کم کنی.'];
export const shippingFAQ = ['چه کسی سفارش را برای مشتری می‌فرستد؟', 'بسته به روش ارسال کالا، تأمین‌کننده یا انبار مرکزی سفارش را بسته‌بندی می‌کند و مستقیم برای مشتری می‌فرستد. وضعیت سفارش را در پنل می‌بینی.'];
export const panelFAQ = ['قبلاً ثبت‌نام کرده‌ام. از کجا وارد پنلم شوم؟', 'بالای صفحه «ورود به پنل» را بزن و با شماره‌ای که ثبت کرده‌ای وارد شو. بعد از ورود، اگر یک پنل داشته باشی نام آن را می‌بینی. اگر چند پنل داری، از «پنل‌های من» بین آن‌ها جابه‌جا شو.'];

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
export function JoinContent({ roles, search = '' }: { roles?: readonly string[]; search?: string }) {
  const choices = ['seller', 'supplier'] as const;
  const destination = (key: Role) => roles?.includes(key)
    ? paths[key].panel : partnerLink(paths[key].start, search);
  return <div dir="rtl" className="partner-campaign">
    <CampaignHeader roles={roles} />
    <main id="main-content" tabIndex={-1}>
      <section className="partner-cover">
        <div className="partner-wrap partner-hero">
          <div className="partner-copy seller-intro">
            <CampaignHeadline />
            <p>فروشگاهت را رایگان بساز و بدون خرید عمده بفروش. خودت کالا داری؟ آن را به فروشنده‌های سلرشو معرفی کن.</p>
            <div className="partner-actions">
              {choices.map(key => {
                const { name, icon: Icon } = paths[key];
                const member = roles?.includes(key);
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
        <CampaignProgress />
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
                {roles?.includes(role) ? 'ورود به پنل ' : 'ثبت‌نام '}{paths[role].name}<ArrowLeft size={17}/>
              </a>
              <a className="partner-link" href={partnerLink(paths[role].link, search)}>{paths[role].more}</a>
            </div>} />
          </div>)}
        </section>
        <PartnerQuestions questions={[
          dropshipperFAQ,
          ['از کجا بفهمم کدام ثبت‌نام برای من است؟', 'اگر می‌خواهی از بین کالاهای آماده انتخاب کنی و مشتری پیدا کنی، دراپ‌شیپر شو. اگر تولیدکننده یا عمده‌فروش هستی و موجودی کالا دست خودت است، به‌عنوان تأمین‌کننده ثبت‌نام کن.'],
          ['برای شروع فروش باید پول کالا بدهم؟', 'برای ساخت اولین فروشگاه با طرح پایه هزینه‌ای نمی‌دهی و لازم نیست کالا را از قبل بخری. اگر امکانات بیشتری بخواهی، می‌توانی بعداً طرح فروشگاهت را تغییر بدهی.'],
          profitFAQ,
          shippingFAQ,
          ['تأمین‌کننده چطور کالایش را به فروشگاه‌ها می‌رساند؟', 'عکس، مشخصات، قیمت عمده و موجودی کالا را در پنل ثبت می‌کنی. پس از بازبینی و تأیید، فروشندگان می‌توانند آن را انتخاب کنند و در فروشگاهشان بفروشند.'],
          panelFAQ,
        ]}/>
      </div>
    </main>
    <footer className="partner-foot"><div className="partner-wrap">
      {choices.map(role => <a key={role} href={roles?.includes(role) ? paths[role].panel : partnerLink(paths[role].link, search)}>
        {roles?.includes(role) ? 'پنل ' + paths[role].name : role === 'seller' ? 'ساخت فروشگاه' : 'عرضهٔ کالا'} <ArrowLeft size={17}/>
      </a>)}
    </div></footer>
  </div>;
}
