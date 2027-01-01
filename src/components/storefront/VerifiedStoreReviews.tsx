import { useEffect, useId, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Flag, Star } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { ApiError, tokenStore } from '../../services/apiClient';
import { isContentTextValid } from '../../services/contentPolicy';
import { reviewApi, type PublicReview, type ReviewPage } from '../../services/reviewApi';
import { toPersianDigits } from '../../utils/formatters';
import { ReviewDate, ReviewStars, VerifiedBuyerBadge } from '../reviews/ReviewDetails';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';

interface ReviewProps {
  title?: string;
  storeId: string;
  accentColor: string;
  productId?: string;
  preview?: boolean;
}

const reportReasons = ['تبلیغات یا هرزنامه', 'توهین یا محتوای نامناسب', 'افشای اطلاعات شخصی', 'نظر نامرتبط با کالا', 'دلیل دیگر'];

function ReviewBody({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const lines = text.split('\n');
  const summary = Array.from(lines.slice(0, 5).join('\n')).slice(0, 220).join('');
  const long = text.length > summary.length;
  return (
    <div className="flex-1">
      <blockquote id={id} dir="auto" className="whitespace-pre-wrap text-sm leading-7 text-slate-800 [overflow-wrap:anywhere]">
        {long && !expanded ? summary.trimEnd() + '…' : text}
      </blockquote>
      {long && <button type="button" className="min-h-11 text-xs font-bold text-slate-700 underline underline-offset-4"
        aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>
        {expanded ? 'نمایش کمتر' : 'ادامهٔ نظر'}
      </button>}
    </div>
  );
}

function ReviewLogin({ onClose }: { onClose: () => void }) {
  const { setActiveView } = useStore();
  return (
    <div className="space-y-4">
      <p className="text-sm leading-7 text-slate-700">برای گزارش این نظر ابتدا وارد حساب خریدار شوید.</p>
      <button type="button" onClick={() => { onClose(); setActiveView('customer_profile'); }}
        className="min-h-11 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white">ورود به حساب کاربری</button>
    </div>
  );
}

function ReportDialog({ review, storeId, onClose, onReported }: {
  review: PublicReview; storeId: string; onClose: () => void; onReported: () => void;
}) {
  const heading = useId();
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!reason || (reason === 'دلیل دیگر' && Array.from(detail.trim()).length < 4)) {
      setError('دلیل گزارش را مشخص کنید.');
      return;
    }
    const message = detail.trim() ? reason + ' — ' + detail.trim() : reason;
    if (!isContentTextValid(message, 400)) {
      setError('پیوند، کد و اطلاعات تماس را از توضیحات حذف کنید.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await reviewApi.report(review.id, storeId, message);
      onReported();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        onReported();
        return;
      }
      setError(cause instanceof ApiError && cause.status === 404 ? 'این نظر برای گزارش در دسترس نیست.'
        : cause instanceof Error ? cause.message : 'گزارش ثبت نشد. دوباره تلاش کنید.');
    } finally { setBusy(false); }
  }
  return (
    <SupplierDialog titleId={heading} onDismiss={busy ? undefined : onClose}>
      <SupplierDialogHeading id={heading} title="گزارش نظر" detail={review.productTitle} busy={busy} onClose={onClose} />
      {!tokenStore.getToken() ? <ReviewLogin onClose={onClose} /> : (
        <form className="space-y-4 text-sm" onSubmit={submit}>
          <fieldset disabled={busy}>
            <legend className="font-bold">مشکل این نظر چیست؟</legend>
            {reportReasons.map(label => (
              <label key={label} className="flex min-h-11 cursor-pointer items-center gap-2">
                <input type="radio" name="review-report" value={label} required checked={reason === label}
                  onChange={() => { setReason(label); setError(''); }} className="size-4 accent-brand" />
                {label}
              </label>
            ))}
          </fieldset>
          <label className="block font-medium">توضیحات {reason === 'دلیل دیگر' ? '' : ' (اختیاری)'}
            <textarea rows={3} maxLength={350} disabled={busy} value={detail} onChange={event => setDetail(event.target.value)}
              className="mt-1 w-full resize-y rounded-xl border border-slate-300 p-3 text-sm leading-7 focus-visible:outline-brand" />
          </label>
          <p className="text-xs leading-6 text-slate-600">فقط مدیران سامانه گزارش شما را می‌بینند.</p>
          {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
          <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-slate-900 px-4 font-bold text-white disabled:opacity-50">
            {busy ? 'در حال ارسال…' : 'ارسال گزارش'}
          </button>
        </form>
      )}
    </SupplierDialog>
  );
}

function StoreReviewFeed({ title, storeId, productId, accentColor, preview }: ReviewProps) {
  const titleId = useId();
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<ReviewPage & { offset: number }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [report, setReport] = useState<PublicReview>();
  const [reported, setReported] = useState<string[]>([]);
  const limit = productId ? 5 : 3;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    void reviewApi.published(storeId, productId, limit, offset, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const verified = result.items.filter(item => item.isVerifiedBuyer === true && (!productId || item.productId === productId));
      if (!verified.length && offset > 0) {
        setOffset(0);
        return;
      }
      setPage({ ...result, items: verified, offset });
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [storeId, productId, limit, offset, attempt]);

  if (!page?.items.length) {
    // A homepage section with no real reviews should take up no space.
    if (!productId) return null;
    if (loading) return <p role="status" className="py-4 text-sm text-slate-600">در حال بارگذاری نظرات…</p>;
    if (error) return (
      <div className="space-y-2 py-4 text-sm">
        <p role="alert">بارگذاری نظرات ناموفق بود.</p>
        <button type="button" className="min-h-11 rounded-lg border px-3 font-bold" onClick={() => setAttempt(value => value + 1)}>تلاش مجدد</button>
      </div>
    );
    return (
      <div className="space-y-1 py-4 text-sm leading-7 text-slate-700">
        <p className="font-bold">هنوز نظری برای این کالا ثبت نشده است.</p>
        <p>پس از تأیید تحویل، از بخش «سفارش‌های من» دربارهٔ خریدتان بنویسید.</p>
      </div>
    );
  }
  return (
    <section dir="rtl" data-testid={productId ? 'product-verified-reviews' : 'store-testimonials'} aria-labelledby={titleId}
      aria-busy={loading} className="min-w-0 space-y-4 py-2 text-start">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={titleId} className="flex items-center gap-2 text-base font-extrabold text-slate-900 sm:text-lg">
          <span aria-hidden="true" className="h-5 w-1 rounded-full" style={{ backgroundColor: accentColor }} />
          {productId ? 'تجربهٔ خرید این کالا' : title || 'تجربهٔ خریداران فروشگاه'}
        </h2>
        <span className="inline-flex items-center gap-1.5 text-sm text-slate-700" aria-live="polite">
          <Star aria-hidden="true" className="size-4 fill-amber-400 text-amber-500" />
          <strong className="text-base text-slate-900">{page.rating.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}</strong>
          <span>از ۵</span>
          <span aria-hidden="true">·</span>
          {toPersianDigits(page.total)} نظر
        </span>
      </header>
      <div className={productId ? 'grid gap-3' : 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'}>
        {page.items.map(item => (
          <figure key={item.id} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-4 pt-4 pb-1 text-slate-900 sm:px-5 sm:pt-5">
            <figcaption className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <bdi className="block text-sm font-extrabold [overflow-wrap:anywhere]">{item.displayName}</bdi>
                <VerifiedBuyerBadge />
              </div>
              <ReviewStars rating={item.rating} />
            </figcaption>
            {!productId && <p className="text-xs font-bold leading-6 text-slate-600 [overflow-wrap:anywhere]">{item.productTitle}</p>}
            <ReviewBody text={item.body} />
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-1 border-t border-slate-100">
              <ReviewDate value={item.createdAt} />
              {!preview && (reported.includes(item.id) ? <span role="status" className="text-xs font-bold text-emerald-800">گزارش ثبت شد</span> : (
                <button type="button" onClick={() => setReport(item)} aria-label={'گزارش نظر ' + item.displayName}
                  className="inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-xs text-slate-600 hover:text-rose-800 focus-visible:outline-2">
                  <Flag aria-hidden="true" className="size-3.5" /> گزارش
                </button>
              ))}
            </div>
          </figure>
        ))}
      </div>
      {page.total > limit && (
        <nav aria-label="صفحه‌های نظرات" className="flex flex-wrap items-center justify-center gap-3 text-sm font-bold text-slate-700">
          <button type="button" disabled={loading || page.offset === 0} onClick={() => { setOffset(page.offset - limit); setAttempt(value => value + 1); }}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 disabled:opacity-40">
            <ChevronRight className="size-4" aria-hidden="true" /> قبلی
          </button>
          <span aria-live="polite">{toPersianDigits(1 + page.offset / limit)} از {toPersianDigits(Math.ceil(page.total / limit))}</span>
          <button type="button" disabled={loading || page.offset + limit >= page.total} onClick={() => { setOffset(page.offset + limit); setAttempt(value => value + 1); }}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 disabled:opacity-40">
            بعدی <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
        </nav>
      )}
      {error && <p role="alert" className="text-sm text-rose-800">دریافت نظرها انجام نشد. <button type="button" className="min-h-11 font-bold underline" onClick={() => setAttempt(value => value + 1)}>تلاش مجدد</button></p>}
      {!preview && report && <ReportDialog storeId={storeId} review={report} onClose={() => setReport(undefined)}
        onReported={() => { setReported(current => [...current, report.id]); setReport(undefined); }} />}
    </section>
  );
}

// Remount before painting another store or product, including rapid switches.
export function VerifiedStoreReviews(props: ReviewProps) {
  if (!props.storeId) return null;
  return <StoreReviewFeed key={JSON.stringify([props.storeId, props.productId, props.preview])} {...props} />;
}
