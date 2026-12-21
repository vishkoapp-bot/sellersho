import { useEffect, useState } from 'react';
import { apiRequest } from '../../services/apiClient';
import { showPaidSellerPlans } from '../../utils/sellerPlanVisibility';

type Plan = {
  id: string;
  name: string;
  price: number;
  durationLabel: string;
  productLimit: number;
  maxStores?: number;
  nicheLimit?: number;
  allowedCustomDomains?: number;
  isActive: boolean;
};

type Offer = {
  quota: number | null;
  referral: number | null;
  plans: Plan[];
  incomplete: boolean;
};

const nonNegative = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const publishable = (plan: Plan) => plan?.isActive === true && typeof plan.id === 'string'
  && typeof plan.name === 'string' && plan.name.trim() && typeof plan.durationLabel === 'string'
  && plan.durationLabel.trim() && nonNegative(plan.price) && nonNegative(plan.productLimit);

// The dashboard's purchase options and defaults are not public campaign offers.
// In particular an empty active list is a valid response, not a reason to use demo plans.
export function usePartnerOffers(inWizard: boolean) {
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    if (inWizard || location.hash === '#start' || offer) return;
    const controller = new AbortController();
    const options = { signal: controller.signal, timeout: 8000 };
    void Promise.allSettled([
      apiRequest<{ success: boolean; settings?: {
        trialCatalogQuota: number; referralIsEnabled: boolean; referralCommissionPercent: number;
      } }>('/marketing-settings', options),
      showPaidSellerPlans ? apiRequest<Plan[]>('/subscription-plans', options) : Promise.resolve([]),
    ]).then(([rules, plans]) => {
      if (controller.signal.aborted) return;
      const settings = rules.status === 'fulfilled' && rules.value?.success ? rules.value.settings : null;
      const quota = nonNegative(settings?.trialCatalogQuota) ? settings.trialCatalogQuota : null;
      const available = plans.status === 'fulfilled' && Array.isArray(plans.value) ? plans.value : null;
      setOffer({
        quota,
        referral: settings?.referralIsEnabled && Number.isFinite(settings.referralCommissionPercent)
          ? settings.referralCommissionPercent : null,
        plans: available?.filter(publishable) ?? [],
        incomplete: quota === null || !available,
      });
    });
    return () => controller.abort();
  }, [inWizard, offer]);
  return { offer, retry: () => setOffer(null) };
}
