import { useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../services/apiClient';
import { authApi } from '../../services/authApi';
import { PartnerSignIn } from '../auth/PartnerSignIn';
import { clearSupplierEntry, readSupplierEntry } from '../auth/supplierEntry';
import { SupplierAccountStateScreen, type SupplierAccountStateInfo, supplierAccountStateFromError } from './SupplierAccountStateScreen';

export function SupplierAuthGuard({ onBackToCustomerSite, children }: {
  onBackToCustomerSite: () => void;
  children: ReactNode;
}) {
  const { authenticate, supplierSession } = useAuth();
  const [signup] = useState(readSupplierEntry);
  const [accountState, setAccountState] = useState<SupplierAccountStateInfo | null>(null);
  useEffect(() => { clearSupplierEntry(); }, []);

  if (supplierSession?.token) return <>{children}</>;
  if (accountState) return <SupplierAccountStateScreen {...accountState} onBack={() => setAccountState(null)} />;

  return <PartnerSignIn role="supplier" initial={signup} onBack={onBackToCustomerSite} verify={async (mobile, code) => {
    try {
      // AuthContext loads the verified supplier profile once and handles retry.
      await authenticate(async () => {
        const response = await authApi.verifyOTP(mobile, code, 'supplier');
        if (!response.user.capabilities?.includes('supplier')) throw new ApiError(403, 'این شماره مجوز پنل تأمین‌کننده را ندارد.');
        return response;
      });
    } catch (reason) {
      const state = supplierAccountStateFromError(reason);
      if (!state) throw reason;
      setAccountState(state);
    }
  }}/>;
}
