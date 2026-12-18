import { PLATFORM_HOSTNAME } from './platformHost';

// Only forward campaign attribution between the public recruitment pages.
// Never pass arbitrary URL parameters to the panel, OTP or account endpoints.
export function partnerLink(path: string, search: string) {
  const [route, anchor] = path.split('#');
  if (!['/join', '/become-seller', '/become-supplier'].includes(route)) return path;
  const source = new URLSearchParams(search);
  const tags = new URLSearchParams();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
    const value = source.get(key)?.trim();
    if (value && value.length <= 96 && /^[\p{L}\p{M}\p{N}\u200c ._-]+$/u.test(value)) tags.set(key, value);
  }
  const invite = (source.get('invite') || source.get('ref'))?.trim();
  if (route !== '/become-supplier' && invite && /^DRUP-[A-Z0-9]{4,32}$/i.test(invite)) {
    tags.set('invite', invite.toUpperCase());
  }
  return route + (tags.size ? '?' + tags : '') + (anchor ? '#' + anchor : '');
}

// A fast click on the pre-rendered links can precede their personalization.
// Recover only allowed tags on an untagged signup. The campaign can also
// be served at the platform root, never at the root of a seller domain.
export function earlyPartnerLink(target: Pick<Location, 'origin' | 'pathname' | 'search' | 'hash'>, referrer: string) {
  if (!referrer || target.search || !['/become-seller', '/become-supplier'].includes(target.pathname)) return;
  try {
    const from = new URL(referrer);
    if (from.origin !== target.origin) return;
    const campaignHome = from.hostname === PLATFORM_HOSTNAME && from.pathname === '/' &&
      [...from.searchParams.keys()].every(key => /^(?:utm_[a-z0-9_]+|invite|gclid|gbraid|wbraid|fbclid|ttclid|msclkid|yclid|srsltid)$/i.test(key));
    if (!campaignHome && !/^\/join\/?$/.test(from.pathname)) return;
    const path = target.pathname + target.hash;
    const tagged = partnerLink(path, from.search);
    if (tagged !== path) return tagged;
  } catch { /* Missing or unusable referrers carry no attribution. */ }
}
