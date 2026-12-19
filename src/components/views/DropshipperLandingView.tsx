import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useStoreManager } from '../../context/StoreContext';
import { useFinance } from '../../context/FinanceContext';
import { formatPrice, toPersianDigits } from '../../utils/formatters';
import { useAuth } from '../../context/AuthContext';
import { markedUpPrice } from '../../utils/money';
import { partnerLink } from '../../utils/partnerLinks';
import { CampaignHeader, CampaignSteps, PartnerQuestions } from './PartnerCampaignFrame';
import { SellerJourney } from './SellerJourney';
import { usePartnerOffers } from './usePartnerOffers';

const faqs = [
  ['آیا باید کالا را از قبل بخرم؟', 'در مدل دراپ‌شیپینگ نیازی به خرید موجودی اولیه نیست. هزینهٔ پلن و سایر خدمات را هنگام انتخاب بررسی کنید.'],
  ['چه کسی سفارش را ارسال می‌کند؟', 'بر اساس روش تأمین محصول، سفارش از انبار تأمین‌کننده یا انبار مرکزی ارسال می‌شود.'],
  ['سود چه زمانی قابل برداشت است؟', 'پس از تأیید تحویل و پایان دورهٔ نگهداری وجه، مطابق قواعد مالی پلتفرم. وضعیت درآمد در پنل قابل مشاهده است.'],
  ['آیا درآمد تضمین شده است؟', 'فروش به انتخاب محصول، بازاریابی، قیمت‌گذاری و تجربهٔ مشتری بستگی دارد.'],
];
export const openSellerOnboarding = (setIsSellerModalOpen: (open: boolean) => void) => {
  setIsSellerModalOpen(true);
};


export function DropshipperLandingView({ onBack }: { onBack: () => void }) {
  const { isSellerModalOpen, setIsSellerModalOpen, setActiveView } = useStoreManager();
  const { platformSettings } = useFinance();
  const { currentUser, isSessionReady } = useAuth();
  const member = isSessionReady && currentUser?.capabilities?.includes('seller');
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
    <CampaignHeader role="seller" onBack={onBack} />
    <main id="main-content" tabIndex={-1}>
      <section className="partner-cover">
        <div className="partner-wrap partner-hero partner-hero--role">
          <div className="partner-copy seller-intro">
            <h1 aria-label="آینده کسب و کار خودت رو بساز">
              آینده{' '}
              <span className="partner-fork">
                <span>کسب و کار</span>
                <svg viewBox="0 0 72 76" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" aria-hidden="true">
                  <path d="M36 73Q36 24 68 4M36 73Q32 17 4 12"/>
                </svg>
              </span>{' '}
              خودت رو بساز
            </h1>
            <p>کالا را از کاتالوگ انتخاب کن و با نام فروشگاهت بفروش. بسته‌بندی و ارسال با تأمین‌کننده یا انبار مرکزی است.</p>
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
            <p className="mt-3">درصد سود را تغییر بده تا قیمت فروش را ببینی. این یک مثال است. بازهٔ مجاز هر کالا را در پنل می‌بینی. هزینه‌های جانبی و تخفیف‌ها در این محاسبه نیامده‌اند.</p>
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
            {member ? 'ورود به پنل' : 'ساخت رایگان فروشگاه'}<ArrowLeft size={17}/>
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
        {member ? 'مدیریت فروشگاه' : 'شروع ساخت فروشگاه'} <ArrowLeft size={17}/>
      </button>
      <a href={partnerLink('/become-supplier', location.search)}>کالا برای عرضه دارم</a>
    </div></footer>
  </div>;
}
