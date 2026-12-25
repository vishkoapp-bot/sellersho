const DRAFT_KEY = 'sellersho:supplier-propose-draft:v1';
export const DRAFT_VERSION = 1;

export function proposeDraftKey(supplierId?: string, token?: string): string | undefined {
  if (!supplierId || !token) return undefined;
  try {
    // Only used to partition local drafts. Authorization remains server-side.
    const { userId } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof userId === 'string' && userId) return `${DRAFT_KEY}:${JSON.stringify([supplierId, userId])}`;
  } catch { /* do not fall back to a shared draft */ }
  return undefined;
}

export function hasProposalDraft(supplierId?: string, token?: string) {
  const key = proposeDraftKey(supplierId, token);
  if (!key) return false;
  try {
    return JSON.parse(localStorage.getItem(key) || 'null')?.version === DRAFT_VERSION;
  } catch {
    return false;
  }
}
