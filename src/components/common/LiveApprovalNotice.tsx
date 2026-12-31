import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import type { OutboxNotification, RoleNotificationsApi } from '../../services/notificationsApi';

export function approvalTarget(item: OutboxNotification) {
  const center = item.payload?.center_id;
  const kind = item.payload?.center_kind;
  if ((item.kind === 'approval_requested' || item.kind === 'payout_requested') && typeof center === 'string'
    && (kind === 'price' || kind === 'early' || kind === 'ticket' || kind === 'settlement' || kind === 'shipping' || kind === 'trust' || kind === 'challenge' || kind === 'withdrawal') && center.trim()) return 'center:' + kind + ':' + center;
  const id = item.payload?.approval_id;
  return (item.kind === 'approval_requested' || item.kind === 'store_change_requested') &&
    typeof id === 'string' && id.trim() ? id : undefined;
}

function isStoreResult(item: OutboxNotification) {
  return (item.kind === 'approval_rejected' || item.kind === 'store_change_approved') &&
    ['store_name', 'store_slug', 'custom_domain'].includes(String(item.payload?.entity_type));
}

export function useLiveApprovals(api: RoleNotificationsApi, token: string | undefined, admin: boolean, setCount: (count: number) => void) {
  const [notice, setNotice] = useState<OutboxNotification>();
  const [refreshKey, setRefreshKey] = useState('');
  useEffect(() => {
    setNotice(undefined);
    setRefreshKey('');
    setCount(0);
    if (!token) return;
    let stopped = false;
    let timer: number;
    let after: string | undefined;
    let seen = new Set<string>();
    let current: AbortController | undefined;
    async function refresh(immediate = false) {
      window.clearTimeout(timer);
      current?.abort();
      if (stopped || document.hidden) return;
      const request = new AbortController();
      current = request;
      let delay = 3000;
      const started = Date.now();
      try {
        const result = await api.getNotifications({ after: immediate ? undefined : after, signal: request.signal });
        if (stopped || request.signal.aborted) return;
        const rows = result.notifications;
        const latest = rows[0]?.id || 'empty';
        setCount(result.unreadCount);
        if (after && latest !== after) {
          setRefreshKey(latest);
          const fresh = rows.find(n => !seen.has(n.id) && n.status !== 'read' && (admin ? approvalTarget(n) : isStoreResult(n)));
          if (fresh) setNotice(fresh);
        }
        // Older servers and fixtures can return instantly without waiting.
        delay = after === latest && Date.now() - started < 1000 ? 3000 : 0;
        after = latest;
        seen = new Set(rows.map(n => n.id));
      } catch { /* Keep the previous count and reconnect. */ }
      if (!stopped && !request.signal.aborted) timer = window.setTimeout(refresh, delay);
    }
    const resume = () => void refresh(true);
    resume();
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      current?.abort();
      window.clearTimeout(timer);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [api, token, admin, setCount]);
  return { notice, refreshKey, dismiss: () => setNotice(undefined) };
}

export function LiveApprovalNotice({ item, dismiss, open }: {
  item: OutboxNotification; dismiss: () => void; open: () => void;
}) {
  return (
    <aside role="status" aria-live="polite" className="fixed inset-x-3 top-20 z-40 mx-auto flex max-w-md items-start gap-2 rounded-2xl border border-brand-border bg-white p-3 text-start shadow-lg" dir="rtl">
      <Bell className="mt-2 size-5 shrink-0 text-brand-deep" aria-hidden="true" />
      <button type="button" onClick={open} className="min-w-0 flex-1 text-start [overflow-wrap:anywhere]">
        <strong className="block text-sm leading-6 text-slate-900">{item.title}</strong>
        <span className="line-clamp-2 text-xs leading-6 text-slate-700">{item.body}</span>
        <span className="block text-xs font-bold leading-7 text-brand-deep">{approvalTarget(item) ? 'بررسی همین درخواست' : 'نمایش اعلان‌های فروشگاه'}</span>
      </button>
      <button type="button" onClick={dismiss} className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" aria-label="بستن اعلان"><X className="size-4" /></button>
    </aside>
  );
}
