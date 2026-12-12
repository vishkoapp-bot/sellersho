import { normalizePersianText } from '../../utils/routing';

export function storefrontContact(config: Record<string, unknown> = {}) {
  const custom = config.custom && typeof config.custom === 'object'
    ? config.custom as Record<string, unknown>
    : {};
  const field = (key: 'contactPhone' | 'contactInstagram') => {
    const value = Object.hasOwn(custom, key) ? custom[key] : config[key];
    return typeof value === 'string' ? value.trim() : '';
  };
  const phone = field('contactPhone');
  const normalizedPhone = normalizePersianText(phone).replace(/[\s().-]/g, '');
  const instagram = field('contactInstagram');
  const handle = instagram.startsWith('@') ? instagram.slice(1) :
    /^https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9._]+)\/?(?:[?#].*)?$/i.exec(instagram)?.[1] ?? instagram;

  return {
    phone,
    phoneHref: /^\+?\d{7,15}$/.test(normalizedPhone) ? `tel:${normalizedPhone}` : '',
    instagram,
    instagramHandle: /^[a-z0-9._]{1,30}$/i.test(handle) && /[a-z0-9_]/i.test(handle) ? handle : '',
  };
}
