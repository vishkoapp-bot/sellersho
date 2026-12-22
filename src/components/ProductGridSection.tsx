import React from 'react';
import { ArrowLeft, PackageOpen } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { pathForView } from '../utils/routing';
import { ProductCard } from './ProductCard';
import { followStoreLink } from '../utils/followStoreLink';
import type { Product } from '../types';

interface ProductGridSectionProps {
  id?: string;
  title?: string;
  categorySlug?: string;
  limit?: number;
  previewProducts?: Product[];
  previewLoading?: boolean;
  previewError?: boolean;
  onRetry?: () => void;
  onImageUnavailable?: (product: Product) => void;
}

export const ProductGridSection: React.FC<ProductGridSectionProps> = ({
  id = 'products-section', title = 'منتخب کالاها', categorySlug, limit = 8,
  previewProducts, previewLoading, previewError, onRetry, onImageUnavailable,
}) => {
  const { products, catalogLoading, catalogError, fetchCatalogProducts, openCatalogCategory } = useStore();
  const preview = (previewProducts ?? products).slice(0, limit);
  const loading = previewLoading ?? catalogLoading;
  const error = previewError ?? !!catalogError;
  const titleId = id === 'products-section' ? 'central-products-title' : `${id}-title`;
  const catalogLink = (event: React.MouseEvent<HTMLAnchorElement>) => followStoreLink(event, () => openCatalogCategory(categorySlug || 'all'));

  return (
    <section id={id} className="central-product-section" aria-labelledby={titleId}>
      <div className="central-section-title">
        <h2 id={titleId}>{title}</h2>
        <a href={pathForView('catalog', { categorySlug })} onClick={catalogLink}>همه کالاها <ArrowLeft size={17} aria-hidden="true" /></a>
      </div>
      {loading && !preview.length ? (
        <div className="central-product-grid" role="status" aria-label="در حال بارگذاری کالاها">
          {Array.from({ length: Math.min(4, limit) }, (_, index) => <div key={index} aria-hidden="true" className="central-product-skeleton motion-safe:animate-pulse" />)}
        </div>
      ) : preview.length ? (
        <div className="central-product-grid">
          {preview.map(product => <ProductCard key={product.id} product={product} onImageUnavailable={onImageUnavailable ? () => onImageUnavailable(product) : undefined} />)}
        </div>
      ) : (
        <div className="central-empty">
          <PackageOpen size={28} aria-hidden="true" />
          <p role={error ? 'alert' : 'status'}>{error ? 'کالاها بارگذاری نشدند.' : 'در حال حاضر کالایی برای نمایش نیست.'}</p>
          {error && <button type="button" className="central-button central-button--outline" onClick={onRetry ?? (() => { void fetchCatalogProducts(); })}>تلاش مجدد</button>}
        </div>
      )}
    </section>
  );
};
