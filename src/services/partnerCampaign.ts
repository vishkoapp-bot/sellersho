import { apiRequest } from './apiClient';

export type LaunchProgress = {
  startedAt: string;
  endsAt: string;
  daysRemaining: number;
  sellerRemaining: number;
  supplierRemaining: number;
  sellerUnits: number;
  supplierUnits: number;
};

export type LaunchSettings = LaunchProgress & { durationDays: number; revision: number };

function checked<T extends LaunchProgress>(data: T): T {
  if (!data || ![data.daysRemaining, data.sellerRemaining, data.supplierRemaining, data.sellerUnits, data.supplierUnits]
    .every(value => Number.isSafeInteger(value) && value >= 0)
    || !data.sellerUnits || !data.supplierUnits || !(Date.parse(data.endsAt) > Date.parse(data.startedAt))) {
    throw new Error('اطلاعات کمپین کامل نیست.');
  }
  return data;
}

export async function readLaunchProgress(signal: AbortSignal) {
  return checked(await apiRequest<LaunchProgress>('/public/partner-campaign', { signal, timeout: 6000, cache: 'no-store' }));
}

// The clock counts Tehran calendar days. The API end is the first instant
// outside the campaign, so the public "through" date is the previous day.
export function campaignEndDate(data: LaunchProgress, shiftDays = 0) {
  const end = Date.parse(data.endsAt) - 1 + shiftDays * 86400000;
  return new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long', year: 'numeric' }).format(end);
}

export async function launchSettings(signal: AbortSignal, edit?: Pick<LaunchSettings, 'durationDays' | 'revision'>) {
  const data = checked(await apiRequest<LaunchSettings>('/admin/settings/partner-campaign', {
    auth: true, signal, cache: 'no-store', method: edit ? 'PUT' : 'GET',
    body: edit ? JSON.stringify(edit) : undefined,
  }));
  if (!Number.isSafeInteger(data.durationDays) || data.durationDays < 1 || data.durationDays > 365 ||
      !Number.isSafeInteger(data.revision) || data.revision < 1) throw new Error('تنظیمات کمپین کامل نیست.');
  return data;
}
