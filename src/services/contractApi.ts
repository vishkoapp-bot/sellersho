import type { PlatformContracts } from '../types';
import { apiRequest } from './apiClient';

export type ContractParty = 'seller' | 'supplier';

export interface ContractRevision {
  version: number;
  text: string;
}

export function isContractRevision(value: unknown): value is ContractRevision {
  if (!value || typeof value !== 'object') return false;
  const { version, text } = value as Partial<ContractRevision>;
  return typeof version === 'number' && Number.isInteger(version) && version > 0 && typeof text === 'string';
}

export const contractApi = {
  async supplierContract() {
    const latest = await apiRequest<Partial<PlatformContracts>>('/platform/contracts');
    const { supplierContractVersion, supplierContractText } = latest;
    if (typeof supplierContractVersion !== 'number' || !Number.isInteger(supplierContractVersion) || supplierContractVersion < 1 ||
      typeof supplierContractText !== 'string' || !supplierContractText.trim()) {
      throw new Error('متن قرارداد تأمین‌کننده دریافت نشد.');
    }
    return { supplierContractVersion, supplierContractText };
  },

  async adminContracts(signal?: AbortSignal): Promise<Record<ContractParty, ContractRevision>> {
    const result = await apiRequest<Partial<PlatformContracts>>('/admin/settings/contracts', { auth: true, signal });
    const seller = { version: result.sellerContractVersion, text: result.sellerContractText };
    const supplier = { version: result.supplierContractVersion, text: result.supplierContractText };
    if (!isContractRevision(seller) || !isContractRevision(supplier)) throw new Error('نسخه‌های فعال قرارداد دریافت نشدند.');
    return { seller, supplier };
  },

  async publish(party: ContractParty, expectedVersion: number, text: string): Promise<ContractRevision> {
    const result = await apiRequest<unknown>('/admin/settings/contracts', {
      method: 'POST', auth: true, body: JSON.stringify({ party, expectedVersion, text }),
    });
    if (!isContractRevision(result)) throw new Error('تأیید انتشار از سرور دریافت نشد.');
    return result;
  },
};
