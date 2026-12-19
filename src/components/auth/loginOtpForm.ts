import type { ChangeEvent, ClipboardEvent } from 'react';
import { ApiError } from '../../services/apiClient';
import { normalizeDigits } from '../../utils/validators';

export const normalizeOtpInput = (value: string) => normalizeDigits(value).replace(/\D/g, '').slice(0, 4);

// The browser applies maxLength before onChange. Handle a whole copied code
// before it truncates Persian digits separated by spaces or direction marks.
export function loginOtpInput(onCode: (code: string) => void) {
  return {
    type: 'text',
    inputMode: 'numeric' as const,
    autoComplete: 'one-time-code',
    dir: 'ltr',
    maxLength: 4,
    onChange: (event: ChangeEvent<HTMLInputElement>) => onCode(normalizeOtpInput(event.target.value)),
    onPaste: (event: ClipboardEvent<HTMLInputElement>) => {
      if (event.currentTarget.readOnly || event.currentTarget.disabled) return;
      const digits = normalizeDigits(event.clipboardData.getData('text/plain')).replace(/\D/g, '');
      if (digits.length !== 4) return;
      event.preventDefault();
      onCode(digits);
    },
  };
}

export function otpSendError(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.status === 429) return 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.';
    if (cause.status === 503) return 'سرویس پیامک موقتاً در دسترس نیست. کمی بعد دوباره تلاش کنید.';
    if (cause.status === 502) return 'ارسال پیامک انجام نشد. دوباره تلاش کنید.';
    if (cause.status === 0) return 'اتصال اینترنت را بررسی کنید و دوباره درخواست کد بدهید.';
  }
  return 'ارسال پیامک انجام نشد. شماره را بررسی کنید و دوباره تلاش کنید.';
}
