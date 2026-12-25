import { useEffect, useState } from 'react';
import { apiRequest } from './apiClient';
import { parseFaqItems, siteContentApi, type FaqItem } from './siteContentApi';

export const DEFAULT_CONTENT_LIMITS = {
  bannerTitle: 60, bannerSubtitle: 140, button: 25, tagline: 80,
  announcement: 160, shortDescription: 300, longDescription: 1000,
};
export type ContentLimits = typeof DEFAULT_CONTENT_LIMITS;
export const MAX_CONTENT_LIMITS: ContentLimits = {
  bannerTitle: 200, bannerSubtitle: 500, button: 100, tagline: 300,
  announcement: 500, shortDescription: 1500, longDescription: 10000,
};
export const CONTENT_LIMIT_KEYS = Object.keys(DEFAULT_CONTENT_LIMITS) as Array<keyof ContentLimits>;
export const CONTENT_LIMIT_PREFIX = 'storefrontLimits.';

export function contentLimitsFrom(content: Record<string, unknown>): ContentLimits {
  const limits = { ...DEFAULT_CONTENT_LIMITS };
  const group = content.storefrontLimits as Record<string, unknown> | undefined;
  for (const key of CONTENT_LIMIT_KEYS) {
    const value = String(content[CONTENT_LIMIT_PREFIX + key] ?? group?.[key] ?? '');
    if (/^[1-9]\d*$/.test(value) && Number(value) <= MAX_CONTENT_LIMITS[key]) limits[key] = Number(value);
  }
  return limits;
}

// Keep validation in sync with backend/internal/contentpolicy. Count Unicode
// code points, including a supplementary character such as an emoji only once.
const codeSyntax = /[<>`{}\\\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]|%(?:25)*(?:3c|3e|7b|7d|5c)|&(?:lt|gt|#0*(?:60|62)|#x0*3[ce]);|(?:javascript|vbscript|data|blob|file)\s*:|(?:\b(?:window|document|location|localStorage|globalThis|console)\s*[.\[]|\b(?:eval|alert|prompt|confirm|url|expression|fetch|import|require|function|setInterval|setTimeout)\s*\(|\bon[a-z]{3,}\s*=)|(?:^|[\s;])(?:color|background(?:-image|-color)?|display|position|font(?:-size|-family|-weight)?|width|height|margin|padding|box-shadow|border(?:-radius)?|z-index|transform|opacity)\s*:|(?:^|[\s;])(?:let|var|const|function)\s+[a-z_$]|@(?:import|media|font-face)\b/i;
const contactSyntax = /@|\/\/|(?:https?|ftp|mailto|tel|sms|whatsapp|tg|javascript)\s*(?::|%(?:25)*3a)|%(?:25)*2f%(?:25)*2f|www\s*\.|[\p{L}\d-]+(?:\.|%(?:25)*2e)(?:[a-z]{2,63}\b|ایران|xn--[a-z\d-]+)|(?:\d{1,3}\.){3}\d{1,3}|(?:\+?98|0098|0)[\s().-]*(?:[0-9][\s().-]*){10}|(?:^|[^\d])9(?:[\s().-]*[0-9]){9}(?:$|[^\d])/iu;
const normalizeText = (text: string) => text.replace(/[۰-۹٠-٩]/g, c => String(c.charCodeAt(0) & 15))
  .replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  .replace(/[。｡]/g, '.').replace(/[\u200b-\u200f\ufeff\u2060]/g, '');

export function isPlainTextValid(text: string, limit: number): boolean {
  return typeof text === 'string' && Array.from(text).length <= limit && !codeSyntax.test(normalizeText(text));
}

export function isContentTextValid(text: string, limit: number): boolean {
  return isPlainTextValid(text, limit) && !contactSyntax.test(normalizeText(text));
}

export function useContentLimits(): ContentLimits {
  const [limits, setLimits] = useState(DEFAULT_CONTENT_LIMITS);
  useEffect(() => {
    let active = true;
    void siteContentApi.getContent().then(data => {
      if (active) setLimits(contentLimitsFrom(data));
    }).catch(() => { /* Server enforcement remains authoritative when offline. */ });
    return () => { active = false; };
  }, []);
  return limits;
}

export function useContentPolicy(): { limits: ContentLimits; faqItems: FaqItem[] } {
  const limits = useContentLimits();
  const [faqItems, setFaqItems] = useState<FaqItem[]>([]);
  useEffect(() => {
    let active = true;
    void siteContentApi.getStaticPages().then(pages => {
      const faq = pages.find(page => page.key === 'faq');
      if (active && faq) setFaqItems((parseFaqItems(faq.content) ?? []).filter(({ q, a }) =>
        q.trim() && a.trim() && isContentTextValid(q, MAX_CONTENT_LIMITS.shortDescription)
        && isContentTextValid(a, MAX_CONTENT_LIMITS.longDescription)));
    }).catch(() => { /* An unavailable or unpublished FAQ stays hidden. */ });
    return () => { active = false; };
  }, []);
  return { limits, faqItems };
}

export function isUploadPath(path: string, collection: 'products' | 'banners' | 'stores'): boolean {
  const prefix = '/static/uploads/' + collection + '/';
  return typeof path === 'string' && path.startsWith(prefix) && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}\.webp$/.test(path.slice(prefix.length));
}

async function uploadImage(path: string, file: File, collection: 'stores' | 'banners'): Promise<string> {
  if (!/\.(?:jpe?g|png|webp)$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024) {
    throw new Error('یک تصویر JPG، PNG یا WebP تا ۵ مگابایت انتخاب کنید.');
  }
  const body = new FormData();
  body.append('image', file);
  const result = await apiRequest<{ imageUrl: string }>(path, { method: 'POST', auth: true, body, timeout: 90_000 });
  if (!isUploadPath(result?.imageUrl, collection)) throw new Error('نشانی تصویر بارگذاری‌شده معتبر نیست.');
  return result.imageUrl;
}

export function uploadStoreImage(slug: string, file: File): Promise<string> {
  return uploadImage('/seller/store/upload-image?slug=' + encodeURIComponent(slug), file, 'stores');
}

export function uploadBannerImage(file: File): Promise<string> {
  return uploadImage('/admin/banners/upload-image', file, 'banners');
}
