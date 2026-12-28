import React, { useEffect, useState } from 'react';
import { supplierApi, SupplierNotification } from '../../services/supplierApi';
import { Bell, CheckCircle2, XCircle } from 'lucide-react';
import { MerchantInbox } from '../common/MerchantInbox';

// Supplier rejection-notification drawer (DESIGN.md §4.3).
// Deliberately NOT a reuse of src/components/common/NotificationDrawer:
// that drawer is the customer inbox (GET /api/v1/notifications +
// referral bonuses, with a confirm-free read-only list), while this
// one is the supplier inbox with actions for proposal rejections and approvals.
// This drawer reads the supplier-scoped outbox via
// supplierApi.getNotifications() and marks read via
// supplierApi.markNotificationsRead() — server-side, not local-only.
// The server filters the supplier inbox to supplier-addressed kinds
// (see the backend spec §4.3 keep-list).

export const countUnreadNotifications = (items: SupplierNotification[]): number =>
  items.filter((n) => n.status !== 'read').length;

// Read/unread tabs (ITEM 3): counts and filtering are pure so the tab
// contract is unit-testable without mounting the drawer. Tabs count
// the FULL list; filtering never changes the bell count (the header
// subtitle and onUnreadCountChange always derive from `notifications`).
export type NotificationTab = 'all' | 'unread' | 'read';

export const NOTIFICATION_TAB_LABELS: Record<NotificationTab, string> = {
  all: 'همه',
  unread: 'خوانده نشده',
  read: 'خوانده شده',
};

export const countSupplierNotificationsByTab = (items: SupplierNotification[]): Record<NotificationTab, number> => ({
  all: items.length,
  unread: items.filter((n) => n.status !== 'read').length,
  read: items.filter((n) => n.status === 'read').length,
});

export const filterSupplierNotificationsByTab = (items: SupplierNotification[], tab: NotificationTab): SupplierNotification[] => {
  if (tab === 'unread') return items.filter((n) => n.status !== 'read');
  if (tab === 'read') return items.filter((n) => n.status === 'read');
  return items;
};

// Standalone per-item mark-read (ITEM 3) — deliberately NOT coupled
// to selectProposalFromNotification: that helper only marks read as a
// side effect of the resubmit CTA, so a non-rejection row (or a
// rejection without proposal_id) had no per-item read path at all.
// Same best-effort pattern as the role drawer: POSTs {ids: [id]} and
// returns whether a call was attempted; the caller flips the row
// locally regardless of the POST outcome.
export const markOneSupplierNotificationRead = (
  item: SupplierNotification,
  markRead: (ids: string[]) => Promise<unknown>,
): boolean => {
  if (item.status === 'read') return false;
  void markRead([item.id]).catch(() => undefined);
  return true;
};

export const rejectionProposalId = (item: SupplierNotification): string | null =>
  item.kind === 'proposal_rejected' ? (item.payload?.proposal_id || null) : null;

// CTA decision for one drawer item, extracted so the click handler's
// contract is unit-testable without a DOM: renderToStaticMarkup renders
// the button but can never dispatch its onClick. The component's onClick
// calls this function verbatim. Returns the navigated proposal id, or
// null when the item has no resubmit target. The mark-read is best-effort
// and never blocks (or fails) the navigation; onMarkedRead reports the
// server's unreadCount when present, undefined when absent.
export const selectProposalFromNotification = (
  item: SupplierNotification,
  onSelectProposal: (proposalId: string) => void,
  markRead: (ids: string[]) => Promise<{ unreadCount?: number } | void>,
  onMarkedRead?: (unreadCount: number | undefined) => void,
): string | null => {
  const proposalId = rejectionProposalId(item);
  if (!proposalId) return null;
  void markRead([item.id])
    .then((res) => { onMarkedRead?.(typeof res?.unreadCount === 'number' ? res.unreadCount : undefined); })
    .catch(() => undefined);
  onSelectProposal(proposalId);
  return proposalId;
};

const formatNotifDate = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('fa-IR')} ${d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}`;
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSelectProposal: (proposalId: string) => void;
  onSelectProduct?: (productId: string) => void;
  onUnreadCountChange?: (count: number) => void;
  // Test seam (and only that): when provided, the drawer renders this
  // list instead of fetching. Production never passes it.
  initialNotifications?: SupplierNotification[];
  // Test seam (and only that): the tab the drawer opens on.
  // Production never passes it; the default tab is 'all'.
  initialTab?: NotificationTab;
}

export const SupplierNotificationDrawer: React.FC<Props> = ({
  isOpen,
  onClose,
  onSelectProposal,
  onSelectProduct,
  onUnreadCountChange,
  initialNotifications,
  initialTab,
}) => {
  const [notifications, setNotifications] = useState<SupplierNotification[]>(initialNotifications ?? []);
  const [loading, setLoading] = useState(!initialNotifications);
  const [loadError, setLoadError] = useState('');
  const [markError, setMarkError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<NotificationTab>(initialTab ?? 'all');

  useEffect(() => {
    if (!isOpen) return;
    setMarkError('');
    if (initialNotifications) {
      setNotifications(initialNotifications);
      setLoading(false);
      onUnreadCountChange?.(countUnreadNotifications(initialNotifications));
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    supplierApi.getNotifications()
      .then((res) => {
        if (cancelled) return;
        setNotifications(res.notifications);
        onUnreadCountChange?.(res.unreadCount);
      })
      .catch(() => {
        if (cancelled) return;
        // Endpoint may not exist yet (backend builder in parallel) or
        // the network may be down: show a retryable error, never crash
        // the panel, and leave the bell count as-is.
        setLoadError('دریافت اعلان‌ها انجام نشد.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // Fetch on every open so a rejection that landed while the panel
    // was open shows up (no polling in v1, DESIGN.md §5.4).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, attempt]);

  if (!isOpen) return null;

  const unreadCount = countUnreadNotifications(notifications);
  const tabCounts = countSupplierNotificationsByTab(notifications);
  const visibleNotifications = filterSupplierNotificationsByTab(notifications, tab);

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    setMarkError('');
    try {
      const res = await supplierApi.markNotificationsRead();
      // The read UPDATE is idempotent (updated may be 0 on a second
      // call from another tab/device) — treat any 2xx as success.
      void res;
      setNotifications((prev) => prev.map((n) => ({ ...n, status: 'read' })));
      onUnreadCountChange?.(0);
    } catch {
      setMarkError('وضعیت خواندن اعلان‌ها ثبت نشد.');
    }
  };

  // Standalone per-item mark-read: works on every unread row,
  // including non-rejections and rejections without a proposal id
  // (rows the resubmit CTA never touches).
  const handleMarkOneRead = (item: SupplierNotification) => {
    if (!markOneSupplierNotificationRead(item, (ids) => supplierApi.markNotificationsRead(ids))) return;
    const next = notifications.map((n) => (n.id === item.id ? { ...n, status: 'read' } : n));
    setNotifications(next);
    onUnreadCountChange?.(countUnreadNotifications(next));
  };

  const handleSelect = (item: SupplierNotification) => {
    // Mark this one read (best-effort, never blocks the navigation),
    // then land the supplier in the existing resubmit flow.
    selectProposalFromNotification(
      item,
      onSelectProposal,
      (ids) => supplierApi.markNotificationsRead(ids),
      (unreadCount) => {
        const next = notifications.map((n) => (n.id === item.id ? { ...n, status: 'read' } : n));
        setNotifications(next);
        onUnreadCountChange?.(unreadCount ?? countUnreadNotifications(next));
      },
    );
  };

  return <MerchantInbox<SupplierNotification>
    id="supplier-notifications-title" title="اعلان‌های تأمین‌کننده"
    close={onClose} loading={loading} error={loadError} retry={() => setAttempt(value => value + 1)}
    emptyTitle="اعلان جدیدی نیست." emptyHint="خبرهای مربوط به پیشنهاد کالا، سفارش و ارسال اینجا نمایش داده می‌شوند."
    counts={tabCounts} categoryNames={NOTIFICATION_TAB_LABELS} category={tab} select={setTab}
    visible={visibleNotifications} markOne={handleMarkOneRead} markAll={handleMarkAllRead}
    markError={markError} formatDate={formatNotifDate}
    icon={item => {
      const Icon = item.kind === 'proposal_approved' ? CheckCircle2 : item.kind === 'proposal_rejected' ? XCircle : Bell;
      return <Icon size={20} aria-hidden />;
    }}
    actionFor={item => {
      if (rejectionProposalId(item)) return { label: 'مشاهدهٔ نتیجهٔ بازبینی', open: () => handleSelect(item) };
      const productId = item.kind === 'proposal_approved' && item.payload?.product_id;
      if (productId && productId !== 'origin/bulk' && onSelectProduct) return {
        label: 'مشاهدهٔ کالای تأییدشده',
        open: () => { handleMarkOneRead(item); onSelectProduct(productId); },
      };
      return undefined;
    }}
  />;
};
