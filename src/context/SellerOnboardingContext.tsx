import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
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
  const { currentUser, isSessionReady } = useAuth();
  const previousOwner = useRef<string | undefined>(undefined);
  const [isOpen, setOpen] = useState(false);
  const [newStoreId, setNewStoreId] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [formData, setFormData] = useState(makeSellerOnboardingForm);
  const [acceptedContract, setAcceptedContract] = useState<SellerContractConsent | null>(null);
  const [signatureCode, setSignatureCode] = useState('');
  useEffect(() => {
    if (!isSessionReady) return;
    // Keep an anonymous invitation through OTP, but never carry a draft,
    // identity or contract decision into a different signed-in account.
    if (previousOwner.current && previousOwner.current !== currentUser?.id) {
      setOpen(false);
      setNewStoreId(null);
      setStep(1);
      setFormData(makeSellerOnboardingForm());
      setAcceptedContract(null);
      setSignatureCode('');
    }
    previousOwner.current = currentUser?.id;
  }, [currentUser?.id, isSessionReady]);
  const setIsOpen = useCallback((open: boolean) => {
    if (open) setSignatureCode(makeSellerSignatureCode());
    else setAcceptedContract(null);
    setOpen(open);
  }, []);
  return { isOpen, setIsOpen, newStoreId, setNewStoreId, step, setStep, formData, setFormData, acceptedContract, setAcceptedContract, signatureCode };
}

const SellerOnboardingContext = createContext<ReturnType<typeof useSellerOnboardingState> | null>(null);

// The draft outlives the order and warehouse providers' identity-scoped remounts.
export const SellerOnboardingProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const onboarding = useSellerOnboardingState();
  return <SellerOnboardingContext.Provider value={onboarding}>{children}</SellerOnboardingContext.Provider>;
};

export const useSellerOnboardingDraft = () => useContext(SellerOnboardingContext);
