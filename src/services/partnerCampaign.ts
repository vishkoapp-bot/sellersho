import { apiRequest } from './apiClient';
import { isUploadPath } from './contentPolicy';

export type CampaignState = 'upcoming'|'active'|'ended'|'full';
export type CampaignContent = {
  title:string;
  about:string;
  operationsImage?:string;
  operationsCaption?:string;
  privacyNotice?:string;
  returnsPolicy?:string;
  supportPhone:string;
  supplierCommission:string;
  supplierSettlement:string;
  sellerBenefits:string[];
  supplierBenefits:string[];
};

export type LaunchProgress = {
  content: CampaignContent;
  serverNow: string;
  sellerState: CampaignState;
  supplierState: CampaignState;
  startedAt: string;
  endsAt: string;
  daysRemaining: number;
  sellerRemaining: number;
  supplierRemaining: number;
  sellerUnits: number;
  supplierUnits: number;
};

export type LaunchSettings = LaunchProgress & { durationDays: number; revision: number; draft?: CampaignContent };

function checked<T extends LaunchProgress>(data: T): T {
  if (!data || ![data.daysRemaining, data.sellerRemaining, data.supplierRemaining, data.sellerUnits, data.supplierUnits]
    .every(value => Number.isSafeInteger(value) && value >= 0)
    || !Number.isFinite(Date.parse(data.serverNow))
    || ![data.sellerState,data.supplierState].every(state => ['active','upcoming','ended','full'].includes(state))
    || !data.content || ![data.content.sellerBenefits,data.content.supplierBenefits].every(list =>
      Array.isArray(list) && list.length <= 6 && list.every(item => typeof item === 'string' && item.trim()))
    || ![data.content.about,data.content.title,data.content.supplierCommission,data.content.supplierSettlement,
      data.content.supportPhone].every(text=>typeof text === 'string')
    || ![data.content.operationsCaption,data.content.privacyNotice,data.content.returnsPolicy].every(value =>
      value === undefined || (typeof value === 'string' && value.length <= 1000))
    || (!!data.content.operationsImage !== !!data.content.operationsCaption)
    || (data.content.operationsImage !== undefined && data.content.operationsImage !== '' && !isUploadPath(data.content.operationsImage,'banners'))
    || (data.content.supportPhone && !/^0[1-9][0-9]{9}$/.test(data.content.supportPhone))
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

export async function launchSettings(signal: AbortSignal, edit?: Pick<LaunchSettings, 'durationDays' | 'revision' | 'draft'> & {content?:CampaignContent}) {
  const data = checked(await apiRequest<LaunchSettings>('/admin/settings/partner-campaign', {
    auth: true, signal, cache: 'no-store', method: edit ? 'PUT' : 'GET',
    body: edit ? JSON.stringify(edit) : undefined,
  }));
  if (!Number.isSafeInteger(data.durationDays) || data.durationDays < 1 || data.durationDays > 365 ||
      !Number.isSafeInteger(data.revision) || data.revision < 1) throw new Error('تنظیمات کمپین کامل نیست.');
  if (data.draft) checked({ ...data, content:data.draft });
  return data;
}
