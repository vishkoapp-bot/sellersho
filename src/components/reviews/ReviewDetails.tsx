import { BadgeCheck, Star } from 'lucide-react';
import type { ReviewStatus } from '../../services/reviewApi';
import { toPersianDigits } from '../../utils/formatters';

export const reviewStatusLabels: Record<ReviewStatus, string> = {
  pending: 'در انتظار بررسی',
  published: 'منتشرشده',
  rejected: 'ردشده',
  hidden: 'پنهان‌شده',
  deleted: 'حذف‌شده',
};

export function ReviewStars({ rating }: { rating: number }) {
  return (
    <span role="img" aria-label={`امتیاز ` + toPersianDigits(rating) + ' از ۵'} className="inline-flex shrink-0 gap-0.5">
      {[1, 2, 3, 4, 5].map(value => (
        <Star key={value} aria-hidden="true" className={value <= rating ? 'size-4 fill-amber-400 text-amber-500' : 'size-4 text-slate-300'} />
      ))}
    </span>
  );
}

export function ReviewDate({ value }: { value: string }) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : (
    <time className="text-xs font-normal text-slate-500" dateTime={value}>
      {date.toLocaleDateString('fa-IR', { day: 'numeric', month: 'long', year: 'numeric' })}
    </time>
  );
}

export function VerifiedBuyerBadge() {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800">
      <BadgeCheck aria-hidden="true" className="size-4 shrink-0" />
      خریدار تأییدشده
    </span>
  );
}

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  const palette = status === 'published' ? 'bg-emerald-50 text-emerald-800'
    : status === 'pending' ? 'bg-amber-50 text-amber-900'
    : status === 'rejected' ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-700';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ` + palette}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {reviewStatusLabels[status] ?? 'بررسی‌شده'}
    </span>
  );
}
