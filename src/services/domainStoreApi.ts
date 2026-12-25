import { withRequestDeadline } from './requestDeadline';

/**
 * Resolves the storefront that owns the current custom domain.
 *
 * This runs before React mounts, so it intentionally does not use the
 * authenticated API client.  A single short retry makes a transient edge
 * connection reset recoverable while keeping an unknown domain a normal
 * (unscoped) platform route.
 */
export type DomainStoreResolution = { slug: string } | null;

const LOOKUP_TIMEOUT_MS = 4_000;

async function lookupDomainStore(signal: AbortSignal): Promise<DomainStoreResolution> {
  const response = await fetch('/api/v1/domain-store', {
    signal,
    headers: { Accept: 'application/json' },
  });

  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`domain store lookup failed (${response.status})`);

  const body = await response.json() as { slug?: unknown };
  if (typeof body.slug !== 'string' || !body.slug.trim()) {
    throw new Error('domain store response is incomplete');
  }
  return { slug: body.slug.trim() };
}

/**
 * A custom-domain lookup is safe to retry because it is read-only.  Do not
 * retry a confirmed 404: that is the expected answer for a platform domain.
 */
export async function resolveDomainStore(): Promise<DomainStoreResolution> {
  const lookup = () => withRequestDeadline(LOOKUP_TIMEOUT_MS, null, lookupDomainStore);
  try {
    return await lookup();
  } catch {
    return await lookup();
  }
}
