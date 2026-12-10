import type { TapinConnectionDto, TapinProbeService } from '../../services/supplierApi';

export type TapinCheck = { kind: 'verified' | 'active' | 'inactive' | 'invalid' | 'error'; message: string };

function tapinConnectionMessage(code: number | undefined, fallback: string): string {
  switch (code) {
    case 332: return 'تاپین توکن ذخیره‌شده را نمی‌شناسد. یک توکن معتبر از پنل تاپین بگیر و دوباره ذخیره و آزمایش کن.';
    case 337: return 'تاپین مجوز این عملیات را نداده است. دسترسی توکن به همین فروشگاه و سرویس انتخاب‌شده را در پنل تاپین بررسی کن.';
    case 338: return 'تاپین فروشگاه فعالی برای این شناسه پیدا نکرد. شناسهٔ فروشگاه فعالِ متصل به توکن را بررسی کن.';
    default: return fallback;
  }
}

export function readTapinCheck(result: TapinConnectionDto, service: TapinProbeService = 'tipax'): TapinCheck {
  const incomplete: TapinCheck = { kind: 'error', message: 'پاسخ بررسی سرویس انتخاب‌شده دریافت نشد. دوباره تلاش کن.' };
  if (!result || (result.service ?? 'tipax') !== service) return incomplete;

  if (service === 'post' && result.ok === true) {
    return { kind: 'verified', message: result.message };
  }
  if (service === 'tipax') {
    if (result.ok === true && result.serviceActive === true) {
      return { kind: 'active', message: result.message };
    }
    if ((result.ok === true && result.serviceActive === false) || result.providerCode === 30129) {
      return { kind: 'inactive', message: 'تیپاکس برای این فروشگاه فعال نیست. فعال‌سازی را از پشتیبانی تاپین پیگیری کن.' };
    }
  }
  if (result.ok === false) {
    return { kind: 'invalid', message: tapinConnectionMessage(result.providerCode, result.message || result.error || 'اتصال تاپین تأیید نشد.') };
  }
  return incomplete;
}
