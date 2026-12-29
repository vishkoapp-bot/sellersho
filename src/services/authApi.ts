import { ApiError, apiRequest } from './apiClient';
import { clearPartnerIntent, partnerOtpIntent } from './partnerIntent';
import { normalizeIranianMobile } from '../utils/validators';

export interface OTPSendResponse {
  success: boolean;
  mobile: string;
  expiresIn: number;
  resendAfter?: number;
  message: string;
  delivery?: 'sent' | 'pending';
}

export const pendingOtpNotice = 'وضعیت ارسال مشخص نیست. اگر پیامک را دریافت کرده‌اید، همان کد را وارد کنید.';
const MAX_OTP_ADMISSION_RETRIES = 2;

export interface UserSummary {
  id: string;
  mobile: string;
  fullName: string;
  role: string;
  capabilities?: string[];
}

export interface OTPVerifyResponse {
  success: boolean;
  token: string;
  user: UserSummary;
}

export interface UserClaims {
  userId: string;
  mobile: string;
  fullName: string;
  role: string;
  capabilities?: string[];
}

export const authApi = {
  sendOTP: async (mobile: string): Promise<OTPSendResponse> => {
    const normalizedMobile = normalizeIranianMobile(mobile);
    const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
    const startedOffline = offline();
    const pending = (expiresIn = 120, resendAfter?: number): OTPSendResponse => ({
      success: true, mobile: normalizedMobile, expiresIn, resendAfter, delivery: 'pending', message: pendingOtpNotice,
    });
    const body = JSON.stringify({ mobile: normalizedMobile, partner: partnerOtpIntent() });
    for (let retries = 0; ; retries++) {
      try {
        const response = await apiRequest<OTPSendResponse>('/auth/otp/send', { method: 'POST', body });
        return response?.success === true ? response : pending();
      } catch (cause) {
        if (!(cause instanceof ApiError)) throw cause;
        const retryAfter = cause.body?.retryAfterSeconds;
        if (cause.status === 503 && cause.body?.code === 'otp_unavailable' &&
            Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 2 &&
            retries < MAX_OTP_ADMISSION_RETRIES && !offline()) {
          // Only the server's admission refusal guarantees that SMS delivery
          // was never attempted. Jitter spreads retries over new rate slots.
          const delay = retryAfter * 1000 + Math.floor(Math.random() * 1500);
          await new Promise(resolve => setTimeout(resolve, delay));
          if (offline()) throw cause;
          continue;
        }
        if (cause.status === 429 && cause.body?.code === 'otp_resend_cooldown' && Number.isInteger(cause.body.expiresIn) && cause.body.expiresIn >= 0) {
          return pending(cause.body.expiresIn, cause.body.resendAfter);
        }
        // A stale connectivity flag alone must not block a working request.
        if (cause.status === 0 && startedOffline && offline()) throw cause;
        // A proxy timeout or lost browser response can happen after delivery.
        // Let the user verify any received code without sending another SMS.
        if (cause.status === 0 || cause.status === 504 || (cause.status === 502 && cause.body?.code !== 'otp_delivery_failed')) {
          return pending();
        }
        throw cause;
      }
    }
  },

  verifyOTP: async (
    mobile: string,
    code: string,
    role?: string,
    storeSlug?: string
  ): Promise<OTPVerifyResponse> => {
    const result = await apiRequest<OTPVerifyResponse>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ mobile: normalizeIranianMobile(mobile), code, role, storeSlug, partner: partnerOtpIntent(storeSlug) }),
    });
    if (result.success) clearPartnerIntent();
    return result;
  },

  registerSupplier: async (payload: {
    company_name: string;
    contact_person: string;
    phone: string;
    email: string;
    warehouse_city: string;
    accepted_contract_version: number;
  }, signedIn = false): Promise<{ success: boolean; supplierId: string }> => {
    return apiRequest<{ success: boolean; supplierId: string }>(signedIn ? '/auth/supplier/activate' : '/auth/supplier/register', {
      method: 'POST',
      auth: signedIn,
      body: JSON.stringify(payload),
    });
  },

  activateCustomer: () => apiRequest<{ success: boolean }>('/auth/customer/activate', { method: 'POST', auth: true }),

  getMe: async (signal?: AbortSignal): Promise<UserClaims> => {
    return apiRequest<UserClaims>('/auth/me', {
      method: 'GET',
      auth: true,
      signal,
      timeout: 6000,
    });
  },

  logout: async (token: string): Promise<void> => {
    const response = await apiRequest<{ success: boolean }>('/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      keepalive: true,
      timeout: 5000,
    });
    if (response?.success !== true) throw new Error('Logout was not acknowledged');
  },

  updateProfileName: (fullName: string): Promise<UserClaims> =>
    apiRequest<UserClaims>('/auth/me', { method: 'PATCH', auth: true, body: JSON.stringify({ fullName }) }),

  getSupplierProfile: async (): Promise<{ id: string; company_name: string; warehouse_city: string; ownerContact?: { fullName: string; email: string } | null; permissions: string[]; signedContractVersion?: number | null; warehouse_city_confirmed?: boolean; logo_url?: string | null }> => {
    return apiRequest<{ id: string; company_name: string; warehouse_city: string; ownerContact?: { fullName: string; email: string } | null; permissions: string[]; signedContractVersion?: number | null; warehouse_city_confirmed?: boolean; logo_url?: string | null }>('/supplier/profile', { method: 'GET', auth: true });
  },
};
