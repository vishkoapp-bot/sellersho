/**
 * Production API Client for Seler-Sho Platform
 * Direct integration with Go Backend Core on /api/v1 (Port 8080 via Vite Proxy)
 */

import { withRequestDeadline } from './requestDeadline';

export class ApiError extends Error {
  public status: number;
  public body: any;

  constructor(status: number, message: string, body: any = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

const panelAccessDenied = 'این شماره به این پنل دسترسی ندارد. شمارهٔ دیگری وارد کنید.';

export const API_ERROR_MESSAGE_FA: Record<string, string> = {
  'Resource does not belong to your supplier': 'دسترسی به این مورد ممکن نیست.',
  'Shipment is not ready for shipping': 'این سفارش آماده ارسال نیست.',
  'Order cannot be cancelled': 'این سفارش در وضعیت فعلی قابل لغو نیست.',
  'Unauthorized': 'نشست شما تمام شده؛ دوباره وارد شوید.',
  'Requested role must already be provisioned': panelAccessDenied,
  'Requested role is not an active capability': panelAccessDenied,
  'Account is disabled': 'این حساب غیرفعال است. برای پیگیری با پشتیبانی تماس بگیرید.',
  'Supplier profile not found': 'پروفایل تأمین‌کننده پیدا نشد.',
  'Supplier scope required': 'دسترسی تأمین‌کننده برقرار نیست.',
  'Discount code is invalid or expired': 'کد تخفیف نامعتبر یا منقضی شده است.',
  coupon_user_limit_reached: 'سقف استفادهٔ حساب شما از این کد تخفیف پر شده است.',
  coupon_exhausted: 'سقف کل استفاده از این کد تخفیف پر شده است.',
  coupon_invalid: 'این کد تخفیف برای کالاهای سبد قابل استفاده نیست.',
  coupon_changed: 'شرایط این کد تخفیف تغییر کرده است. دوباره آن را بررسی کنید.',
  insufficient_stock: 'موجودی یکی از کالاها برای تعداد انتخاب‌شده کافی نیست. تعداد را در سبد خرید بررسی کنید.',
  inventory_origin_unavailable: 'موجودی قابل ارسال کافی نیست. کالاها و تعدادشان را در سبد بررسی کنید و هزینهٔ ارسال را دوباره بگیرید.',
  payment_origin_unavailable: 'موجودی انبار این سفارش تغییر کرده است. سفارش پرداخت‌نشده را لغو کنید و خرید را دوباره ثبت کنید.',
  stock_below_held: 'تعداد واردشده از موجودی رزروشده یا نگهداری‌شده در انبارهای دیگر کمتر است.',
  shipment_source_stock_insufficient: 'موجودی قابل رزرو در انبار مبدأ برای تعداد واردشده کافی نیست.',
  shipment_unit_coverage_gap: 'تعداد واحدهای دارای کد در انبار مبدأ برای این انتقال کافی نیست.',
  shipment_source_conflict: 'اطلاعات مبدأ محموله با موجودی ثبت‌شده سازگار نیست.',
};

export function toUserFacingErrorMessage(raw: unknown, status: number): string {
  const fallback = 'خطایی رخ داد؛ دوباره تلاش کنید.';
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  if (typeof data !== 'object' || data === null) return fallback;

  const { error, message } = data as { error?: unknown; message?: unknown };
  const extracted = typeof error === 'string' ? error : message;
  if (typeof extracted !== 'string') return fallback;

  if (Object.hasOwn(API_ERROR_MESSAGE_FA, extracted)) {
    return API_ERROR_MESSAGE_FA[extracted];
  }
  return /[\u0600-\u06FF]/.test(extracted) ? extracted : fallback;
}

// Token Storage and Session Management
const TOKEN_KEY = 'seler_sho_jwt_token';
let onUnauthorizedCallback: (() => void) | null = null;
let sessionGeneration = 0;

export const tokenStore = {
  key: TOKEN_KEY,
  getGeneration: (): number => sessionGeneration,
  invalidateRequests: (): void => { sessionGeneration++; },
  getToken: (): string | null => {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(TOKEN_KEY);
  },
  setToken: (token: string): void => {
    if (typeof window === 'undefined') return;
    sessionGeneration++;
    localStorage.setItem(TOKEN_KEY, token);
    window.dispatchEvent(new Event('drup-session-changed'));
  },
  clearToken: (): void => {
    if (typeof window === 'undefined') return;
    sessionGeneration++;
    localStorage.removeItem(TOKEN_KEY);
  },
  onUnauthorized: (callback: () => void): void => {
    onUnauthorizedCallback = callback;
  },
};

export const isMockMode = (): boolean => {
  return import.meta.env.VITE_USE_MOCK === 'true';
};

const API_BASE = '/api/v1';
const DEFAULT_TIMEOUT_MS = 15000;

export const getApiBase = (): string => API_BASE;

export interface RequestOptions extends RequestInit {
  auth?: boolean;
  /**
   * A scoped session supplied by an in-progress authenticated flow.  This is
   * intentionally an override, never a fallback persisted by the client;
   * it lets multipart form steps share the same transport/error handling
   * without copying a raw fetch implementation.
   */
  authToken?: string;
  responseType?: 'blob';
  /** حداکثر زمان انتظار پاسخ بر حسب میلی‌ثانیه؛ همراه با signal دستی نیز اعمال می‌شود */
  timeout?: number;
}

export async function apiRequest<T>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<T> {
  const { timeout = DEFAULT_TIMEOUT_MS, signal, ...request } = options;
  return withRequestDeadline(timeout, signal, deadline => dispatchRequest<T>(endpoint, request, deadline));
}

async function dispatchRequest<T>(endpoint: string, options: RequestOptions, signal: AbortSignal): Promise<T> {
  const { auth = false, authToken, headers = {}, responseType, ...rest } = options;

  const reqHeaders: Record<string, string> = {
    ...(rest.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(headers as Record<string, string>),
  };
  const requestGeneration = tokenStore.getGeneration();

  if (auth) {
    const token = authToken ?? tokenStore.getToken();
    if (token) {
      reqHeaders['Authorization'] = `Bearer ${token}`;
    }
  }

  const url = endpoint.startsWith('http')
    ? endpoint
    : `${API_BASE}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...rest,
      headers: reqHeaders,
      signal,
    });
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new ApiError(0, 'پاسخی از سرور دریافت نشد؛ لطفاً دوباره تلاش کنید.');
    }
    throw new ApiError(0, `خطای ارتباط با سرور: ${err.message || 'شبکه در دسترس نیست'}`);
  }

  if (response.status === 401) {
    const requestToken = reqHeaders['Authorization']?.replace(/^Bearer\s+/, '');
    if (auth && requestToken && requestToken === tokenStore.getToken() && requestGeneration === tokenStore.getGeneration()) {
      tokenStore.clearToken();
      window.dispatchEvent(new Event('drup-session-expired'));
      if (onUnauthorizedCallback) {
        onUnauthorizedCallback();
      }
    }
  }

  if (response.ok && responseType === 'blob') {
    return await response.blob() as T;
  }

  let data: any = null;
  const contentType = response.headers.get('content-type');
  if (contentType && contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      // A committed mutation can lose/truncate its response body. This is not
      // an acknowledgement; callers must keep their operation identity for a
      // safe replay. HTTP 204 intentionally has no representation.
      if (response.ok && response.status !== 204) {
        throw new ApiError(0, 'پاسخ سرور کامل دریافت نشد؛ نتیجه درخواست هنوز مشخص نیست.');
      }
      data = null;
    }
  } else {
    data = await response.text();
  }

  if (!response.ok) {
    throw new ApiError(response.status, toUserFacingErrorMessage(data, response.status), data);
  }

  // A proxy can serve the app shell with HTTP 200 for an unmatched write.
  // A queued supplier price change deliberately returns 202 + success:false.
  if (/^(POST|PUT|PATCH|DELETE)$/i.test(rest.method ?? '') && response.status !== 204) {
    const queued = response.status === 202 && data?.status === 'pending_review' && data?.requestId;
    if ((data?.success === false && !queued) || contentType?.includes('text/html')) {
      throw new ApiError(0, 'تأیید ثبت تغییرات از سرور دریافت نشد. وضعیت را دوباره بررسی کنید.', data);
    }
  }

  return data as T;
}
