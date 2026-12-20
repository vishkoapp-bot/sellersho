// A short-lived hint for this browser tab, never a draft mutation. Always
// revalidate with the authenticated candidate endpoint in the destination store.
const key = 'sellersho:campaign:choice';

export function rememberProduct(id: string) {
  if (!/^[A-Za-z0-9_-]{1,50}$/.test(id)) return;
  try { sessionStorage.setItem(key, JSON.stringify({id, until:Date.now()+30*60_000})); } catch { /* optional */ }
}

export function chosenProduct(): string | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved?.until > Date.now() && typeof saved.id === 'string' && /^[A-Za-z0-9_-]{1,50}$/.test(saved.id)) return saved.id;
  } catch { /* blocked or stale storage */ }
}

export function forgetProduct() {
  try { sessionStorage.removeItem(key); } catch { /* optional */ }
}
