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

export function reportFrontendException(error: unknown, component = 'window') {
  const token=tokenStore.getToken();
  if(!token||typeof window==='undefined')return;
  const err=error instanceof Error?error:new Error(String(error));
  reportClientFailure(token,monitorRequestId(),window.location.pathname,'CLIENT',0,{name:err.name,message:`${component}: ${err.message}\n${err.stack||''}`});
}

if(typeof window!=='undefined' && !(window as any).__sellershoMonitorHandlers){
  (window as any).__sellershoMonitorHandlers=true;
  window.addEventListener('error',event=>reportFrontendException(event.error||event.message,'window.error'));
  window.addEventListener('unhandledrejection',event=>reportFrontendException(event.reason,'unhandledrejection'));
}

export const isMockMode = (): boolean => {
  return import.meta.env.VITE_USE_MOCK === 'true';
};

const API_BASE = '/api/v1';
const DEFAULT_TIMEOUT_MS = 15000;
let monitorHeartbeatAt = 0;
let monitorSessionToken = '';
let monitorSessionRef = '';
let monitorLastInteractionAt = Date.now();
let monitorHeartbeatTimer: number | undefined;

function monitorRequestId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `web-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function reportClientFailure(token: string, id: string, endpoint: string, method: string, status: number, error: unknown) {
  if (endpoint.startsWith('/admin/monitoring/') || endpoint.startsWith('/monitoring/')) return;
  const err = error as { name?: string; message?: string };
  const message = (err?.message || 'API request failed').slice(0, 400);
  const payload = JSON.stringify({requestId:id,route:typeof location==='undefined'?'':location.pathname,pageUrl:typeof location==='undefined'?'':location.pathname,
    component:'apiClient',endpoint:endpoint.split('?')[0].slice(0,300),method:method.slice(0,10),action:'api_request',message,errorCode:err?.name||'',status,stack:'',appVersion:import.meta.env.VITE_APP_VERSION||'',commitSHA:import.meta.env.VITE_COMMIT_SHA||''});
  void fetch(`${API_BASE}/monitoring/errors`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'X-Request-ID':id},body:payload,keepalive:true}).catch(()=>undefined);
}

function reportClientActivity(token:string,id:string,endpoint:string,method:string,status:number,durationMs:number){
  if(endpoint.startsWith('/admin/monitoring/')||endpoint.startsWith('/monitoring/'))return;
  void fetch(`${API_BASE}/monitoring/activity`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'X-Request-ID':id},
    body:JSON.stringify({requestId:id,route:typeof location==='undefined'?'':location.pathname,endpoint:endpoint.split('?')[0].slice(0,300),method:method.slice(0,10),status,durationMs:Math.round(durationMs),action:'api_request'}),keepalive:true}).catch(()=>undefined);
}

function sendMonitoringHeartbeat(token: string) {
  if (typeof window==='undefined') return;
  if(monitorSessionToken!==token){monitorSessionToken=token;monitorSessionRef=monitorRequestId();monitorHeartbeatAt=0;}
  if(Date.now()-monitorHeartbeatAt<60000)return;
  monitorHeartbeatAt=Date.now();
  const ref=monitorSessionRef;
  const ua=navigator.userAgent;
  const browser=/Edg\//.test(ua)?'Edge':/Firefox\//.test(ua)?'Firefox':/Chrome\//.test(ua)?'Chrome':/Safari\//.test(ua)?'Safari':'Other';
  const os=/Windows/.test(ua)?'Windows':/Android/.test(ua)?'Android':/iPhone|iPad/.test(ua)?'iOS':/Mac OS/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'Other';
  const payload=JSON.stringify({sessionRef:ref,route:location.pathname,device:/Mobile|Android|iPhone/.test(ua)?'mobile':'desktop',browser,os,expiresAt:new Date(Date.now()+30*60*1000).toISOString()});
  void fetch(`${API_BASE}/monitoring/heartbeat`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'X-Request-ID':monitorRequestId()},body:payload,keepalive:true}).catch(()=>undefined);
}

function startMonitoringHeartbeat() {
  if(typeof window==='undefined'||monitorHeartbeatTimer!==undefined)return;
  for(const name of ['pointerdown','keydown','touchstart','scroll'])window.addEventListener(name,()=>{monitorLastInteractionAt=Date.now()},{passive:true});
  monitorHeartbeatTimer=window.setInterval(()=>{
    const token=tokenStore.getToken();
    if(token&&document.visibilityState==='visible'&&Date.now()-monitorLastInteractionAt<120000)sendMonitoringHeartbeat(token);
  },60000);
}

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

  const requestId = monitorRequestId();
  reqHeaders['X-Request-ID'] = requestId;

  const url = endpoint.startsWith('http')
    ? endpoint
    : `${API_BASE}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  let response: Response;
  const requestStartedAt = performance.now();
  try {
    response = await fetch(url, {
      ...rest,
      headers: reqHeaders,
      signal,
    });
  } catch (err: any) {
    if(auth&&reqHeaders['Authorization']&&['POST','PUT','PATCH','DELETE'].includes(String(rest.method||'GET').toUpperCase()))reportClientActivity(reqHeaders['Authorization'].replace(/^Bearer\s+/,''),requestId,endpoint,String(rest.method||'GET'),0,performance.now()-requestStartedAt);
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      const failure=new ApiError(0, 'پاسخی از سرور دریافت نشد؛ لطفاً دوباره تلاش کنید.');
      if(auth&&reqHeaders['Authorization'])reportClientFailure(reqHeaders['Authorization'].replace(/^Bearer\s+/,''),requestId,endpoint,String(rest.method||'GET'),0,failure);
      throw failure;
    }
    const failure=new ApiError(0, `خطای ارتباط با سرور: ${err.message || 'شبکه در دسترس نیست'}`);
    if(auth&&reqHeaders['Authorization'])reportClientFailure(reqHeaders['Authorization'].replace(/^Bearer\s+/,''),requestId,endpoint,String(rest.method||'GET'),0,failure);
    throw failure;
  }
  if(auth&&reqHeaders['Authorization']){startMonitoringHeartbeat();sendMonitoringHeartbeat(reqHeaders['Authorization'].replace(/^Bearer\s+/,''));}
  const durationMs=performance.now()-requestStartedAt;
  if(auth&&reqHeaders['Authorization']&&(['POST','PUT','PATCH','DELETE'].includes(String(rest.method||'GET').toUpperCase())||response.status>=500||durationMs>=1000))reportClientActivity(reqHeaders['Authorization'].replace(/^Bearer\s+/,''),requestId,endpoint,String(rest.method||'GET'),response.status,durationMs);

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
    const failure=new ApiError(response.status, toUserFacingErrorMessage(data, response.status), data);
    if(auth&&response.status>=500&&reqHeaders['Authorization'])reportClientFailure(reqHeaders['Authorization'].replace(/^Bearer\s+/,''),requestId,endpoint,String(rest.method||'GET'),response.status,failure);
    throw failure;
  }

  return data as T;
}
