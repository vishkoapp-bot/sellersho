import { apiRequest, isMockMode } from './apiClient';

const storageKey = 'sellersho:view-token';
const tehranDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', dateStyle: 'short' });
let daily: { day: string; token: string } | undefined;

function dailyViewToken() {
  const day = tehranDay.format(new Date());
  if (daily?.day === day) return daily.token;
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved?.startsWith(day + ':')) {
      const token = saved.slice(day.length + 1);
      if (/^[a-f0-9]{32}$/.test(token)) {
        daily = { day, token };
        return token;
      }
    }
  } catch { /* Continue with a token for the current page. */ }
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
  daily = { day, token };
  try { localStorage.setItem(storageKey, day + ':' + token); } catch { /* Storage may be disabled. */ }
  return token;
}

export async function recordStorefrontView(storeSlug: string, productId?: string) {
  if (isMockMode() || window.parent !== window) return;
  await apiRequest('/views/events', {
    method: 'POST',
    body: JSON.stringify({ storeSlug, productId, kind: productId ? 'product' : 'store', token: dailyViewToken() }),
    timeout: 5000,
  });
}
