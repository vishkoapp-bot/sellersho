export type TapinCheck = { kind: 'active' | 'inactive' | 'invalid' | 'error'; message: string };

function tapinConnectionMessage(code: number | undefined, fallback: string): string {
  switch (code) {
    case 332: return 'تاپین توکن ذخیره‌شده را نمی‌شناسد. یک توکن معتبر از پنل تاپین بگیر و دوباره ذخیره و آزمایش کن.';
    case 337: return 'تاپین مجوز این عملیات را نداده است. دسترسی توکن به همین فروشگاه و سرویس تیپاکس را در پنل تاپین بررسی کن.';
    case 338: return 'تاپین فروشگاه فعالی برای این شناسه پیدا نکرد. شناسهٔ فروشگاه فعالِ متصل به توکن را بررسی کن.';
    case 30129: return 'تیپاکس برای این فروشگاه فعال نیست. فعال‌سازی را از پشتیبانی تاپین پیگیری کن.';
    default: return fallback;
  }
}

export function readTapinCheck(result: { ok: boolean; serviceActive?: boolean; providerCode?: number; message: string; error?: string }): TapinCheck {
  if (result?.ok === true && result.serviceActive === true) {
    return { kind: 'active', message: result.message };
  }
  if ((result?.ok === true && result.serviceActive === false) || result?.providerCode === 30129) {
    return { kind: 'inactive', message: tapinConnectionMessage(30129, result.message) };
  }
  if (result?.ok === false) {
    return { kind: 'invalid', message: tapinConnectionMessage(result.providerCode, result.message || result.error || 'اتصال تاپین تأیید نشد.') };
  }
  return { kind: 'error', message: 'پاسخ بررسی اتصال تاپین کامل نبود. دوباره تلاش کن.' };
}
