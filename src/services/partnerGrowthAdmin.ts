import { apiRequest } from './apiClient';

export const leadStatuses = {new:'جدید', contacted:'تماس گرفته شد', closed:'بسته‌شده'};
export type LeadStatus = keyof typeof leadStatuses;
export type Lead = {
  id:string; role:'seller'|'supplier'; mobile:string; businessName:string; page:string; status:LeadStatus;
  utmSource:string; utmMedium:string; utmCampaign:string; utmContent:string;
  createdAt:string; consentedAt:string; updatedAt:string;
};
export type CampaignQueue = {total:number; leads:Lead[]};
export const pageSize = 25;
const admin = '/admin/partner-campaign/';
const adminOptions = {auth:true, cache:'no-store'} as const;
export async function readQueue(signal:AbortSignal,status:LeadStatus|'',page:number) {
  const query = new URLSearchParams({limit:String(pageSize),offset:String(page*pageSize)});
  if (status) query.set('status',status);
  const result = await apiRequest<CampaignQueue>(admin+'leads?'+query,{...adminOptions,signal});
  if (!Number.isSafeInteger(result?.total) || result.total<0 || !Array.isArray(result?.leads) ||
    !result.leads.every(item=>/^(seller|supplier)$/.test(item.role) && /^09[0-9]{9}$/.test(item.mobile) &&
      Object.hasOwn(leadStatuses,item.status) && Number.isFinite(Date.parse(item.consentedAt)))) {
    throw new Error('دریافت درخواست‌ها انجام نشد.');
  }
  return result;
}

export async function saveStatus(id:string, status:LeadStatus, signal:AbortSignal) {
  const result = await apiRequest<{success:boolean}>(admin+'leads',{
    ...adminOptions,signal,method:'PATCH',body:JSON.stringify({id,status}),
  });
  if (!result?.success) throw new Error('وضعیت ذخیره نشد.');
}

export const conversionSteps = {
  landing_view:'بازدید از لندینگ', cta_clicked:'کلیک برای شروع', signup_started:'شروع ثبت‌نام',
  otp_verified:'تأیید شماره با پیامک', signup_completed:'تکمیل ثبت‌نام', store_created:'ساخت فروشگاه',
  first_product_added:'افزودن اولین محصول', first_order_paid:'اولین سفارش پرداخت‌شده',
  first_product_submitted:'ثبت اولین محصول', first_product_approved:'تأیید اولین محصول',
};
export type ConversionReport = Record<'seller'|'supplier',Array<{event:keyof typeof conversionSteps; count:number}>>;

export async function readFunnel(signal:AbortSignal) {
  const result = await apiRequest<ConversionReport>(admin+'funnel',{...adminOptions,signal});
  if (![result?.seller,result?.supplier].every(rows=>Array.isArray(rows) && rows.length &&
    rows.every(row=>Object.hasOwn(conversionSteps,row.event) && Number.isSafeInteger(row.count) && row.count>=0))) {
    throw new Error('گزارش ناقص است.');
  }
  return result;
}
