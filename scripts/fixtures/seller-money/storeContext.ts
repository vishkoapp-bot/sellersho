import { createContext, useContext } from 'react';
import { formatPrice, toPersianDigits } from '../../../src/utils/formatters';

interface FixtureState {
  currentStore: { id?: string; slug: string; name: string; activePlanId?: string; planExpiresAt?: string; activeProductIds?: string[] };
  orders: unknown[];
  patchStore?: (storeId: string, patch: { activePlanId: string; planExpiresAt: string }) => void;
}

export const FixtureStoreContext = createContext<FixtureState>({
  currentStore: { id: 'a', slug: 'a', name: 'Seller A' },
  orders: [],
});

export function useStore() {
  const value = useContext(FixtureStoreContext);
  return {
    ...value,
    formatPrice,
    toPersianDigits,
    stores: value.currentStore.id ? [{ ...value.currentStore, ownerType: 'dropshipper' }] : [],
    payoutRequests: [],
    platformSettings: { subscriptionPlans: [
      { id: 'trial', name: 'آزمایشی', price: 0, durationLabel: 'یک ماه', features: [] },
      { id: 'standard', name: 'استاندارد', price: 890000, durationLabel: 'سه ماه', features: [] },
      { id: 'vip', name: 'طلایی', price: 3900000, durationLabel: 'یک سال', features: [] },
    ] },
  };
}
