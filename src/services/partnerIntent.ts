import { apiRequest } from './apiClient';

// Attribution is optional. A campaign intent never grants access or selects an OTP role.
export type SignupIntent = { sessionId:string; role:'seller'|'supplier' };
let intent: SignupIntent | undefined;
let expiresAt = 0;

export function beginPartnerSignup(next: SignupIntent) {
  intent = next;
  expiresAt = Date.now() + 15 * 60_000;
}

export function partnerOtpIntent(storeSlug?: string) {
  if (!intent || storeSlug || Date.now() >= expiresAt || typeof window === 'undefined') return;
  const path = location.pathname.replace(/\/$/, '');
  if (intent.role === 'supplier' ? path === '/become-supplier' || path === '/supplier' : path === '/become-seller') {
    return intent;
  }
}

export function clearPartnerIntent() {
  intent = undefined;
  expiresAt = 0;
}

const sessionKey = 'sellersho:campaign:visit';
const tagsKey = 'sellersho:campaign:tags';
let localId: string | undefined;
let localTags: Record<string,string> | undefined;
export function newVisit() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = 64 | (bytes[6] & 15);
  bytes[8] = 128 | (bytes[8] & 63);
  return Array.from(bytes, (byte,i) => ([4,6,8,10].includes(i) ? '-' : '') + byte.toString(16).padStart(2,'0')).join('');
}

export function visitId() {
  if (localId) return localId;
  try {
    const id = sessionStorage.getItem(sessionKey) || '';
    if (/^[a-f0-9]{8}(?:-[a-f0-9]{4})-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) return localId = id;
    localId = newVisit();
    sessionStorage.setItem(sessionKey, localId);
  } catch { localId ??= newVisit(); }
  return localId;
}

export function partnerAttribution(tags:Record<string,string>) {
  if (Object.keys(tags).length) {
    localTags = tags;
    try { sessionStorage.setItem(tagsKey,JSON.stringify(tags)); } catch { /* use the in-page copy */ }
  }
  if (!localTags) {
    try { localTags = JSON.parse(sessionStorage.getItem(tagsKey) || '{}'); } catch { /* first visit */ }
  }
  return localTags ?? {};
}

// Passwordless login clears only the short OTP intent. A true logout
// also starts a fresh anonymous journey, including when storage is blocked.
export function endPartnerVisit() {
  clearPartnerIntent();
  localId = undefined;
  localTags = undefined;
  try {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(tagsKey);
  } catch { /* storage unavailable */ }
}
export function recordSellerStoreLinkShared() {
  if (navigator.doNotTrack === '1' || (navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl) return;
  void apiRequest('/seller/partner-campaign/shared-store', {
    method:'POST', auth:true, timeout:4500, keepalive:true,
  }).catch(()=>{ /* Finding customers does not depend on reporting. */ });
}
