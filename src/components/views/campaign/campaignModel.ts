import { markedUpPrice } from '../../../utils/money';
import { normalizeDigits, normalizeIranianMobile } from '../../../utils/validators';
import { getProductNicheIds } from '../../../data/niches';

export type PartnerRole = 'seller' | 'supplier';
export type CampaignPage = PartnerRole | 'general';

// An explicit build-time choice keeps the server document, browser and attribution in sync.
export const heroVariants = {
  A: ['بدون خرید محصول،', 'فروشگاه اینترنتی', 'خودت رو بساز'],
  B: ['بدون خرید محصول،', 'فروش اینترنتی رو', 'شروع کن'],
  C: ['برای فروش اینترنتی', 'لازم نیست محصول', 'داشته باشی!'],
  D: ['فروشگاه خودت،', 'محصولات تأمین‌کننده‌ها،', 'سود برای تو'],
} as const;
export const campaignVariant: keyof typeof heroVariants = 'A';
export const primaryAction = 'فروشگاهم رو بسازم';
export const supplierAction = 'محصول داری؟ با سلرشو عرضه کن';

export function readExamplePrice(text: string): number | null {
  const value = normalizeDigits(text.trim());
  if (!/^(?:\d{1,12}|\d{1,3}(?:[٬,]\d{3}){1,3})$/.test(value)) return null;
  const amount = Number(value.replace(/[٬,]/g, ''));
  return amount > 0 ? amount : null;
}

export function educationalPrice(base: number | null, margin: number) {
  if (base === null) return null;
  const retail = markedUpPrice(base, margin);
  return { retail, gross: retail - base };
}

export function readExampleQuantity(text: string): number | null {
  const value = normalizeDigits(text.trim());
  if (!/^\d{1,6}$/.test(value)) return null;
  const quantity = Number(value);
  return quantity > 0 ? quantity : null;
}

export function educationalSales(unit: ReturnType<typeof educationalPrice>, quantity: number | null) {
  if (!unit || quantity === null || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
  const retail = unit.retail * quantity;
  const gross = unit.gross * quantity;
  return Number.isSafeInteger(retail) && Number.isSafeInteger(gross) ? { retail, gross } : null;
}

export function campaignMobile(text: string): string | null {
  if (!/^\+?[0-9 ()-]+$/.test(normalizeDigits(text.trim()))) return null;
  const number = normalizeIranianMobile(text);
  return /^09\d{9}$/.test(number) ? number : null;
}

export function supplierName(text: string): string | null {
  const name = text.trim();
  return /^[(\p{L}\p{N}\p{M}\u200c) ._-]{2,100}$/u.test(name) && /\p{L}/u.test(name) &&
    !/(?:www\.|[a-z0-9]\.[a-z]{2,}\b)/i.test(name) ? name : null;
}

export function campaignTags(search: string) {
  const params = new URLSearchParams(search);
  const result: Record<string, string> = {};
  for (const [key, name] of [['utm_source','utmSource'], ['utm_medium','utmMedium'],
    ['utm_campaign','utmCampaign'], ['utm_content','utmContent']]) {
    const value = params.get(key)?.trim() || '';
    if (/^[\p{L}\p{M}\p{N}\u200c ._-]{1,96}$/u.test(value) &&
        !/^[\p{N} ._-]{4,}$|(?:\p{N}[ ._\u200c-]*){7,}/u.test(value) &&
        !/token|otp|bearer|password|api[ ._-]?key|session|secret|[a-z0-9]{25,}/i.test(value)) result[name] = value;
  }
  return result;
}

export type PartnerProduct = {
  id: string; title: string; categorySlug: string; categoryTitle: string; imageUrl: string; inStock: true; nicheIds: string[]; nicheTitles: string[];
};

export function publicProducts(rows: unknown): PartnerProduct[] {
  if (!Array.isArray(rows)) return [];
  const unique = new Map<string, PartnerProduct>();
  for (const row of rows) {
    if (!row || row.inStock !== true) continue;
    const { id, title, categorySlug, categoryTitle, imageUrl, nicheIds, nicheTitles } = row;
    if (![id, title, categorySlug, categoryTitle, imageUrl].every(v => typeof v === 'string' && v.trim()) ||
        !/^[A-Za-z0-9_-]{1,50}$/.test(id) || unique.has(id) ||
        !/^\/static\/uploads\/products\/[A-Za-z0-9][A-Za-z0-9_-]{0,199}\.webp$/.test(imageUrl)) continue;
    const safeNicheIds = Array.isArray(nicheIds)
      ? nicheIds.filter((value): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value))
      : [];
    const safeNicheTitles = Array.isArray(nicheTitles)
      ? nicheTitles.filter((value): value is string => typeof value === 'string' && value.trim().length > 0).slice(0, safeNicheIds.length)
      : [];
    unique.set(id, {
      id, title, categorySlug, categoryTitle, imageUrl, inStock:true,
      nicheIds: getProductNicheIds({ nicheIds: safeNicheIds, category: categorySlug }),
      nicheTitles: safeNicheTitles,
    });
  }
  return Array.from(unique.values());
}
