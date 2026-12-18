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
