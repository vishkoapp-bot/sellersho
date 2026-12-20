import { useEffect } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useStoreManager } from '../../context/StoreContext';
import { useFinance } from '../../context/FinanceContext';
import { formatPrice, toPersianDigits } from '../../utils/formatters';
import { useVerifiedCapabilities } from '../common/WorkspaceMenu';
import { useAuth } from '../../context/AuthContext';
import { JoinContent } from './PartnerCampaignFrame';
import { chosenProduct } from '../../services/partnerProductChoice';
import { record } from './campaign/acquisition';
import { usePartnerOffers } from './usePartnerOffers';

export const openSellerOnboarding = (setIsSellerModalOpen: (open: boolean) => void) => {
  setIsSellerModalOpen(true);
};


export function DropshipperLandingView({ onBack }: { onBack: () => void }) {
  const { isSellerModalOpen, setIsSellerModalOpen, setActiveView } = useStoreManager();
  const { platformSettings } = useFinance();
  const { isSessionReady } = useAuth();
  const roles = useVerifiedCapabilities();
  const member = roles?.includes('seller');
  const start = () => {
    if (member) setActiveView('seller_dashboard', chosenProduct() ? {sellerTab:'catalog'} : undefined);
    else {
      record('signup_started','seller','registration');
      openSellerOnboarding(setIsSellerModalOpen);
    }
  };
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
    if (member) setActiveView('seller_dashboard', chosenProduct() ? {sellerTab:'catalog'} : undefined);
    else {
      record('signup_started','seller','registration');
      openSellerOnboarding(setIsSellerModalOpen);
    }
  }, [isSessionReady, member, setActiveView, setIsSellerModalOpen]);

  return <JoinContent page="seller" roles={roles} onBack={onBack} search={location.search}
    covered={isSellerModalOpen} start={start} referral={offer?.referral}
    min={platformSettings.minProfitMargin} max={platformSettings.maxProfitMargin} plans={
        <section id="plans" className="partner-wrap campaign-band" tabIndex={-1} aria-labelledby="seller-plans-title">
          <h2 id="seller-plans-title">هزینهٔ راه‌اندازی فروشگاه</h2>
          <p className="mt-2">فروشگاه اولت رو با طرح پایه رایگان بساز. اگر بعداً به امکانات بیشتری نیاز داشتی، شرایط ارتقا رو توی پنل ببین.</p>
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
              {plan.nicheLimit !== undefined && <p>{plan.nicheLimit ? toPersianDigits(plan.nicheLimit) + ' حوزهٔ فروش' : 'حوزه‌های فروش نامحدود'} · {plan.allowedCustomDomains ? toPersianDigits(plan.allowedCustomDomains) + ' دامنهٔ اختصاصی' : 'بدون دامنهٔ اختصاصی'}</p>}
            </li>)}
          </ul>}
          <button type="button" className="partner-cta mt-5" onClick={start}>
            {member ? 'ورود به پنل دراپ‌شیپر' : 'ساخت رایگان فروشگاه'}<ArrowLeft size={17}/>
          </button>
        </section>
    }/>;
}
