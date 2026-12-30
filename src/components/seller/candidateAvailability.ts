import type { SellerProductCandidate } from '../../services/storeApi';

export const unavailable = (item: SellerProductCandidate) => !item.isActive || item.inStock === false;
export const availableFirst = (a: SellerProductCandidate, b: SellerProductCandidate) =>
  Number(unavailable(a)) - Number(unavailable(b));

// A subset may exclude the cheapest model. Use one actual quote for
// both amounts, and keep the full list available when editing the draft.
export function chosenQuote(pricing: SellerProductCandidate['pricing'], chosen?: string[]) {
  if (!chosen || !pricing?.variantPrices?.length) return;
  const selected = new Set(chosen);
  const rows = pricing.variantPrices.filter(row => selected.has(row.variantId));
  if (!rows.length) return;
  const cheapest = rows.reduce((a, b) => a.finalPrice <= b.finalPrice ? a : b);
  const profits = rows.map(row => row.finalPrice - row.referenceCost);
  return {
    referenceCost: cheapest.referenceCost, suggestedPrice: cheapest.finalPrice,
    estimatedMargin: cheapest.finalPrice - cheapest.referenceCost,
    profitMin: Math.min(...profits), profitMax: Math.max(...profits),
  };
}

export const comingSoon = 'به‌زودی';
