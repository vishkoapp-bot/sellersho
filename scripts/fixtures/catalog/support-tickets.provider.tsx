import React from 'react';
import { createRoot } from 'react-dom/client';
import { SupportTicketsTab } from '../../../src/components/finance/SupportTicketsTab';
import type { StaffSupportMessage, StaffSupportTicket } from '../../../src/services/supportApi';

const time = '2026-11-19T10:00:00Z';
const tickets: StaffSupportTicket[] = [
  { id: 'ticket-new', subject: 'آخرین تیکت فروشنده', requesterRole: 'seller', requesterAccountId: 'seller-1', relatedOrderNumber: 'SH-110', status: 'open', category: 'order', createdAt: time },
  { id: 'ticket-old', subject: 'پیگیری محموله قدیمی', requesterRole: 'supplier', requesterAccountId: 'supplier-1', relatedOrderNumber: 'SH-220', status: 'open', category: 'shipment', createdAt: time },
];
const messages: StaffSupportMessage[] = [
  { id: 'oldest', body: 'پیام آغاز تیکت', createdAt: time, isInternal: false, isRequester: true },
  { id: 'latest', body: 'آخرین پیام درخواست‌دهنده', createdAt: time, isInternal: false, isRequester: true },
];
const supportFixture = { listCalls: [] as Record<string, string>[], actions: [] as unknown[] };
Object.assign(window, { supportFixture });

window.fetch = async (input, init) => {
  const url = new URL(String(input), location.href);
  if (url.pathname.endsWith('/admin/support/tickets')) {
    supportFixture.listCalls.push(Object.fromEntries(url.searchParams));
    const search = url.searchParams.get('query');
    const status = url.searchParams.get('status');
    const matches = tickets.filter(item => (!search || item.id === search || item.subject.includes(search) || item.relatedOrderNumber.includes(search)) && (!status || item.status === status));
    const start = url.searchParams.has('cursor') ? 1 : 0;
    return Response.json({ tickets: matches.slice(start, start + 1), hasMore: start + 1 < matches.length, nextCursor: 'older-ticket-page' });
  }
  const ticket = tickets.find(item => url.pathname.includes(`/admin/tickets/${item.id}`));
  if (!ticket) return new Response(null, { status: 404 });
  if (init?.method === 'PATCH') {
    const { status } = JSON.parse(String(init.body));
    supportFixture.actions.push({ id: ticket.id, status });
    ticket.status = status;
    return Response.json({ ticketId: ticket.id, status, updatedAt: time });
  }
  if (init?.method === 'POST') {
    const { body, isInternal } = JSON.parse(String(init.body));
    supportFixture.actions.push({ id: ticket.id, body, isInternal });
    if (!isInternal && ticket.status === 'open') ticket.status = 'assigned';
    const message = { id: `msg-${messages.length}`, body, isInternal, isRequester: false, createdAt: time };
    messages.push(message);
    return Response.json({ success: true, ticketId: ticket.id, status: ticket.status, message });
  }
  if (url.searchParams.has('cursor')) return Response.json({ messages: messages.slice(0, -1), status: ticket.status, hasMore: false });
  return Response.json({ messages: messages.slice(-1), status: ticket.status, hasMore: true, nextCursor: 'older-thread-page' });
};

createRoot(document.getElementById('root')!).render(<SupportTicketsTab />);
