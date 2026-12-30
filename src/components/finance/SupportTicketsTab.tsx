import { OfficeFacts, OfficeList } from '../admin/OfficeList';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ChevronDown, Headphones, LockKeyhole, RefreshCw, Search, Send } from 'lucide-react';
import { ApiError } from '../../services/apiClient';
import { newUuid } from '../../services/uuid';
import { supportApi, type StaffSupportMessage, type StaffSupportTicket, type StaffTicketFilters, type SupportStatus } from '../../services/supportApi';
import { toPersianDigits } from '../../utils/formatters';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { supportCategoryLabels, supportInputClass, supportPrimaryButtonClass, supportStatusLabels } from '../support/SupportTicketForm';

const staffRoleLabels: Record<string, string> = { customer: 'مشتری', seller: 'فروشنده', supplier: 'تأمین‌کننده' };
const secondaryButton = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50';

function TicketStatus({ status }: { status: SupportStatus }) {
  const tone = status === 'open' ? 'bg-amber-50 text-amber-900' : status === 'resolved' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-800';
  return <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${tone}`}>{supportStatusLabels[status] ?? status}</span>;
}

type TicketNotice = { action: 'reply' | 'status'; error?: boolean; text: string };

function TicketActionNotice({ notice }: { notice: TicketNotice }) {
  return <p role={notice.error ? 'alert' : 'status'} className={`rounded-xl p-3 text-sm ${notice.error ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{notice.text}</p>;
}

export function SupportTicketsTab() {
  const [tickets, setTickets] = useState<StaffSupportTicket[]>([]);
  const [nextCursor, setNextCursor] = useState('');
  const [loading, setLoading] = useState<'first' | 'more' | null>('first');
  const [error, setError] = useState('');
  const link = useRef(typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('ticket'));
  const [draftFilters, setDraftFilters] = useState<StaffTicketFilters>(() => link.current ? { query: link.current } : {});
  const [filters, setFilters] = useState<StaffTicketFilters>(draftFilters);
  const [active, setActive] = useState<StaffSupportTicket | null>(null);
  const listRequest = useRef<AbortController | null>(null);
  const hasFilters = Boolean(filters.query || filters.status);

  const load = useCallback(async (cursor = '') => {
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    setLoading(cursor ? 'more' : 'first');
    setError('');
    if (!cursor) {
      setTickets([]);
      setNextCursor('');
    }
    try {
      const page = await supportApi.staffList(filters, cursor, request.signal);
      if (request.signal.aborted) return;
      const requested = link.current && page.tickets.find(item => item.id === link.current);
      if (requested) { link.current = null; setActive(requested); }
      setTickets(previous => cursor ? [...previous, ...page.tickets] : page.tickets);
      setNextCursor(page.hasMore ? page.nextCursor ?? '' : '');
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : 'دریافت تیکت‌ها انجام نشد.');
    } finally {
      if (!request.signal.aborted) setLoading(null);
    }
  }, [filters]);

  useEffect(() => {
    void load();
    return () => { listRequest.current?.abort(); };
  }, [load]);

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilters({ ...draftFilters, query: draftFilters.query?.trim() });
  };

  const updateTicket = (status: SupportStatus, updatedAt?: string) => {
    if (!active) return;
    setActive({ ...active, status, updatedAt: updatedAt ?? active.updatedAt });
    setTickets(previous => filters.status && status !== filters.status
      ? previous.filter(ticket => ticket.id !== active.id)
      : previous.map(ticket => ticket.id === active.id ? { ...ticket, status, updatedAt: updatedAt ?? ticket.updatedAt } : ticket));
  };

  return <section dir="rtl" className="space-y-4 pb-6 text-slate-950">
    <OfficeList rows={tickets} open={setActive} action="مشاهدهٔ گفت‌وگو"
      render={ticket => <OfficeFacts title={ticket.subject} rows={[
        ['وضعیت', <TicketStatus status={ticket.status} />],
        ['درخواست‌کننده', staffRoleLabels[ticket.requesterRole] ?? ticket.requesterRole],
        ['موضوع', supportCategoryLabels[ticket.category] ?? supportCategoryLabels.general],
        ['شناسه', <bdi>{ticket.referenceLabel || ticket.relatedOrderNumber || ticket.id}</bdi>],
      ]} />}>
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-brand-bg p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-brand-border bg-white text-brand-deep"><Headphones aria-hidden="true" size={21} /></div>
          <div>
            <h2 className="text-lg font-extrabold sm:text-xl">تیکت‌های پشتیبانی</h2>
            <p className="mt-1 text-sm leading-6 text-slate-700">تیکت را پیدا کنید، گفت‌وگو را بخوانید و پاسخ یا وضعیت پیگیری را ثبت کنید.</p>
          </div>
        </div>
        <button type="button" onClick={() => void load()} disabled={Boolean(loading)} className={secondaryButton}>
          <RefreshCw aria-hidden="true" size={16} className={loading === 'first' ? 'animate-spin motion-reduce:animate-none' : ''} /> تازه‌سازی فهرست
        </button>
      </header>
      <form onSubmit={applyFilters} aria-label="جست‌وجوی تیکت‌ها" className="grid items-end gap-3 p-4 sm:grid-cols-[2fr_1fr_auto] sm:p-5">
        <label className="block space-y-1 text-sm font-bold">جست‌وجوی تیکت
          <span className="relative block">
            <Search aria-hidden="true" size={16} className="pointer-events-none absolute start-3 top-3 text-slate-500" />
            <input type="search" maxLength={120} value={draftFilters.query ?? ''} onChange={event => setDraftFilters(previous => ({ ...previous, query: event.target.value }))} placeholder="موضوع، شناسه تیکت یا شماره سفارش" className={`${supportInputClass} ps-9`} />
          </span>
        </label>
        <label className="block space-y-1 text-sm font-bold">وضعیت تیکت
          <select value={draftFilters.status ?? ''} onChange={event => setDraftFilters(previous => ({ ...previous, status: (event.target.value || undefined) as SupportStatus | undefined }))} className={supportInputClass}>
            <option value="">همه وضعیت‌ها</option>
            {Object.entries(supportStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <button type="submit" className={supportPrimaryButtonClass}>اعمال فیلتر</button>
      </form>
    </div>

    <section aria-labelledby="staff-ticket-results" aria-busy={Boolean(loading)} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 id="staff-ticket-results" className="font-extrabold">فهرست تیکت‌ها</h3>
          {!loading && !error && <p role="status" className="text-sm text-slate-600">{toPersianDigits(tickets.length)} تیکت نمایش داده شده</p>}
        </div>
        {hasFilters && <button type="button" className={secondaryButton} onClick={() => { setDraftFilters({}); setFilters({}); }}>پاک کردن فیلترها</button>}
      </div>
      {loading === 'first' && <p role="status" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">در حال دریافت تیکت‌ها…</p>}
      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
        <p>{error}</p><button type="button" className={secondaryButton} onClick={() => void load(nextCursor)}>تلاش دوباره</button>
      </div>}
      {!loading && !error && tickets.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
        {nextCursor ? 'تیکت‌های باقی‌مانده را نمایش دهید.' : hasFilters ? 'تیکتی با فیلترهای انتخاب‌شده پیدا نشد.' : 'تیکتی برای نمایش وجود ندارد.'}
      </p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {tickets.map(ticket => <article key={ticket.id} data-office-row={ticket.id} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h4 className="max-w-full wrap-anywhere text-sm font-extrabold">{ticket.subject}</h4>
            <TicketStatus status={ticket.status} />
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
            <span>{staffRoleLabels[ticket.requesterRole] ?? ticket.requesterRole}</span>
            <span>{supportCategoryLabels[ticket.category] ?? supportCategoryLabels.general}</span>
            {ticket.priority === 'high' && <span className="font-bold text-amber-900">اولویت بالا</span>}
            {ticket.priority === 'urgent' && <span className="font-bold text-rose-800">فوری</span>}
            <bdi className="max-w-full wrap-anywhere font-mono">{ticket.referenceLabel || ticket.relatedOrderNumber || ticket.id}</bdi>
          </div>
          <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <span className="text-xs text-slate-600">آخرین فعالیت <time dateTime={ticket.updatedAt || ticket.createdAt}>{new Date(ticket.updatedAt || ticket.createdAt).toLocaleDateString('fa-IR')}</time></span>
            <button type="button" aria-haspopup="dialog" onClick={() => setActive(ticket)} className={secondaryButton}>مشاهده گفت‌وگو</button>
          </footer>
        </article>)}
      </div>
      {nextCursor && !error && <div className="flex justify-center">
        <button type="button" className={secondaryButton} disabled={Boolean(loading)} onClick={() => void load(nextCursor)}>
          <ChevronDown aria-hidden="true" size={16} />{loading === 'more' ? 'در حال دریافت تیکت‌های بیشتر…' : 'نمایش تیکت‌های بیشتر'}
        </button>
      </div>}
    </section>

      </OfficeList>
    {active && <StaffTicketDialog key={active.id} ticket={active} onClose={() => setActive(null)} onUpdate={updateTicket} />}
  </section>;
}

function StaffTicketDialog({ ticket, onClose, onUpdate }: {
  ticket: StaffSupportTicket;
  onClose: () => void;
  onUpdate: (status: SupportStatus, updatedAt?: string) => void;
}) {
  const titleId = useId();
  const [thread, setThread] = useState<{ messages: StaffSupportMessage[]; status: SupportStatus } | null>(null);
  const [nextCursor, setNextCursor] = useState('');
  const [loading, setLoading] = useState<'first' | 'more' | null>('first');
  const [readError, setReadError] = useState('');
  const [notice, setNotice] = useState<TicketNotice | null>(null);
  const [busy, setBusy] = useState<'reply' | 'status' | null>(null);
  const [statusDraft, setStatusDraft] = useState<SupportStatus | ''>('');
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  const [draft, setDraft] = useState({ reply: '', note: '' });
  const delivery = useRef<{key:string;body:string;internal:boolean;ticket:string} | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const currentStatus = thread?.status ?? ticket.status;
  const nextStatus = statusDraft || currentStatus;
  const body = draft[mode];
  const internal = mode === 'note';

  const loadThread = useCallback(async (cursor = '') => {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setLoading(cursor ? 'more' : 'first');
    setReadError('');
    try {
      const result = await supportApi.staffThread(ticket.id, cursor, request.signal);
      if (request.signal.aborted) return;
      setThread(previous => ({ status: result.status, messages: cursor ? [...result.messages, ...(previous?.messages ?? [])] : result.messages }));
      setNextCursor(result.hasMore ? result.nextCursor ?? '' : '');
    } catch (cause) {
      if (!request.signal.aborted) setReadError(cause instanceof Error ? cause.message : 'دریافت گفت‌وگو انجام نشد.');
    } finally {
      if (!request.signal.aborted) setLoading(null);
    }
  }, [ticket.id]);

  useEffect(() => {
    void loadThread();
    return () => { requestRef.current?.abort(); };
  }, [loadThread]);

  const start = (action: 'reply' | 'status') => {
    submitting.current = true;
    setBusy(action);
    setNotice(null);
  };

  const finish = () => {
    submitting.current = false;
    setBusy(null);
  };

  const reply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || loading || !body.trim()) return;
    start('reply');
    try {
      if (!delivery.current || delivery.current.body !== body.trim() || delivery.current.internal !== internal || delivery.current.ticket !== ticket.id) {
        delivery.current = {key:newUuid(), body:body.trim(), internal, ticket:ticket.id};
      }
      const result = await supportApi.staffReply(ticket.id, body.trim(), internal, delivery.current.key);
      delivery.current = null;
      onUpdate(result.status, result.message?.createdAt);
      setDraft(previous => ({ ...previous, [mode]: '' }));
      setNotice({ action: 'reply', text: internal ? 'یادداشت داخلی ثبت شد.' : 'پاسخ برای درخواست‌دهنده ثبت شد.' });
      if (result.message) {
        const message = result.message;
        setThread(previous => previous && { status: result.status, messages: [...previous.messages, message] });
      } else {
        await loadThread();
      }
    } catch (cause) {
      const text = cause instanceof ApiError && cause.status === 0
        ? 'نتیجه ارسال مشخص نیست. گفت‌وگو را تازه‌سازی کنید و وجود پیام را بررسی کنید.'
        : cause instanceof Error ? cause.message : 'ثبت پیام انجام نشد.';
      setNotice({ action: 'reply', error: true, text });
    } finally {
      finish();
    }
  };

  const changeStatus = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || loading || nextStatus === currentStatus) return;
    start('status');
    try {
      const result = await supportApi.staffSetStatus(ticket.id, nextStatus);
      onUpdate(result.status, result.updatedAt);
      setThread(previous => previous && { ...previous, status: result.status });
      setStatusDraft('');
      setNotice({ action: 'status', text: 'وضعیت تیکت به‌روز شد.' });
    } catch (cause) {
      setNotice({ action: 'status', error: true, text: cause instanceof Error ? cause.message : 'تغییر وضعیت انجام نشد.' });
    } finally {
      finish();
    }
  };

  const header = <div className="border-b border-slate-200 bg-white px-4 pt-3 [&>div]:mb-0 [&>div]:border-0 [&_h3]:wrap-anywhere">
    <SupplierDialogHeading id={titleId} title={ticket.subject} onClose={onClose} busy={Boolean(busy)} />
  </div>;

  return <SupplierDialog titleId={titleId} onDismiss={busy ? undefined : onClose} wide header={header}>
    <div className="space-y-4">
      <dl className="grid gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-700 sm:grid-cols-2">
        <div><dt className="font-bold">شناسه تیکت</dt><dd><bdi className="wrap-anywhere font-mono">{ticket.id}</bdi></dd></div>
        <div><dt className="font-bold">درخواست‌دهنده</dt><dd>{staffRoleLabels[ticket.requesterRole] ?? ticket.requesterRole}{ticket.requesterAccountId && <> · <bdi className="wrap-anywhere font-mono">{ticket.requesterAccountId}</bdi></>}</dd></div>
        {ticket.referenceId && <div><dt className="font-bold">مرجع {supportCategoryLabels[ticket.category]}</dt><dd><bdi className="wrap-anywhere font-mono">{ticket.referenceLabel || ticket.referenceId}</bdi></dd></div>}
        {ticket.relatedOrderNumber && <div><dt className="font-bold">سفارش مرتبط</dt><dd><bdi className="wrap-anywhere font-mono">{ticket.relatedOrderNumber}</bdi></dd></div>}
      </dl>

      <section aria-labelledby={`${titleId}-thread`} aria-busy={Boolean(loading)} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 id={`${titleId}-thread`} className="font-extrabold">گفت‌وگو</h4>
          <div className="flex flex-wrap gap-2">
            {thread && <button type="button" className={secondaryButton} onClick={() => { composer.current?.scrollIntoView({ block: 'nearest' }); composer.current?.focus({ preventScroll: true }); }}><ArrowDown size={15} aria-hidden="true" />رفتن به پاسخ</button>}
            <button type="button" disabled={Boolean(busy || loading)} className={secondaryButton} onClick={() => void loadThread()}><RefreshCw size={15} aria-hidden="true" />تازه‌سازی گفت‌وگو</button>
          </div>
        </div>
        {loading === 'first' && !thread && <p role="status" className="text-sm text-slate-600">در حال دریافت گفت‌وگو…</p>}
        {readError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{readError}</p>}
        {nextCursor && <button type="button" disabled={Boolean(busy || loading)} className={secondaryButton} onClick={() => void loadThread(nextCursor)}>
          {loading === 'more' ? 'در حال دریافت پیام‌های قدیمی…' : 'نمایش پیام‌های قدیمی‌تر'}
        </button>}
        {thread?.messages.length === 0 && <p className="rounded-xl border border-slate-200 p-3 text-sm text-slate-600">پیامی برای این تیکت ثبت نشده است.</p>}
        {thread?.messages.map(message => <article key={message.id} className={`rounded-xl border p-3 ${message.isInternal ? 'border-amber-200 bg-amber-50' : message.isRequester ? 'border-slate-200 bg-slate-50' : 'border-brand-border bg-brand-bg'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
            <strong className="inline-flex items-center gap-1">{message.isInternal && <LockKeyhole size={14} aria-hidden="true" />}{message.isInternal ? 'یادداشت داخلی' : message.isRequester ? 'درخواست‌دهنده' : 'پاسخ پشتیبانی'}</strong>
            <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString('fa-IR')}</time>
          </div>
          <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-sm leading-7">{message.body}</p>
        </article>)}
      </section>

      {thread && <>
        <form onSubmit={reply} className="space-y-3 rounded-xl border border-slate-200 p-3">
          <fieldset disabled={Boolean(busy || loading)} className="space-y-3">
            <legend className="mb-2 text-sm font-extrabold">ثبت پیام</legend>
            <div className="flex flex-wrap gap-2" aria-label="دسترسی به پیام" role="group">
              <button type="button" aria-pressed={!internal} onClick={() => setMode('reply')} className={`${secondaryButton} aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:text-brand-deep`}>
                <Send size={15} aria-hidden="true" />پاسخ به درخواست‌دهنده
              </button>
              <button type="button" aria-pressed={internal} onClick={() => setMode('note')} className={`${secondaryButton} aria-pressed:border-amber-500 aria-pressed:bg-amber-50 aria-pressed:text-amber-900`}>
                <LockKeyhole size={15} aria-hidden="true" />یادداشت داخلی
              </button>
            </div>
            <p id={`${titleId}-visibility`} className={`rounded-lg px-3 py-2 text-sm leading-6 ${internal ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-700'}`}>
              {internal ? 'این یادداشت فقط برای تیم رسیدگی نمایش داده می‌شود.' : 'درخواست‌دهنده این پاسخ را در تیکت می‌بیند.'}
            </p>
            <label htmlFor={`${titleId}-reply`} className="block text-sm font-bold">{internal ? 'متن یادداشت داخلی' : 'متن پاسخ'}</label>
            <textarea ref={composer} id={`${titleId}-reply`} aria-describedby={`${titleId}-visibility`} rows={4} maxLength={10000}
              value={body} onChange={event => setDraft(previous => ({ ...previous, [mode]: event.target.value }))} className={supportInputClass} required />
            <button type="submit" disabled={!body.trim()} className={supportPrimaryButtonClass}>
              {busy === 'reply' ? 'در حال ثبت…' : internal ? 'ثبت یادداشت داخلی' : 'ارسال پاسخ به درخواست‌دهنده'}
            </button>
          </fieldset>
          {notice?.action === 'reply' && <TicketActionNotice notice={notice} />}
        </form>

        <form onSubmit={changeStatus} className="space-y-2 rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-extrabold">وضعیت پیگیری</h4><TicketStatus status={currentStatus} /></div>
          <fieldset disabled={Boolean(busy || loading)} className="flex flex-wrap items-end gap-2">
            <label className="min-w-36 flex-1 space-y-1 text-sm font-bold">تغییر وضعیت به
              <select className={supportInputClass} value={nextStatus} onChange={event => setStatusDraft(event.target.value as SupportStatus)}>
                {Object.entries(supportStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button type="submit" className={secondaryButton} disabled={nextStatus === currentStatus}>{busy === 'status' ? 'در حال ثبت…' : 'ثبت وضعیت'}</button>
          </fieldset>
          {notice?.action === 'status' && <TicketActionNotice notice={notice} />}
        </form>
      </>}
    </div>
  </SupplierDialog>;
}
