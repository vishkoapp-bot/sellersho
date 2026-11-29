import { useEffect, useState } from 'react';
import { mapBackendProduct } from '../../context/ProductContext';
import { isMockMode } from '../../services/apiClient';
import { catalogApi } from '../../services/catalogApi';
import type { Product } from '../../types';
import { normalizePersianText } from '../../utils/routing';

export function useSellerPromotionProducts(slug: string, fallback: Product[], activeProductIds?: string[]) {
  const [result, setResult] = useState<{ slug: string; products: Product[]; complete: boolean }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!slug || isMockMode()) return;
    let cancelled = false;
    void catalogApi.fetchAllProductPages({ storeSlug: slug }).then(({ items, complete }) => {
      if (!cancelled) setResult({ slug, products: items.map(mapBackendProduct), complete });
    });
    return () => { cancelled = true; };
  }, [slug, retry]);

  const reload = () => { setResult(undefined); setRetry(attempt => attempt + 1); };
  if (isMockMode()) {
    return { products: fallback.filter(product => product.isActive !== false && (!activeProductIds || activeProductIds.includes(product.id))), loading: false, incomplete: false, reload };
  }
  const scoped = result?.slug === slug ? result : undefined;
  return { products: scoped?.products ?? [], loading: Boolean(slug) && !scoped, incomplete: scoped?.complete === false, reload };
}

export function matchesPromotionProduct(product: Product, query: string) {
  const normalizedQuery = normalizePersianText(query.trim()).toLowerCase();
  return !normalizedQuery || [product.title, product.category, product.brand].some(value =>
    value && normalizePersianText(value).toLowerCase().includes(normalizedQuery));
}
