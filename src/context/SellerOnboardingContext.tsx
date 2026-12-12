import React, { createContext, useCallback, useContext, useState } from 'react';
import { getSellerInvitationCode } from '../utils/routing';

export function makeSellerOnboardingForm() {
  return {
    storeName: '',
    slug: '',
    ownerName: '',
    phone: '',
    // Capture the invitation before navigation and identity-scoped remounts.
    referralCode: typeof window === 'undefined' ? '' : getSellerInvitationCode(window.location.pathname, window.location.search),
    categories: ['digital', 'fashion'],
  };
}

export function makeSellerSignatureCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export type SellerContractConsent = { version: number; text: string };

function useSellerOnboardingState() {
  const [isOpen, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [formData, setFormData] = useState(makeSellerOnboardingForm);
  const [acceptedContract, setAcceptedContract] = useState<SellerContractConsent | null>(null);
  const [signatureCode, setSignatureCode] = useState('');
  const setIsOpen = useCallback((open: boolean) => {
    if (open) setSignatureCode(makeSellerSignatureCode());
    else setAcceptedContract(null);
    setOpen(open);
  }, []);
  return { isOpen, setIsOpen, step, setStep, formData, setFormData, acceptedContract, setAcceptedContract, signatureCode };
}

const SellerOnboardingContext = createContext<ReturnType<typeof useSellerOnboardingState> | null>(null);

// The draft outlives the order and warehouse providers' identity-scoped remounts.
export const SellerOnboardingProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const onboarding = useSellerOnboardingState();
  return <SellerOnboardingContext.Provider value={onboarding}>{children}</SellerOnboardingContext.Provider>;
};

export const useSellerOnboardingDraft = () => useContext(SellerOnboardingContext);
