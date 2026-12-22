// A short-lived hint for this browser tab. The seller catalogue resolves the
// product again for the chosen store before any price or inventory is used.
const key = 'sellersho:campaign:choice';

export interface PartnerProductHint {
  id: string;
  title?: string;
  imageUrl?: string;
  samplePercent?: number;
}

interface SavedChoice extends PartnerProductHint {
  until: number;
}

const validId = /^[A-Za-z0-9_-]{1,50}$/;
let inTab: SavedChoice | undefined;

function publicImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 512) return;
  if (/^\/(?![\/\\])[\w\-/%.]+\.(?:webp|jpe?g|png|avif)$/i.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url.href;
  } catch { /* unmapped image */ }
}

function validHint(value: Partial<PartnerProductHint>): PartnerProductHint | undefined {
  if (typeof value.id !== 'string' || !validId.test(value.id)) return;
  const percent = value.samplePercent;
  return {
    id: value.id,
    title: typeof value.title === 'string' ? value.title.trim().slice(0, 160) : undefined,
    imageUrl: publicImage(value.imageUrl),
    samplePercent: typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 1000 ? percent : undefined,
  };
}

export function rememberProduct(value: PartnerProductHint) {
  const hint = validHint(value);
  if (!hint) return;
  inTab = { ...hint, until: Date.now() + 30 * 60_000 };
  try { sessionStorage.setItem(key, JSON.stringify(inTab)); } catch { /* optional */ }
}

export function chosenProductHint(): PartnerProductHint | undefined {
  try {
    const saved = inTab ?? JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved?.until > Date.now()) return validHint(saved);
  } catch { /* blocked or invalid storage */ }
}

export function chosenProduct(): string | undefined {
  return chosenProductHint()?.id;
}

export function forgetProduct() {
  inTab = undefined;
  try { sessionStorage.removeItem(key); } catch { /* optional */ }
}
