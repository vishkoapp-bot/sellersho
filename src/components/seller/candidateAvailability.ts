import type { SellerProductCandidate } from '../../services/storeApi';

export const unavailable = (item: SellerProductCandidate) => !item.isActive || item.inStock === false;
export const availableFirst = (a: SellerProductCandidate, b: SellerProductCandidate) =>
  Number(unavailable(a)) - Number(unavailable(b));

export const comingSoon = 'به‌زودی';
