import React, { useState, useEffect, useCallback } from 'react';
import { PanelAction, fa } from '../common/MerchantUI';
import { supplierApi } from '../../services/supplierApi';
import { SupplierDialog } from './SupplierDialog';
import { SupplyDialogTitle, SupplierEmptyState, SupplierResourceState } from './SupplierPanel';

// Live reviews modal (jl shell + rv list): buyer reviews for one product.
// Page size is live's ZC=10; load-more appends by offset.
const PAGE_SIZE = 10;

interface ReviewItem {
  id: string;
  displayName: string;
  rating: number;
  title?: string;
  body: string;
  createdAt: string;
}

export const SupplierReviewsModal: React.FC<{
  productId: string;
  productTitle: string;
  rating: number;
  reviewsCount: number;
  onClose: () => void;
}> = ({ productId, productTitle, rating, reviewsCount, onClose }) => {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [total, setTotal] = useState(0);
  const [avgRating, setAvgRating] = useState(rating);
  const [count, setCount] = useState(reviewsCount);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (offset: number) => {
    try {
      const data: any = await supplierApi.getProductReviews(productId, PAGE_SIZE, offset);
      setItems((prev) => (offset === 0 ? data.items : [...prev, ...data.items]));
      setTotal(data.total);
      setAvgRating(data.rating);
      setCount(data.reviewsCount);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [productId]);

  useEffect(() => {
    setLoading(true);
    setItems([]);
    setTotal(0);
    load(0);
  }, [load]);

  return (
    <SupplierDialog titleId="supplier-reviews-title" onDismiss={onClose}>
      <SupplyDialogTitle id="supplier-reviews-title" title="نظرات خریداران" detail={productTitle} onClose={onClose} />
      <SupplierResourceState loading={loading} error={failed ? 'دریافت نظرات انجام نشد.' : ''} retry={() => { setLoading(true); load(0); }} />
      {!loading && !failed && (count === 0 || total === 0 ? (
        <SupplierEmptyState title="هنوز نظری برای این کالا ثبت نشده است." description="پس از ثبت نظر خریدار، متن و امتیاز او را اینجا می‌بینی."
          action={<PanelAction onClick={onClose}>بازگشت به کالاها</PanelAction>} />
      ) : (
        <div className="merchant-stack">
          <div className="supply-between">
            {Number.isFinite(avgRating) && <strong>میانگین {fa(avgRating)} از ۵</strong>}
            {Number.isFinite(count) && <span>{fa(count)} نظر</span>}
          </div>
          <div className="supply-rows">
            {items.map(rv => <article key={rv.id} className="supply-form">
              <div className="supply-between">
                <strong>{rv.displayName || 'خریدار'}</strong>
                {Number.isFinite(rv.rating) && <span className="supply-tag">{fa(rv.rating)} از ۵</span>}
              </div>
              {rv.createdAt && <time className="merchant-meta" dateTime={rv.createdAt}>{new Date(rv.createdAt).toLocaleDateString('fa-IR')}</time>}
              {rv.title && <h4>{rv.title}</h4>}
              <p>{rv.body}</p>
            </article>)}
          </div>
          {items.length < total && <PanelAction pending={loadingMore} onClick={() => { setLoadingMore(true); load(items.length); }}>
            نمایش نظرات بیشتر
          </PanelAction>}
        </div>
      ))}
    </SupplierDialog>
  );
};
