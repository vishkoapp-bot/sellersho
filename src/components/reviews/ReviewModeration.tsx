import { PanelAction, PanelEmpty, PanelLoading, PanelTitle } from '../common/MerchantUI';
import { OfficeList, OfficeFacts } from '../admin/OfficeList';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Ban, Check, ChevronLeft, ChevronRight, EyeOff, Flag, MessageSquareText, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { ApiError } from '../../services/apiClient';
import { isContentTextValid } from '../../services/contentPolicy';
import { reviewApi, type ReviewDecision, type ReviewFilter, type ReviewQueue, type ReviewQueueItem, type ReviewScope } from '../../services/reviewApi';
import { toPersianDigits } from '../../utils/formatters';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import { ReviewDate, ReviewStars, ReviewStatusBadge, VerifiedBuyerBadge, reviewStatusLabels } from './ReviewDetails';

type Action = ReviewDecision | 'blocked' | 'unblocked';
type Selection = { item: ReviewQueueItem; action: Action };
const pageSize = 20;
const adminFilters: ReviewFilter[] = ['all', 'reported', 'pending', 'published', 'rejected', 'hidden', 'deleted', 'blocked'];
const sellerFilters: ReviewFilter[] = ['pending', 'published', 'rejected', 'hidden', 'all'];
const filterLabels: Record<ReviewFilter, string> = { ...reviewStatusLabels, all: 'همه', reported: 'گزارش‌شده', blocked: 'نویسندگان محدودشده' };
const successText: Record<Action, string> = {
  published: 'نظر منتشر شد.',
  rejected: 'نظر رد شد. دلیل در بخش سفارش‌های خریدار نمایش داده می‌شود.',
  hidden: 'نظر از دید عموم پنهان شد.',
  deleted: 'نظر حذف شد.',
  dismissed: 'گزارش‌ها بررسی و بسته شدند. نظر همچنان منتشر است.',
  blocked: 'ثبت نظر و گزارش برای این نویسنده غیرفعال شد.',
  unblocked: 'محدودیت ثبت نظر و گزارش برداشته شد.',
};
const actionDetails: Record<Action, { title: string; detail: string; submit: string }> = {
  published: { title: 'انتشار نظر', detail: 'نظر برای بازدیدکنندگان فروشگاه نمایش داده می‌شود.', submit: 'انتشار' },
  rejected: { title: 'رد نظر', detail: 'خریدار دلیل رد نظر را در بخش سفارش‌هایش می‌بیند.', submit: 'ثبت دلیل و رد نظر' },
  hidden: { title: 'پنهان کردن نظر', detail: 'نظر از صفحهٔ کالا و فروشگاه برداشته و گزارش‌های آن بسته می‌شود. انتشار دوباره ممکن است.', submit: 'پنهان کردن' },
  deleted: { title: 'حذف نظر', detail: 'نظر از دسترس عموم خارج می‌شود و امکان انتشار مجدد نخواهد داشت. سوابق بررسی برای مدیر باقی می‌ماند.', submit: 'تأیید حذف' },
  dismissed: { title: 'بستن گزارش‌ها', detail: 'همهٔ گزارش‌های باز این نظر بسته می‌شوند. متن نظر همچنان قابل مشاهده خواهد بود.', submit: 'بستن گزارش‌ها' },
  blocked: { title: 'محدود کردن نویسنده', detail: 'نظرهای منتشرشدهٔ این کاربر در همهٔ فروشگاه‌ها پنهان می‌شوند و امکان ثبت نظر و گزارش را از دست می‌دهد. امکان خرید او تغییری نمی‌کند.', submit: 'اعمال محدودیت' },
  unblocked: { title: 'رفع محدودیت نویسنده', detail: 'این کاربر دوباره می‌تواند نظر و گزارش ثبت کند. نظرهای پنهان‌شده برای انتشار دوباره نیاز به بررسی دارند.', submit: 'رفع محدودیت' },
};
const button = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50';
const positiveButton = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-bold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-emerald-800 disabled:opacity-50';

function DecisionDialog({ selection, onClose, onConfirm, busy, error, admin }: {
  admin: boolean;
  selection: Selection; busy: boolean; error: string; onClose: () => void; onConfirm: (reason: string) => void;
}) {
  const titleId = useId();
  const [reason, setReason] = useState('');
  const [validation, setValidation] = useState('');
  const { item, action } = selection;
  const { title, detail, submit } = actionDetails[action];
  const required = action === 'rejected' || action === 'blocked';
  const destructive = ['deleted', 'blocked', 'rejected'].includes(action);
  function confirm(event: FormEvent) {
    event.preventDefault();
    const text = reason.trim();
    if ((required || text) && (Array.from(text).length < 4 || !isContentTextValid(text, 400))) {
      setValidation('دلیل را در ۴ تا ۴۰۰ نویسه، بدون پیوند، کد و اطلاعات تماس بنویسید.');
      return;
    }
    onConfirm(text);
  }
  return (
    <SupplierDialog titleId={titleId} onDismiss={busy ? undefined : onClose}>
      <SupplierDialogHeading id={titleId} title={title} detail={item.displayName + ' · ' + item.productTitle} busy={busy} onClose={onClose} />
      <form className="space-y-4 text-sm" onSubmit={confirm}>
        <p className="leading-7 text-slate-700">{detail}</p>
        <label className="block font-bold">{action === 'rejected' ? 'دلیل رد نظر' : required ? 'دلیل محدودیت' : 'یادداشت مدیر (اختیاری)'}
          <textarea value={reason} onChange={event => { setReason(event.target.value); setValidation(''); }}
            disabled={busy} required={required} rows={3} maxLength={400}
            className="mt-2 block w-full resize-y rounded-xl border border-slate-300 p-3 font-normal leading-7 focus-visible:outline-brand" />
        </label>
        {(validation || error) && <p role="alert" className="leading-7 text-rose-800">{validation || error}</p>}
        <div className="flex flex-wrap gap-2">
          {admin ? <button type="submit" disabled={busy} className={'min-h-11 rounded-xl px-4 font-bold text-white disabled:opacity-50 ' + (destructive ? 'bg-rose-700' : 'bg-slate-900')}>
            {busy ? 'در حال ثبت…' : submit}
          </button> : <PanelAction type="submit" pending={busy}
            reason={required && Array.from(reason.trim()).length < 4 ? 'دلیل را در ۴ تا ۴۰۰ نویسه بنویس.' : undefined}>
            {submit}
          </PanelAction>}
          <button type="button" className={button} disabled={busy} onClick={onClose}>انصراف</button>
        </div>
      </form>
    </SupplierDialog>
  );
}

function ModerationRow({ item, admin, busy, act }: {
  item: ReviewQueueItem; admin: boolean; busy: boolean; act: (action: Action) => void;
}) {
  const mayPublish = (item.isVerifiedBuyer && (item.status === 'pending' || (admin && item.status === 'rejected')))
    || (admin && item.status === 'hidden');
  return (
    <article data-office-row={admin ? item.id : undefined} id={!admin ? `seller-review-${item.id}` : undefined} className="min-w-0 space-y-3 px-4 py-5 sm:px-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <h3 className="text-sm font-extrabold leading-6 text-slate-900 [overflow-wrap:anywhere]">{item.productTitle || item.productId}</h3>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <bdi className="font-bold text-slate-800 [overflow-wrap:anywhere]">{item.displayName}</bdi>
            {item.isVerifiedBuyer ? <VerifiedBuyerBadge /> : <span>نظر قدیمی</span>}
            {admin && item.storeName && <span className="[overflow-wrap:anywhere]">{item.storeName}</span>}
            <ReviewDate value={item.createdAt} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3"><ReviewStars rating={item.rating} /><ReviewStatusBadge status={item.status} /></div>
      </header>
      <p className="whitespace-pre-wrap text-sm leading-7 text-slate-800 [overflow-wrap:anywhere]" dir="auto">{item.body}</p>
      {item.reason && <p className="border-s-2 border-slate-200 ps-3 text-xs leading-6 text-slate-700 [overflow-wrap:anywhere]">
        <strong>{item.status === 'rejected' ? 'دلیل رد نظر' : 'یادداشت بررسی'}</strong> · {item.reason}
      </p>}
      {admin && item.blocked && <p className="text-xs leading-6 text-rose-800 [overflow-wrap:anywhere]">
        <strong>نویسنده محدود شده است</strong> {item.blockReason && ' · ' + item.blockReason}
      </p>}
      {admin && !!item.reportCount && (
        <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          <strong className="flex flex-wrap items-center gap-1.5"><Flag aria-hidden="true" className="size-4" />
            {toPersianDigits(item.reportCount)} گزارش باز
            {item.reportCount > (item.reportReasons?.length ?? 0) && <span className="text-xs font-normal">(۱۰ گزارش اخیر)</span>}
          </strong>
          <ul className="list-inside list-disc space-y-1 text-xs leading-6">
            {item.reportReasons?.map((reason, index) => <li key={index} className="[overflow-wrap:anywhere]">{reason}</li>)}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {mayPublish && !item.blocked && <button type="button" disabled={busy} onClick={() => act('published')} className={positiveButton}>
          <Check aria-hidden="true" className="size-4" /> {item.status === 'pending' ? 'تأیید و انتشار' : 'انتشار دوباره'}
        </button>}
        {item.status === 'pending' && <button type="button" disabled={busy} onClick={() => act('rejected')} className={button}>
          <X aria-hidden="true" className="size-4" /> رد با دلیل
        </button>}
        {admin && !!item.reportCount && <button type="button" disabled={busy} onClick={() => act('dismissed')} className={button}>
          <ShieldCheck aria-hidden="true" className="size-4" /> بستن گزارش‌ها
        </button>}
        {admin && item.status === 'published' && <button type="button" disabled={busy} onClick={() => act('hidden')} className={button}>
          <EyeOff aria-hidden="true" className="size-4" /> پنهان کردن
        </button>}
        {admin && item.canBlock && <button type="button" disabled={busy} onClick={() => act(item.blocked ? 'unblocked' : 'blocked')} className={button}>
          <Ban aria-hidden="true" className="size-4" /> {item.blocked ? 'رفع محدودیت نویسنده' : 'محدود کردن نویسنده'}
        </button>}
        {admin && item.status !== 'deleted' && <button type="button" disabled={busy} onClick={() => act('deleted')}
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold text-rose-800 hover:bg-rose-50 disabled:opacity-50">
          <Trash2 aria-hidden="true" className="size-4" /> حذف
        </button>}
      </div>
    </article>
  );
}

type ModerationProps = ReviewScope & { onPending?: (count: { storeId: string; label: string }) => void };

function ModerationPanel({ role, storeId, onPending }: ModerationProps) {
  const admin = role === 'admin';
  const [filter, setFilter] = useState<ReviewFilter>(admin ? 'all' : 'pending');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [queue, setQueue] = useState<ReviewQueue>();
  const [loadError, setLoadError] = useState('');
  const [selection, setSelection] = useState<Selection>();
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const submitting = useRef(false);

  function reload() {
    setQueue(undefined);
    setLoadError('');
    setActionError('');
    setRevision(value => value + 1);
  }
  function changePage(next: number, status: ReviewFilter = filter) {
    setNotice('');
    setFilter(status);
    setOffset(next);
    reload();
  }

  useEffect(() => {
    const controller = new AbortController();
    const scope: ReviewScope = role === 'admin' ? { role } : { role, storeId };
    void reviewApi.queue(scope, filter, offset, pageSize, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(result.reviews)) throw new Error('فهرست نظرها دریافت نشد.');
      if (offset > 0 && result.reviews.length === 0) { setOffset(previous => Math.max(0, previous - pageSize)); return; }
      if (storeId && filter === 'pending') {
        const total = offset + result.reviews.length;
        onPending?.({ storeId, label: total ? total.toLocaleString('fa-IR') + (result.hasMore ? '+' : '') : '' });
      }
      setQueue(result);
    }).catch(cause => {
      if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : 'دریافت نظرها انجام نشد.');
    });
    return () => controller.abort();
  }, [role, storeId, filter, offset, revision, onPending]);

  async function submit({ item, action }: Selection, reason: string) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      if (action === 'blocked' || action === 'unblocked') {
        if (!admin) return;
        await reviewApi.block(item.id, action === 'blocked', reason);
      } else {
        const scope: ReviewScope = role === 'admin' ? { role } : { role, storeId };
        await reviewApi.moderate(scope, item.id, action, reason);
      }
      setSelection(undefined);
      setNotice(successText[action]);
      reload();
    } catch (cause) {
      if (cause instanceof ApiError && [404, 409].includes(cause.status)) {
        setSelection(undefined);
        reload();
      }
      setActionError(cause instanceof Error ? cause.message : 'تغییر وضعیت نظر انجام نشد.');
    } finally { submitting.current = false; setBusy(false); }
  }

  return (
    <section dir="rtl" aria-label="نظرات مشتریان" className="min-w-0 space-y-4 text-start">
      {!admin ? <PanelTitle title="نظرات مشتریان" subtitle="نظر خریدارها را بررسی کن و برای نمایش در فروشگاه تأیید کن."
        help="فقط خریدارانی که تحویل سفارش را تأیید کرده‌اند می‌توانند نظر بدهند. نظر تأییدشده در همین فروشگاه و صفحهٔ همان کالا منتشر می‌شود. برای رد نظر، دلیل را بنویس."
        action={<button type="button" className="merchant-link" disabled={busy}
          aria-busy={!queue && !loadError} onClick={() => { setNotice(''); reload(); }}>
          <RefreshCw size={16} aria-hidden="true" />به‌روزرسانی</button>} />
        : <SupplierSectionHeading title="نظرات مشتریان" icon={<MessageSquareText />}
        description={admin ? 'نظرهای فروشگاه‌ها را مرور کنید و به گزارش‌های مشتریان رسیدگی کنید.'
          : 'نظر خریداران فروشگاهت را بررسی و منتشر کن.'}
        help={admin ? 'تأیید فروشنده برای انتشار نظر کافی است؛ گزارش‌های مشتریان را هم از همین صف رسیدگی می‌کنید.'
          : 'فقط خریدارانی که تحویل سفارش را تأیید کرده‌اند می‌توانند نظر بدهند. با تأیید تو، نظر در فروشگاه و صفحهٔ همان کالا منتشر می‌شود. نظر نامناسب را می‌توانی رد یا پنهان کنی.'}
        action={<button type="button" className={button} disabled={busy} onClick={() => { setNotice(''); reload(); }}>
          <RefreshCw className="size-4" aria-hidden="true" /> به‌روزرسانی
        </button>} />}
      {!admin && <div className="seller-review-tips merchant-sheet merchant-stack">
        <h3>راهنمای انتشار</h3>
        <p>با تأیید، نظر روی صفحهٔ همین کالا نمایش داده می‌شود. برای رد کردن نظر، دلیل را بنویس.</p>
        {queue?.reviews.length ? <ul>{queue.reviews.map(item =>
          <li key={item.id}><a href={`#seller-review-${item.id}`}>{item.productTitle || item.productId}<span>{item.rating} از ۵</span></a></li>
        )}</ul> : null}
      </div>}
      {!admin ? <div className="merchant-line flex-wrap seller-review-filters">
        <div role="group" aria-label="وضعیت نظر" className="merchant-tabs">
          {sellerFilters.map(status => <button key={status} type="button" aria-pressed={filter === status}
            disabled={busy} onClick={() => changePage(0, status)}>{filterLabels[status]}</button>)}
        </div>
        <label className="merchant-line flex-wrap">
          وضعیت نظر
          <select value={filter} disabled={busy} onChange={event => changePage(0, event.target.value as ReviewFilter)}>
            {sellerFilters.map(status => <option key={status} value={status}>{filterLabels[status]}</option>)}
          </select>
        </label>
        {queue && <span className="merchant-meta tabular-nums">
          {queue.reviews.length.toLocaleString('fa-IR')} نظر در این صفحه
        </span>}
      </div> : <div role="group" aria-label="فیلتر نظرات" className="flex flex-wrap gap-2">
        {adminFilters.map(status => (
          <button key={status} type="button" disabled={busy} aria-pressed={status === filter} onClick={() => changePage(0, status)}
            className={'min-h-11 rounded-full border px-3.5 text-xs font-bold focus-visible:outline-2 focus-visible:outline-brand ' +
              (filter === status ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50')}>
            {filterLabels[status]}
          </button>
        ))}
      </div>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm leading-7 text-emerald-900">{notice}</p>}
      {actionError && !selection && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm leading-7 text-rose-800">{actionError}</p>}
      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
          <span className="[overflow-wrap:anywhere]">{loadError}</span>
          <button type="button" className={button} onClick={reload}>تلاش مجدد</button>
        </div>
      ) : !queue ? (
        admin ? <p role="status" className="py-6 text-sm text-slate-700">در حال دریافت نظرات…</p>
          : <PanelLoading label="در حال دریافت نظرات…" rows={3} />
      ) : !admin && !queue.reviews.length ? (
        <PanelEmpty icon={<MessageSquareText size={24} aria-hidden="true" />}
          title={filter === 'pending' ? 'نظری در انتظار بررسی نیست.' : 'نظری ثبت نشده است.'}
          detail="پس از تأیید تحویل، مشتری می‌تواند برای کالای خریداری‌شده نظر بنویسد."
          action={<PanelAction secondary onClick={() => filter === 'all' ? reload() : changePage(0, 'all')}>
            {filter === 'all' ? 'بررسی دوباره' : 'همهٔ نظرها'}
          </PanelAction>} />
      ) : queue.reviews.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-700">
          <MessageSquareText aria-hidden="true" className="mx-auto mb-3 size-7 text-slate-400" />
          {filter === 'pending' ? 'نظری در انتظار بررسی نیست.' : filter === 'reported' ? 'گزارش بازی وجود ندارد.' : 'نظری ثبت نشده است.'}
        </div>
      ) : (
        <>
          <OfficeList rows={admin ? queue.reviews : []} render={item => <OfficeFacts title={item.productTitle || item.productId} rows={[
            ['نویسنده', item.displayName], ['ویترین', item.storeName || '—'], ['امتیاز', <ReviewStars rating={item.rating} />],
            ['وضعیت', <ReviewStatusBadge status={item.status} />], ['زمان', <ReviewDate value={item.createdAt} />],
          ]} />}>
          <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
            {queue.reviews.map(item => (
              <ModerationRow key={item.id} item={item} admin={admin} busy={busy} act={action => {
                setActionError('');
                if (action === 'published' && item.status === 'pending') void submit({ item, action }, '');
                else setSelection({ item, action });
              }} />
            ))}
          </div>
          </OfficeList>
          {(offset > 0 || queue.hasMore) && <nav aria-label="صفحه‌های نظرات" className="flex flex-wrap items-center justify-center gap-3 text-sm font-bold">
            <button type="button" disabled={busy || offset === 0} onClick={() => changePage(offset - pageSize)} className={button}>
              <ChevronRight className="size-4" aria-hidden="true" /> قبلی
            </button>
            <span>صفحهٔ {toPersianDigits(offset / pageSize + 1)}</span>
            <button type="button" disabled={busy || !queue.hasMore} onClick={() => changePage(offset + pageSize)} className={button}>
              بعدی <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
          </nav>}
        </>
      )}
      {selection && <DecisionDialog admin={admin} selection={selection} busy={busy} error={actionError}
        onClose={() => { setSelection(undefined); setActionError(''); }}
        onConfirm={reason => void submit(selection, reason)} />}
    </section>
  );
}

export function ReviewModeration(scope: ModerationProps) {
  return <ModerationPanel key={scope.role + '/' + (scope.storeId ?? '')} {...scope} />;
}
