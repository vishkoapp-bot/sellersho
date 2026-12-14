export const LABEL_SPECS = {
  /** 51×34 mm thermal unit label used for SPNCX product units. */
  unit: { widthMm: 51, heightMm: 34 },
  /** Same 51×34 mm stock used for inbound-carton labels. */
  carton: { widthMm: 51, heightMm: 34 },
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
