import React from 'react';
import { ShieldCheck } from 'lucide-react';
import type { Product } from '../../types';

type Identity = Pick<Product, 'id' | 'isOriginal'>;

// The two replica meters, the locally made valve and the price adjustment
// are deliberately unbadged. Their descriptions and filter flags are retained.
const unbadged = new Set(['jm-356402', 'jm-18101', 'jm-366218', 'jm-126996']);

export function showOriginalityNotice(product: Identity) {
  return product.isOriginal === false && !unbadged.has(product.id);
}

export function OriginalityBadge({ product, className = '' }: { product: Identity; className?: string }) {
  if (!product.id.startsWith('jm-') || product.isOriginal !== true || unbadged.has(product.id)) return null;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[#c5dfd2] bg-[#edf7f1] px-2 py-1 text-[11px] font-bold leading-4 text-[#15563e] ${className}`}>
      <ShieldCheck size={14} aria-hidden="true" />
      اصالت کالا
    </span>
  );
}
