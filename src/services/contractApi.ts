import type { PlatformContracts } from '../types';
import { apiRequest } from './apiClient';

export type ContractParty = 'seller' | 'supplier';

export interface ContractRevision {
  version: number;
  text: string;
  available?: boolean;
}

export type AdminContractRevision = ContractRevision & { proposal?: string };

type ContractResponse = Partial<PlatformContracts> & {
  sellerContractAvailable?: boolean;
  supplierContractAvailable?: boolean;
  sellerContractProposal?: string;
  supplierContractProposal?: string;
};

// Keep the same plain-text checks as contentpolicy.ValidPartnerContract.
// These screen out obvious incomplete copy. Only admins can approve a revision.
export function isContractText(text: unknown): text is string {
  if (typeof text !== 'string' || /[<>{}\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) return false;
  const normalized = text.toLowerCase().replace(/[\p{Cf}\p{M}ـ]/gu, '').replace(/ي/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[ａ-ｚ]/gu, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  const words = normalized.match(/\p{L}+/gu) ?? [];
  if (new Set(words).size < 6) return false;
  const letters = words.join('');
  if (Array.from(letters).length < 48) return false;
  if (/(^| )(test|testing|demo|dummy|placeholder|draft|sample|todo|tbd|تست|تستی|پیشنویس)( |$)/u.test(words.join(' '))) return false;
  return !/loremipsum|placeholder|لورمایپسوم|پیشنویس|متنآزمایشی|قراردادآزمایشی|قراردادتستی|متننمونه|نمونهقرارداد|متنقرارداددراینجا/u.test(letters);
}

export function isContractRevision(value: unknown): value is ContractRevision {
  if (!value || typeof value !== 'object') return false;
  const { version, text } = value as Partial<ContractRevision>;
  return typeof version === 'number' && Number.isSafeInteger(version) && version > 0 && typeof text === 'string';
}

export function isUsableContract(value: unknown): value is ContractRevision {
  return isContractRevision(value) && value.available !== false && isContractText(value.text);
}

function readRevision(data: ContractResponse, party: ContractParty, admin = false): ContractRevision {
  const revision = { version: data[`${party}ContractVersion`], text: data[`${party}ContractText`] };
  const available = data[`${party}ContractAvailable`] === true;
  if (!isContractRevision(revision)) {
    if (admin) throw new Error('نسخه‌های قرارداد دریافت نشدند.');
    return { version: 0, text: '', available: false };
  }
  const valid = isContractText(revision.text);
  return { version: revision.version, text: valid && (available || admin) ? revision.text : '', available: available && valid };
}

async function publicContracts() {
  const result = await apiRequest<ContractResponse>('/platform/contracts', { cache: 'no-store' });
  const seller = readRevision(result, 'seller');
  const supplier = readRevision(result, 'supplier');
  return {
    sellerContractVersion: seller.version, sellerContractText: seller.text,
    supplierContractVersion: supplier.version, supplierContractText: supplier.text,
  };
}

export const contractApi = {
  publicContracts,

  async supplierContract() {
    const { supplierContractVersion, supplierContractText } = await publicContracts();
    if (!supplierContractText) throw new Error('متن قرارداد تأمین‌کننده در دسترس نیست.');
    return { supplierContractVersion, supplierContractText };
  },

  async sellerContract() {
    const { sellerContractVersion, sellerContractText } = await publicContracts();
    if (!sellerContractText) throw new Error('متن قرارداد فروشنده در دسترس نیست.');
    return { sellerContractVersion, sellerContractText };
  },

  async adminContracts(signal?: AbortSignal): Promise<Record<ContractParty, AdminContractRevision>> {
    const result = await apiRequest<ContractResponse>('/admin/settings/contracts', { auth: true, signal });
    const forEditor = (party: ContractParty) => {
      const current = readRevision(result, party, true);
      const proposal = result[`${party}ContractProposal`];
      if (!current.text && !current.available && isContractText(proposal)) return { ...current, proposal };
      return current;
    };
    return { seller: forEditor('seller'), supplier: forEditor('supplier') };
  },

  async publish(party: ContractParty, expectedVersion: number, text: string, approved: boolean): Promise<ContractRevision> {
    if (!approved || !isUsableContract({ version: expectedVersion, text })) throw new Error('فقط متن کامل و تأییدشده قابل انتشار است.');
    const result = await apiRequest<unknown>('/admin/settings/contracts', {
      method: 'POST', auth: true, body: JSON.stringify({ party, expectedVersion, text, approved }),
    });
    if (!isUsableContract(result) || result.available !== true || result.text !== text) throw new Error('تأیید انتشار از سرور دریافت نشد.');
    return result;
  },
};
