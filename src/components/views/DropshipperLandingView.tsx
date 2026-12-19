import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useStoreManager } from '../../context/StoreContext';
import { useFinance } from '../../context/FinanceContext';
import { formatPrice, toPersianDigits } from '../../utils/formatters';
import { useVerifiedCapabilities } from '../common/WorkspaceMenu';
import { useAuth } from '../../context/AuthContext';
import { markedUpPrice } from '../../utils/money';
import { partnerLink } from '../../utils/partnerLinks';
import { CampaignHeader, CampaignHeadline, CampaignSteps, PartnerQuestions, dropshipperFAQ, profitFAQ, shippingFAQ, panelFAQ } from './PartnerCampaignFrame';
import { SellerJourney } from './SellerJourney';
import { usePartnerOffers } from './usePartnerOffers';

const faqs = [
  dropshipperFAQ,
  ['بدون سرمایه هم می‌توانم شروع کنم؟', 'ساخت فروشگاه با طرح پایه رایگان است و به خرید عمده یا اجارهٔ انبار نیاز نداری. برای تبلیغات یا امکانات بیشتر، هزینه‌ها را پیش از انتخاب بررسی کن.'],
  ['اولین مشتری را از کجا پیدا کنم؟', 'از کالایی شروع کن که خوب می‌شناسی. کاربردش را با عکس و توضیح کوتاه نشان بده و لینک همان کالا را برای مخاطبانت بفرست.'],
  profitFAQ,
  shippingFAQ,
  ['کی می‌توانم سودم را برداشت کنم؟', 'بعد از تأیید تحویل سفارش و پایان دورهٔ نگهداری وجه، مبلغ قابل برداشت را در کیف پول پنل می‌بینی.'],
  ['آیا درآمد تضمین شده است؟', 'درآمد به انتخاب کالا، قیمت‌گذاری و جذب مشتری بستگی دارد. ساخت فروشگاه به‌تنهایی فروش را تضمین نمی‌کند.'],
  panelFAQ,
];
export const openSellerOnboarding = (setIsSellerModalOpen: (open: boolean) => void) => {
  setIsSellerModalOpen(true);
};


export function DropshipperLandingView({ onBack }: { onBack: () => void }) {
  const { isSellerModalOpen, setIsSellerModalOpen, setActiveView } = useStoreManager();
  const { platformSettings } = useFinance();
  const { isSessionReady } = useAuth();
  const roles = useVerifiedCapabilities();
  const member = roles?.includes('seller');
  const start = () => member ? setActiveView('seller_dashboard') : openSellerOnboarding(setIsSellerModalOpen);
  const { offer, retry } = usePartnerOffers(isSellerModalOpen);

  // A shared fragment can arrive before this lazy view mounts. Don't jump again on offer refresh.
  useEffect(() => {
    if (window.location.hash !== '#plans') return;
    const frame = window.requestAnimationFrame(() => {
      if (window.location.hash !== '#plans') return;
      const section = document.getElementById('plans');
      section?.focus({ preventScroll: true });
      section?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // Consume the campaign entry once. Back, close and OTP revalidation must not reopen the wizard.
  useEffect(() => {
    if (!isSessionReady || window.location.hash !== '#start') return;
    history.replaceState(history.state, '', location.pathname + location.search);
    if (member) setActiveView('seller_dashboard');
    else openSellerOnboarding(setIsSellerModalOpen);
  }, [isSessionReady, member, setActiveView, setIsSellerModalOpen]);

  const [percent, setPercent] = useState(20);
  const min = Math.max(0, platformSettings.minProfitMargin ?? 5);
  const max = Math.max(min, platformSettings.maxProfitMargin ?? 35);
  const margin = Math.min(max, Math.max(min, percent));
  const price = 1000000;
  const retail = markedUpPrice(price, margin);

  return <div dir="rtl" className="partner-campaign">
    <CampaignHeader role="seller" roles={roles} onBack={onBack} />
    <main id="main-content" tabIndex={-1}>
      <section className="partner-cover">
        <div className="partner-wrap partner-hero partner-hero--role">
          <div className="partner-copy seller-intro">
            <CampaignHeadline />
            <p>بدون خرید عمده، با نام خودت بفروش. تو کالا را انتخاب کن و مشتری پیدا کن. بسته‌بندی و ارسال با تأمین‌کننده یا انبار مرکزی است.</p>
            <div className="partner-actions">
              <button type="button" className="partner-cta" onClick={start}>
                {member ? 'ورود به پنل دراپ‌شیپر' : 'ساخت فروشگاه'}<ArrowLeft size={17}/>
              </button>
              <a className="partner-link" href="#plans">هزینهٔ شروع</a>
            </div>
          </div>
          <SellerJourney covered={isSellerModalOpen} />
        </div>
      </section>
      <div className="partner-wrap">
        <section className="partner-block">
          <h2>از ساخت ویترین تا اولین فروش</h2>
          <CampaignSteps role="seller"/>
        </section>

        <section className="partner-block partner-economics">
          <div>
            <h2>سود هر فروش چقدر است؟</h2>
            <p className="mt-3">فرض کن قیمت خرید یک کالا یک میلیون تومان است. درصد سود را تغییر بده و ببین مشتری چقدر می‌پردازد و سهم تو چقدر می‌شود. در این مثال، تخفیف و هزینه‌های جانبی را حساب نکرده‌ایم.</p>
          </div>
          <div>
            <label htmlFor="partner-margin" className="flex items-center justify-between font-bold">
              درصد سود روی قیمت خرید
              <output htmlFor="partner-margin">{toPersianDigits(margin)}٪</output>
            </label>
            <input id="partner-margin" type="range" dir="rtl" min={min} max={max} step="any"
              value={margin} disabled={min === max} aria-valuetext={toPersianDigits(margin) + ' درصد'}
              onChange={event => setPercent(Math.round(event.target.valueAsNumber))}
              className="h-11 w-full cursor-pointer accent-[var(--shop-forest)]" />
            <dl>
              <div><dt>قیمت خرید</dt><dd>{formatPrice(price)} تومان</dd></div>
              <div><dt>قیمت فروش به مشتری</dt><dd>{formatPrice(retail)} تومان</dd></div>
              <div><dt>سود این فروش</dt><dd>{formatPrice(retail - price)} تومان</dd></div>
            </dl>
          </div>
        </section>

        <section id="plans" className="partner-block" tabIndex={-1} aria-labelledby="seller-plans-title">
          <h2 id="seller-plans-title">هزینهٔ راه‌اندازی فروشگاه</h2>
          <p className="mt-2">ساخت اولین فروشگاه با طرح پایه رایگان است و محدودیت زمانی ندارد. با انتخاب اولین طرح پولی، یک ماه رایگان داری. تمدید با تأیید خودت انجام می‌شود.</p>
          {!offer && <div role="status" aria-label="دریافت شرایط اشتراک" className="mt-3 h-6 max-w-sm animate-pulse rounded bg-[var(--shop-soft)]" />}
          {offer && offer.quota !== null && offer.quota > 0 && <p>در طرح پایه می‌توانی تا {toPersianDigits(offer.quota)} کالا در ویترین بگذاری.</p>}
          {offer?.incomplete && <div role="status" className="mt-2 flex flex-wrap items-center gap-3 text-sm">
            جزئیات طرح‌ها کامل دریافت نشد. <button type="button" className="partner-link" onClick={retry}>تلاش دوباره</button>
          </div>}
          {offer && offer.plans.length > 0 && <ul className="partner-plans">
            {offer.plans.map(plan => <li key={plan.id}>
              <h3>{plan.name}</h3>
              <strong>{plan.price === 0 ? 'رایگان' : <>{formatPrice(plan.price)} تومان <small>{plan.durationLabel}</small></>}</strong>
              <p>{plan.productLimit === 0 ? 'کالای نامحدود' : toPersianDigits(plan.productLimit) + ' کالا'}{plan.maxStores && <> · {toPersianDigits(plan.maxStores)} فروشگاه</>}</p>
              {plan.nicheLimit !== undefined && <p>{plan.nicheLimit ? toPersianDigits(plan.nicheLimit) + ' نیچ' : 'نیچ نامحدود'} · {plan.allowedCustomDomains ? toPersianDigits(plan.allowedCustomDomains) + ' دامنهٔ اختصاصی' : 'بدون دامنهٔ اختصاصی'}</p>}
            </li>)}
          </ul>}
          <button type="button" className="partner-cta mt-5" onClick={start}>
            {member ? 'ورود به پنل دراپ‌شیپر' : 'ساخت رایگان فروشگاه'}<ArrowLeft size={17}/>
          </button>
        </section>
        <PartnerQuestions questions={[...faqs,
          ['چطور فروشندگان دیگر را دعوت کنم؟', offer && offer.referral !== null
            ? `لینک دعوت در بخش معرفی پنل است. نرخ فعلی کمیسیون معرفی ${toPersianDigits(offer.referral)} درصد از کارمزد پلتفرم است. پرداخت تابع شرایط برنامه و تأیید سفارش است.`
            : 'در بخش معرفی پنل، وضعیت برنامه و شرایط دریافت پاداش را ببین.'],
        ]}/>
      </div>
    </main>
    <footer className="partner-foot"><div className="partner-wrap">
      <button type="button" onClick={start} className="inline-flex min-h-11 items-center gap-2 font-bold">
        {member ? 'پنل دراپ‌شیپر' : 'شروع ساخت فروشگاه'} <ArrowLeft size={17}/>
      </button>
      {roles?.includes('supplier') ? <a href="/supplier">پنل تأمین‌کننده</a>
        : <a href={partnerLink('/become-supplier', location.search)}>کالا برای عرضه دارم</a>}
    </div></footer>
  </div>;
}
