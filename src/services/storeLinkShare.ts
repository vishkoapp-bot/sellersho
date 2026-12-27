import { apiRequest, isMockMode } from './apiClient';

/**
 * One honest share path for every store-link CTA (roadmap, home card,
 * add-flow done step). Sharing ticks roadmap step 4 for exactly this
 * store via the per-store endpoint; the campaign attribution POST also
 * fires for campaign milestones. When the browser asks not to be tracked
 * (DNT/GPC) or recording fails, the message says so instead of claiming
 * the share was recorded.
 */
export type ShareOutcome = {
  /** The native share action succeeded. Copying does not confirm delivery. */
  shared: boolean;
  /** The per-store tick was recorded on the server. */
  recorded: boolean;
  message: string;
};

export function trackingDisabled(): boolean {
  return navigator.doNotTrack === '1'
    || Boolean((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl);
}

export async function recordStoreLinkShared(slug: string): Promise<boolean> {
  if (isMockMode() || trackingDisabled()) return false;
  try {
    await apiRequest(`/seller/stores/${encodeURIComponent(slug)}/link-shared`, {
      method: 'POST', auth: true, timeout: 4500, keepalive: true,
    });
    // Campaign milestone reporting stays best-effort and separate.
    void apiRequest('/seller/partner-campaign/shared-store', {
      method: 'POST', auth: true, timeout: 4500, keepalive: true,
    }).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

export async function shareStoreLink(slug: string | undefined, url: string): Promise<ShareOutcome> {
  let shared = false;
  let copied = false;
  try {
    if (navigator.share) {
      await navigator.share({ url });
      shared = true;
    } else {
      await navigator.clipboard.writeText(url);
      shared = true;
      copied = true;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { shared: false, recorded: false, message: '' };
    }
    try {
      await navigator.clipboard.writeText(url);
      shared = true;
      copied = true;
    } catch {
      return { shared: false, recorded: false, message: 'نشانی را از بخش «لینک و کد QR» دستی کپی کن.' };
    }
  }
  if (copied) return { shared: false, recorded: false, message: 'لینک کپی شد. پس از ارسال، اشتراک را تأیید کن.' };
  const recorded = slug ? await recordStoreLinkShared(slug) : false;
  if (!recorded) {
    return {
      shared, recorded,
      message: trackingDisabled()
        ? 'لینک آمادهٔ ارسال است؛ به‌خاطر تنظیم حریم خصوصی مرورگرت، اشتراک در نقشهٔ راه ثبت نشد.'
        : 'لینک آمادهٔ ارسال است؛ ثبت اشتراک در نقشهٔ راه انجام نشد، بعداً دوباره تلاش کن.',
    };
  }
  return {
    shared, recorded,
    message: 'لینک فروشگاه به اشتراک گذاشته شد.',
  };
}

export type StoreSetupSignals = { linkShared: boolean; hasOrders: boolean; visited?: boolean; paid?: boolean };

export async function getStoreSetupSignals(slug: string, signal?: AbortSignal): Promise<StoreSetupSignals> {
  const data = await apiRequest<Partial<StoreSetupSignals>>(
    `/seller/stores/${encodeURIComponent(slug)}/setup-signals`, { method: 'GET', auth: true, signal });
  if (typeof data?.linkShared !== 'boolean' || typeof data?.hasOrders !== 'boolean') {
    throw new Error('دریافت وضعیت راه‌اندازی فروشگاه انجام نشد.');
  }
  return { linkShared: data.linkShared, hasOrders: data.hasOrders, visited: data.visited, paid: data.paid };
}
