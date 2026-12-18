import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { isMockMode } from '../services/apiClient';
import { getSellerAccount, type SellerAccount } from '../services/sellerMembership';

type ProfileState = Partial<SellerAccount> & { error: boolean; refresh: () => void };
const SellerProfileContext = createContext<ProfileState>({ error: false, refresh: () => {} });
export const useSellerProfile = () => useContext(SellerProfileContext);

export function SellerProfileProvider({ children }: { children: React.ReactNode }) {
  const [account, setAccount] = useState<SellerAccount>();
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(() => {
    if (isMockMode()) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError(false);
    void getSellerAccount(controller.signal).then(result => {
      if (!controller.signal.aborted) setAccount(result);
    }).catch(() => {
      if (!controller.signal.aborted) {
        setAccount(undefined);
        setError(true);
      }
    });
  }, []);
  useEffect(() => {
    refresh();
    return () => request.current?.abort();
  }, [refresh]);
  return <SellerProfileContext.Provider value={{ ...account, error, refresh }}>{children}</SellerProfileContext.Provider>;
}
