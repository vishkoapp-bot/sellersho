import { apiRequest } from './apiClient';
import { financeOperation } from './financeOperation';

export interface SupplierSettlementAccount {
  id: string;
  account_holder: string;
  bank_name: string;
  card_last4: string;
  shaba_last4: string;
}

interface SettlementAccountInput {
  account_holder: string;
  card_number: string;
  shaba: string;
}

const accountsPath = '/supplier/settlement/accounts';

export const supplierSettlementApi = {
  listAccounts: () => apiRequest<SupplierSettlementAccount[]>(accountsPath, { auth: true, cache: 'no-store' }),
  addAccount: (account: SettlementAccountInput) => apiRequest<SupplierSettlementAccount>(accountsPath, {
    method: 'POST', auth: true, body: JSON.stringify(account),
  }),
  requestWithdrawal: (amount: number, accountId: string) => financeOperation('/supplier/settlement/request',
    { amount, account_id: accountId }, 'supplier:settlement',
    value => value.success === true && typeof value.id === 'string' && !!value.id && value.payout_request_id === value.id),
};
