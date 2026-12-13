export const LABEL_SPECS = {
  /** 4-inch thermal unit label used for SPNCX product units. */
  unit: { widthMm: 100, heightMm: 60 },
  /** Same 100×60 mm thermal stock used for the orange inbound carton labels. */
  carton: { widthMm: 100, heightMm: 60 },
  /** Address/parcel label for warehouse outbound packages. */
  package: { widthMm: 100, heightMm: 150 },
} as const;

export interface LabelBrandInput {
  name?: string | null;
  logoUrl?: string | null;
}

/**
 * Keep branding an explicit tenant/store input. A blank value means the
 * internal label stays unbranded; it must never silently display the
 * platform's name on a white-label storefront or supplier document.
 */
export function normalizeLabelBrand(input: LabelBrandInput): { name: string; logoUrl: string } {
  return {
    name: typeof input.name === 'string' ? input.name.trim() : '',
    logoUrl: typeof input.logoUrl === 'string' ? input.logoUrl.trim() : '',
  };
}
