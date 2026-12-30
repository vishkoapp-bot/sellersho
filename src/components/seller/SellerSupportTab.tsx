import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, ChevronDown, Headphones, MessageSquare } from 'lucide-react';
import { supportApi, type SupportRole, type SupportTicket } from '../../services/supportApi';
import { SupportTicketForm, supportCategoryLabels, supportStatusLabels } from '../support/SupportTicketForm';
import { PanelAction, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';

const questions = [
  ['چطور اولین کالا را اضافه کنم؟', 'از «کالاهای من» روی «افزودن محصول» بزن. کالا را جست‌وجو کن، سودش را بررسی کن و افزودن به فروشگاه را بزن.'],
  ['سود من چطور حساب می‌شود؟', 'در «تنظیم سود» قیمت خرید و قیمت فروش به مشتری را ببین. تخفیفی که خودت برای فروشگاه تعیین می‌کنی از سودت کم می‌شود.'],
  ['سفارش به مشتری نرسیده، چه کنم؟', 'در «سفارش‌ها» شماره سفارش را جست‌وجو کن. جزئیات و کد رهگیری را بررسی کن و اگر مشکلی هست از همان سفارش به پشتیبانی پیام بده.'],
  ['چه زمانی می‌توانم برداشت کنم؟', 'در «درآمد من» مبلغ قابل برداشت را ببین. سود در انتظار آزادسازی بعد از پایان مهلت مرجوعی همان سفارش آزاد می‌شود.'],
] as const;

function searchText(text: string) {
  return text.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[أآإ]/g, 'ا').replace(/[\s\u200c\u064b-\u065f]/g, '');
}

function SellerHelp() {
  const [query, setQuery] = useState('');
  const matches = questions.filter(([title, answer]) => query.trim().split(/\s+/u).every(word =>
    searchText(title + answer).includes(searchText(word))));
  return <section className="merchant-sheet merchant-stack seller-help" aria-label="پرسش‌های متداول">
    <label className="merchant-search">
      <Search aria-hidden size={19} />
      <input type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder="جست‌وجو در راهنما" aria-label="جست‌وجو در راهنما" />
    </label>
    {matches.map(([title, answer]) => <details key={title}>
      <summary>{title}<ChevronDown aria-hidden size={18} /></summary>
      <p>{answer}</p>
    </details>)}
    {!matches.length && <p role="status">راهنمایی پیدا نشد. واژهٔ دیگری بنویس یا به پشتیبانی پیام بده.</p>}
  </section>;
}

export function SellerSupportTab({ role = 'seller', storeId }: { role?: SupportRole; storeId?: string }) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [cursor, setCursor] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestedCursor = useRef('');
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (next = '') => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    requestedCursor.current = next;
    setLoading(true);
    setError('');
    try {
      const page = await supportApi.list(role, next, controller.signal);
      if (controller.signal.aborted) return;
      if (!Array.isArray(page?.tickets) || page.tickets.some(ticket => !ticket?.id)) throw new Error('پیام‌ها دریافت نشد. دوباره تلاش کن.');
      setTickets(current => next ? [...current, ...page.tickets] : page.tickets);
      setCursor(page.hasMore ? page.nextCursor : '');
    } catch (err: unknown) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'دریافت پیام‌ها انجام نشد.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    setTickets([]);
    setCursor('');
    void load();
    return () => request.current?.abort();
  }, [load]);

  const ticketForm = <SupportTicketForm key={`${role}:${storeId ?? ''}`} role={role} context={{ kind: 'general', storeId }} onCreated={() => void load()} />;

  return (
    <div dir="rtl" className="merchant-stack">
      <PanelTitle title={role === 'seller' ? 'راهنما و پشتیبانی' : 'گفت‌وگو با پشتیبانی'}
        subtitle={role === 'seller' ? 'پاسخ سؤال‌ها و پیگیری پیام‌هایت' : undefined}
        help="پاسخ‌ها را در همین بخش می‌بینی. برای پیگیری سفارش، شمارهٔ سفارش را در پیام بنویس یا از جزئیات همان سفارش پیام بفرست."
        status={!loading && !error && !tickets.length ? 'برای اولین پیام، موضوع و درخواستت را بنویس.' : undefined} />
      {role === 'seller' && <SellerHelp />}
      <details className="merchant-compose">
        <summary className="merchant-line"><Headphones aria-hidden="true" size={20} />
          پیام تازه به پشتیبانی
          <ChevronDown aria-hidden="true" className="ms-auto" size={20} />
        </summary>
        {ticketForm}
      </details>
      <section aria-label="پیام‌های پشتیبانی" className="merchant-stack">
        <div className="merchant-links">
          <h3>پیگیری پیام‌ها</h3>
          <PanelAction secondary onClick={() => void load()} pending={loading}>تازه‌سازی پیام‌ها</PanelAction>
        </div>
        {loading && <PanelLoading label="در حال دریافت پیام‌ها…" rows={2} />}
        {error && <PanelIssue retry={() => void load(requestedCursor.current)}>{error}</PanelIssue>}
        {tickets.map(ticket => (
          <details key={ticket.id} className="merchant-fold">
            <summary className="list-none">
              <div className="merchant-links">
                <div className="min-w-0">
                  <div className="merchant-line"><MessageSquare aria-hidden="true" size={16} /> <bdi>{ticket.subject}</bdi></div>
                  <p className="merchant-meta flex flex-wrap gap-2">
                    <span>{supportCategoryLabels[ticket.category] ?? supportCategoryLabels.general}</span>
                    {ticket.referenceLabel && <bdi dir="auto">{ticket.referenceLabel}</bdi>}
                    <span>{new Date(ticket.createdAt).toLocaleDateString('fa-IR')}</span>
                  </p>
                </div>
                <span className="merchant-line">
                  {supportStatusLabels[ticket.status] ?? 'در انتظار پاسخ'}
                  <ChevronDown aria-hidden="true" size={16} />
                </span>
              </div>
            </summary>
            <div className="merchant-stack border-t pt-3">
              {(ticket.messageTotal ?? 0) > ticket.messages.length && <p className="merchant-meta">آخرین پیام‌های این گفت‌وگو</p>}
              {ticket.messages.map((message, index) => <p key={index} className="whitespace-pre-wrap">{message}</p>)}
              <bdi dir="ltr" className="merchant-meta">{ticket.id}</bdi>
            </div>
          </details>
        ))}
        {cursor && <PanelAction secondary onClick={() => void load(cursor)} pending={loading}>پیام‌های قدیمی‌تر</PanelAction>}
      </section>
    </div>
  );
}
