import { useEffect, useId, useState, type FormEvent } from 'react';
import { MessageSquareText, Star } from 'lucide-react';
import { ApiError, tokenStore } from '../../services/apiClient';
import { isContentTextValid } from '../../services/contentPolicy';
import { reviewApi, type BuyerReview } from '../../services/reviewApi';
import type { CartItem, Order } from '../../types';
import { toPersianDigits } from '../../utils/formatters';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { ReviewDate, ReviewStars, ReviewStatusBadge } from './ReviewDetails';

export function canReviewOrder(order: Order, storeId: string | undefined) {
  return !!storeId && order.storeId === storeId && order.status === 'delivered_confirmed'
    && order.paymentStatus === 'paid' && order.payableAmount > 0
    && order.items.some(item => item.orderItemId && item.product.id);
}

// A newly confirmed delivery can add eligible lines while older confirmed
// orders are already on screen. Load eligibility in one request for the list.
export function useBuyerReviews(storeId: string | undefined, confirmedOrders: string) {
  const enabled = confirmedOrders !== '';
  const identity = JSON.stringify([storeId, tokenStore.getGeneration()]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ identity: string; reviews: BuyerReview[]; eligible: Set<string>; error: boolean }>();
  useEffect(() => {
    if (!enabled || !storeId) return;
    const controller = new AbortController();
    void reviewApi.mine(storeId, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setState({ identity, reviews: result.reviews.filter(item => item.storeId === storeId),
          eligible: new Set(result.eligibleOrderItemIds), error: false });
      }
    }).catch(() => {
      if (!controller.signal.aborted) setState({ identity, reviews: [], eligible: new Set(), error: true });
    });
    return () => controller.abort();
  }, [storeId, identity, enabled, confirmedOrders, attempt]);
  const current = state?.identity === identity ? state : undefined;
  return {
    loading: !current && enabled,
    error: !!current?.error && enabled,
    canSubmit: (item: CartItem) => !!item.orderItemId && !!current?.eligible.has(item.orderItemId),
    reviews: new Map(current?.reviews.map(review => [review.productId, review])),
    reload() { setState(undefined); setAttempt(value => value + 1); },
    add(review: BuyerReview) {
      setState(previous => previous?.identity === identity
        ? { ...previous, reviews: [review, ...previous.reviews.filter(item => item.productId !== review.productId)] }
        : previous);
    },
  };
}

const ratings = ['خیلی ضعیف', 'ضعیف', 'متوسط', 'خوب', 'عالی'];

function WriteReviewDialog({ order, item, onClose, onSubmitted, onRefresh }: {
  order: Order; item: CartItem; onClose: () => void; onSubmitted: (review: BuyerReview) => void; onRefresh: () => void;
}) {
  const heading = useId();
  const note = useId();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checkStatus, setCheckStatus] = useState(false);
  const count = Array.from(comment).length;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !item.orderItemId) return;
    const text = comment.trim();
    if (!rating) { setError('به خریدتان از ۱ تا ۵ امتیاز بدهید.'); return; }
    if (Array.from(text).length < 5 || count > 1000) { setError('نظر خود را در ۵ تا ۱۰۰۰ نویسه بنویسید.'); return; }
    if (!isContentTextValid(text, 1000)) { setError('پیوند، کد و اطلاعات تماس را از متن نظر حذف کنید.'); return; }
    setBusy(true);
    setError('');
    setCheckStatus(false);
    try {
      const result = await reviewApi.submit({
        orderId: order.id, orderItemId: item.orderItemId, productId: item.product.id,
        storeId: order.storeId, rating, comment: text,
      });
      if (!result.review?.id) throw new Error('نتیجهٔ ثبت نظر مشخص نیست. وضعیت را بررسی کنید.');
      onSubmitted(result.review);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ثبت نظر انجام نشد. دوباره تلاش کنید.');
      setCheckStatus(!(cause instanceof ApiError) || cause.status === 409 || cause.status === 0);
    } finally { setBusy(false); }
  }
  return (
    <SupplierDialog titleId={heading} onDismiss={busy ? undefined : onClose}>
      <SupplierDialogHeading id={heading} title="ثبت نظر دربارهٔ خرید" detail={item.product.title} busy={busy} onClose={onClose} />
      <form className="buyer-rating space-y-4 text-sm" onSubmit={submit}>
        <p className="leading-6 text-slate-700">سفارش <bdi>{order.orderNumber}</bdi> · خرید از <strong className="[overflow-wrap:anywhere]">{order.storeName}</strong></p>
        <fieldset disabled={busy}>
          <legend className="font-bold">از این خرید چقدر راضی بودید؟</legend>
          <div className="mt-1 flex flex-wrap items-center gap-x-3">
            <div className="inline-flex">
              {ratings.map((label, index) => (
                <label key={label} className="relative grid size-11 cursor-pointer place-items-center rounded-lg has-focus-visible:outline-2 has-focus-visible:outline-brand">
                  <input type="radio" name="review-rating" className="absolute inset-0 size-full cursor-pointer opacity-0"
                    aria-label={toPersianDigits(index + 1) + ' از ۵، ' + label} value={index + 1} checked={rating === index + 1}
                    onChange={() => { setRating(index + 1); setError(''); }} />
                  <Star className={index < rating ? 'size-7 fill-amber-400 text-amber-500' : 'size-7 text-slate-400'} strokeWidth={1.5} aria-hidden="true" />
                </label>
              ))}
            </div>
            <span className="text-sm font-bold text-slate-700" aria-live="polite">{ratings[rating - 1]}</span>
          </div>
        </fieldset>
        <div>
          <label className="block font-bold">تجربهٔ شما
            <textarea autoComplete="off" disabled={busy} value={comment} aria-describedby={note} rows={4}
              onChange={event => { setComment(event.target.value); setError(''); }}
              placeholder="مثلاً کیفیت کالا یا نحوهٔ بسته‌بندی چطور بود؟"
              className="mt-2 block w-full resize-y rounded-xl border border-slate-300 p-3 text-sm font-normal leading-7 focus-visible:outline-brand" />
          </label>
          <p id={note} className="mt-1 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs leading-6 text-slate-600">
            <span>حداقل ۵ نویسه، بدون پیوند و اطلاعات تماس</span>
            <span className={count > 1000 ? 'text-rose-800' : ''}>{toPersianDigits(count)} از ۱۰۰۰</span>
          </p>
        </div>
        <p className="rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-700">
          پس از تأیید فروشگاه، نظر همراه نام حساب شما نمایش داده می‌شود. برای هر کالا در این فروشگاه یک نظر می‌توانید ثبت کنید.
        </p>
        {error && <div role="alert" className="text-sm leading-7 text-rose-800">
          {error}
          {checkStatus && <button type="button" className="block min-h-11 font-bold underline" onClick={onRefresh}>بررسی وضعیت نظر</button>}
        </div>}
        <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-[var(--account-accent,#103e32)] px-4 font-extrabold text-white disabled:opacity-50">
          {busy ? 'در حال ثبت…' : 'ارسال نظر برای بررسی'}
        </button>
      </form>
    </SupplierDialog>
  );
}

export function BuyerOrderReview({ order, item, review, onSubmitted, onRefresh }: {
  order: Order; item: CartItem; review?: BuyerReview; onSubmitted: (review: BuyerReview) => void; onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (!item.orderItemId || !item.product.id || order.status !== 'delivered_confirmed') return null;
  if (review) {
    return (
      <details className="rounded-lg bg-white px-2.5">
        <summary className="min-h-11 cursor-pointer py-2 text-xs font-bold leading-7 text-slate-700">
          <span className="ms-1 me-2">نظر شما</span><ReviewStatusBadge status={review.status} />
        </summary>
        <div className="space-y-2 border-t border-slate-100 py-3 text-sm leading-7 text-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2"><ReviewStars rating={review.rating} /><ReviewDate value={review.createdAt} /></div>
          <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{review.comment}</p>
          {review.reason && <p className="text-rose-800 [overflow-wrap:anywhere]"><strong>دلیل رد نظر</strong> · {review.reason}</p>}
        </div>
      </details>
    );
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={'ثبت نظر برای ' + item.product.title}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-xs font-extrabold text-[var(--account-accent)] hover:underline">
        <MessageSquareText aria-hidden="true" className="size-4" /> ثبت نظر
      </button>
      {open && <WriteReviewDialog order={order} item={item} onClose={() => setOpen(false)}
        onSubmitted={value => { setOpen(false); onSubmitted(value); }}
        onRefresh={() => { setOpen(false); onRefresh(); }} />}
    </>
  );
}
