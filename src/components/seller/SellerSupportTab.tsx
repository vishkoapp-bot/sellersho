import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Headphones, MessageSquare } from 'lucide-react';
import { supportApi, type SupportRole, type SupportTicket } from '../../services/supportApi';
import { SupportTicketForm, supportCategoryLabels, supportStatusLabels } from '../support/SupportTicketForm';
import { PanelAction, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';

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
      <PanelTitle title="گفت‌وگو با پشتیبانی"
        help="پاسخ‌ها را در همین بخش می‌بینی. برای پیگیری سفارش، شمارهٔ سفارش را در پیام بنویس یا از جزئیات همان سفارش پیام بفرست."
        status={!loading && !error && !tickets.length ? 'هنوز پیامی برای پشتیبانی نفرستاده‌ای. برای شروع، موضوع و شرح درخواست را بنویس.' : undefined} />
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
