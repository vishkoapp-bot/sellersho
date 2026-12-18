import { apiRequest } from './apiClient';

export type ReviewStatus = 'pending' | 'published' | 'rejected' | 'hidden' | 'deleted';
export type ReviewFilter = 'all' | 'reported' | 'blocked' | ReviewStatus;
export type ReviewDecision = Exclude<ReviewStatus, 'pending'> | 'dismissed';
export interface PublicReview {
  id: string;
  productId: string;
  productTitle: string;
  displayName: string;
  rating: number;
  body: string;
  createdAt: string;
  isVerifiedBuyer: boolean;
}
export interface ReviewPage {
  items: PublicReview[];
  total: number;
  rating: number;
}
export interface SubmitReview {
  storeId: string;
  orderId: string;
  orderItemId: string;
  productId: string;
  rating: number;
  comment: string;
}
export interface BuyerReview extends Omit<SubmitReview, 'orderId'> {
  id: string;
  createdAt: string;
  status: ReviewStatus;
  reason?: string;
}
export interface ReviewQueueItem extends PublicReview {
  storeId: string;
  storeName: string;
  status: ReviewStatus;
  reason?: string;
  reportCount?: number;
  reportReasons?: string[];
  canBlock?: boolean;
  blocked?: boolean;
  blockReason?: string;
}
export type ReviewScope = { role: 'seller'; storeId: string } | { role: 'admin'; storeId?: never };
export type ReviewQueue = { reviews: ReviewQueueItem[]; hasMore: boolean };

export const reviewApi = {
  published(storeId: string, productId: string | undefined, limit: number, offset: number, signal: AbortSignal) {
    const params = new URLSearchParams({ storeId, limit: String(limit), offset: String(offset) });
    if (productId) params.set('productId', productId);
    return apiRequest<ReviewPage>(`/store-reviews?` + params, { signal });
  },
  mine(storeId: string, signal: AbortSignal) {
    return apiRequest<{ reviews: BuyerReview[]; eligibleOrderItemIds: string[] }>('/customer/reviews?' + new URLSearchParams({ storeId }), { auth: true, signal });
  },
  submit(input: SubmitReview) {
    return apiRequest<{ review: BuyerReview }>('/customer/reviews', {
      auth: true, method: 'POST', body: JSON.stringify(input),
    });
  },
  report(reviewId: string, storeId: string, reason: string) {
    return apiRequest(`/customer/reviews/` + encodeURIComponent(reviewId) + '/report', {
      auth: true, method: 'POST', body: JSON.stringify({ storeId, reason }),
    });
  },
  queue(scope: ReviewScope, status: ReviewFilter, offset: number, limit: number, signal: AbortSignal) {
    const params = new URLSearchParams({ status, offset: String(offset), limit: String(limit) });
    if (scope.role === 'seller') params.set('storeId', scope.storeId);
    return apiRequest<ReviewQueue>('/' + scope.role + '/reviews?' + params, { auth: true, signal });
  },
  moderate(scope: ReviewScope, reviewId: string, status: ReviewDecision, reason: string) {
    const query = scope.role === 'seller' ? '?' + new URLSearchParams({ storeId: scope.storeId }) : '';
    return apiRequest('/' + scope.role + '/reviews/' + encodeURIComponent(reviewId) + query, {
      auth: true, method: 'PATCH', body: JSON.stringify({ status, reason }),
    });
  },
  block(reviewId: string, blocked: boolean, reason: string) {
    return apiRequest('/admin/review-blocks', {
      auth: true, method: 'PATCH', body: JSON.stringify({ reviewId, blocked, reason }),
    });
  },
};
