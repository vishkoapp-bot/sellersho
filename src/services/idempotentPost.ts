import { apiRequest, tokenStore } from './apiClient';
import { fingerprintHash, newUuid } from './uuid';

const pending = new Map<string, string>();

export async function postIdempotent<T>(
  endpoint: string,
  payload: object,
  namespace: 'finance' | 'customer-return',
  operation: string,
  decode: (result: unknown) => T,
): Promise<T> {
  const generation = tokenStore.getGeneration();
  // Use the immutable account even after a token refresh. The API independently
  // authenticates the request and checks ownership.
  let principal = `anonymous:${generation}`;
  try {
    const token = tokenStore.getToken();
    if (token) {
      const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (typeof claims.userId === 'string' && claims.userId) principal = claims.userId;
    }
  } catch { /* unauthenticated requests fail server-side */ }

  // Persist the opaque key and a fingerprint, without the request text or token.
  const fingerprint = await fingerprintHash(JSON.stringify([principal, operation, payload]));
  const identity = `sellersho.${namespace}.pending.${fingerprint}`;
  const requireCurrentSession = () => {
    if (tokenStore.getGeneration() !== generation) throw new Error('نشست شما تغییر کرده است. دوباره تلاش کنید.');
  };
  requireCurrentSession();

  let key = pending.get(identity);
  try { key ??= sessionStorage.getItem(identity) ?? undefined; } catch { /* memory fallback */ }
  key ??= newUuid();
  pending.set(identity, key);
  try { sessionStorage.setItem(identity, key); } catch { /* memory fallback */ }

  const response = await apiRequest<unknown>(endpoint, {
    method: 'POST', auth: true, body: JSON.stringify(payload), headers: { 'Idempotency-Key': key },
  });
  requireCurrentSession();
  const result = decode(response);
  if (pending.get(identity) === key) {
    pending.delete(identity);
    try { if (sessionStorage.getItem(identity) === key) sessionStorage.removeItem(identity); } catch { /* memory fallback */ }
  }
  return result;
}
