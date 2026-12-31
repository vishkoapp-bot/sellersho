import { InAdminWorkspace } from './OfficeList';
import { AdminHeading, AdminHelp, officeMenu } from './AdminPresentation';
import { AdminDock, AdminSectionLinks, SupervisorSection } from './AdminWorkspace';
import { approvalTarget, LiveApprovalNotice, useLiveApprovals } from '../common/LiveApprovalNotice';
import type { OutboxNotification } from '../../services/notificationsApi';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { AdminLoginPage } from './AdminLoginPage';
import { RoleNotificationDrawer } from '../common/RoleNotificationDrawer';
import { adminNotificationsApi } from '../../services/notificationsApi';
import { apiRequest } from '../../services/apiClient';
import { AdminOverviewTab } from './AdminOverviewTab';
import { AdminOrdersTab } from './AdminOrdersTab';
import { AdminStoresTab } from './AdminStoresTab';
import { RequestCenter } from './RequestCenter';
import { isMockMode } from '../../services/apiClient';
import { AdminApprovalInbox } from './AdminApprovalInbox';
import { AdminSuppliersTab } from './AdminSuppliersTab';
import { AdminCatalogTab } from './AdminCatalogTab';
import { SupplierPrices } from './SupplierPrices';
import { AdminCommissionTab } from './AdminCommissionTab';
import { PlatformTapinSettings } from './PlatformTapinSettings';
import { AdminWarehousesTab } from './AdminWarehousesTab';
import { AdminPartnerCampaignTab } from './AdminPartnerCampaignTab';
import { AdminCampaignsPlansTab } from './AdminCampaignsPlansTab';
import { AdminAdNetworkTab } from './AdminAdNetworkTab';
import { AdminJobsQueueTab } from './AdminJobsQueueTab';
import { AdminReferralNetworkTab } from './AdminReferralNetworkTab';

// Merged Official Finance & Support Sub-Modules (formerly standalone Phase 7)
import { FinanceOverviewTab } from '../finance/FinanceOverviewTab';
import { FinanceReconciliationTab } from '../finance/FinanceReconciliationTab';
import { FinancePayoutsTab } from '../finance/FinancePayoutsTab';
import { FinancePendingPaymentsTab } from '../finance/FinancePendingPaymentsTab';
import { FinanceAdjustmentsTab } from '../finance/FinanceAdjustmentsTab';
import { SupportTicketsTab } from '../finance/SupportTicketsTab';
import { SupportDisputesTab } from '../finance/SupportDisputesTab';
import { HistoricalReconciliationReviewTab } from './HistoricalReconciliationReviewTab';
import { AdminSmsTab } from './AdminSmsTab';
import { AdminSettlementSettingsTab } from './AdminSettlementSettingsTab';
import { AdminStorageFeeSettingsTab } from './AdminStorageFeeSettingsTab';
import { AdminShippingSettingsTab } from './AdminShippingSettingsTab';
import {
  AdminHomepageTab,
  AdminBannersTab,
  AdminSiteContentTab,
  AdminCallbackRetriesTab,
  AdminReviewsTab,
  AdminStaffTab,
  AdminSupportReturnsTab,
} from './AdminNewTabs';
import { AdminAuditLogTab } from './AdminAuditLogTab';
import { AdminOperationsTab } from './AdminOperationsTab';
import { AdminSpncxTab } from './AdminSpncxTab';

import { PanelWorkspace } from '../common/PanelWorkspace';
import { RouteLoading } from '../common/RouteLoading';
import { pushPanelLocation } from '../../utils/panelHistory';
import { ErrorBoundary } from '../ErrorBoundary';
import {
  adminDefaultSection, adminNavigationFor, adminSectionAllowed, adminSectionHref, findAdminSection, requestedAdminSection,
  approvalHref, requestedApprovalFilter, type AdminSection, type ApprovalFilter,
} from './AdminNavigation';

const AdminUsersTab = lazy(() => import('./AdminUsersTab').then(module => ({ default: module.AdminUsersTab })));

interface AdminOverviewAlert {
  id: string;
  title: string;
  count: number;
  tab: string;
}

export function AdminDashboardView({ onBackToCustomerSite }: { onBackToCustomerSite: () => void }) {
  const { adminSession, logoutAdmin, toPersianDigits } = useStore();
  const { currentUser } = useAuth();
  const { warning } = useToast();
  const [requested, setRequested] = useState(requestedAdminSection);
  const [target, setTarget] = useState(() => new URLSearchParams(window.location.search).get('request'));
  const [reviewTick, setReviewTick] = useState(0);
  const [approvalFilter, setApprovalFilter] = useState(requestedApprovalFilter);
  const mainRef = useRef<HTMLElement>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [alerts, setAlerts] = useState<AdminOverviewAlert[]>([]);
  const role = adminSession?.role;
  const roles = adminSession?.roles ?? (role ? [role] : []);
  const staffScoped = currentUser?.capabilities?.includes('warehouse_staff') === true;
  const requestedItem = findAdminSection(requested);
  const permittedItem = requestedItem && adminSectionAllowed(requestedItem, roles, staffScoped) ? requestedItem : undefined;
  const activeTab = permittedItem?.id ?? (role ? adminDefaultSection[role] : undefined);
  const previousTab = useRef(activeTab);
  const [recent, setRecent] = useState<AdminSection[]>([]);

  useEffect(() => {
    const restore = () => {
      setRequested(requestedAdminSection());
      setApprovalFilter(requestedApprovalFilter());
      setTarget(new URLSearchParams(window.location.search).get('request'));
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  useEffect(() => {
    if (activeTab && previousTab.current && activeTab !== previousTab.current) {
      const last = previousTab.current;
      setRecent(items => [last, ...items.filter(id => id !== last && id !== activeTab)].slice(0, 3));
      window.scrollTo({ top: 0, behavior: 'instant' });
      mainRef.current?.focus({ preventScroll: true });
    }
    previousTab.current = activeTab;
  }, [activeTab]);

  const live = useLiveApprovals(adminNotificationsApi, adminSession?.token, true, setUnreadCount);
  const canReview = roles.includes('admin') || roles.includes('super_admin');

  useEffect(() => {
    if (!notificationsOpen || !adminSession?.token || (role !== 'admin' && role !== 'super_admin')) return;
    const request = new AbortController();
    setAlerts([]);
    apiRequest<{ data: AdminOverviewAlert[] }>('/admin/overview/alerts', { auth: true, signal: request.signal })
      .then(result => { if (!request.signal.aborted) setAlerts(result.data ?? []); })
      .catch(() => undefined);
    return () => request.abort();
  }, [notificationsOpen, adminSession?.token, role]);

  if (!adminSession?.token || !role || !activeTab) {
    return <AdminLoginPage onBackToCustomerSite={onBackToCustomerSite} />;
  }

  const groups = adminNavigationFor(roles, staffScoped);
  const supervisor = role === 'super_admin';
  const menu = officeMenu(groups);
  const roleLabel = { super_admin: 'مدیر کل', admin: 'مدیر', finance_specialist: 'مالی', support_specialist: 'پشتیبانی', logistics_specialist: 'لجستیک' }[role];
  const group = groups.find(group => group.items.some(item => item.id === activeTab));
  const title = group?.items.find(item => item.id === activeTab)?.label ?? 'پیشخوان مدیریت';
  function navigate(value: string, filter: ApprovalFilter = 'all', requestId: string | null = null) {
    const item = findAdminSection(value);
    if (!item || !adminSectionAllowed(item, roles, staffScoped)) {
      warning('این بخش برای حساب شما در دسترس نیست.');
      return;
    }
    const href = item.id === 'approvals' ? approvalHref(filter) + (requestId ? '&request=' + encodeURIComponent(requestId) : '') : adminSectionHref(item.id) + (item.id === 'supplier-prices' && requestId ? '&price=' + encodeURIComponent(requestId) : '');
    if (href !== window.location.pathname + window.location.search + window.location.hash) {
      pushPanelLocation('admin', href, { activeView: 'admin_panel' });
    }
    setTarget(requestId);
    setApprovalFilter(filter);
    setRequested(item.id === 'overview' ? null : item.id);
  }

  function openApproval(item: OutboxNotification) {
    const id = approvalTarget(item);
    if (!canReview || !id) return;
    if (id.startsWith('center:') && (!roles.includes('super_admin') || staffScoped)) {
      navigate(id.startsWith('center:ticket:') ? 'support-tickets' : 'finance-overview');
      setNotificationsOpen(false);
      live.dismiss();
      return;
    }
    live.dismiss();
    setNotificationsOpen(false);
    if (id.startsWith('center:price:')) navigate('supplier-prices', 'all', id.slice('center:price:'.length));
    else navigate('approvals', 'all', id);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  const tabs = {
    'overview': () => <AdminOverviewTab onNavigateTab={navigate} supervisor={supervisor} />,
    'stores': () => <AdminStoresTab includeCentral={roles.includes('super_admin')} />,
    'approvals': () => {
      const center = target?.match(/^center:(challenge|early|withdrawal|ticket|settlement|trust|shipping):(.+)$/);
      const inbox = (
        <AdminApprovalInbox
          key={target ?? 'list'}
          requestId={target}
          refreshKey={live.refreshKey}
          filter={approvalFilter}
          onDecision={() => setReviewTick(t => t + 1)}
          onFilterChange={filter => {
            setTarget(null);
            window.history.replaceState(window.history.state, '', approvalHref(filter));
            setApprovalFilter(filter);
          }}
        />
      );
      return roles.includes('super_admin') && !staffScoped && (!target || center) && approvalFilter === 'all' && !isMockMode()
        ? <RequestCenter
            key={target ?? 'all'}
            initial={center ? { kind: center[1], id: center[2] } : undefined}
            closeTarget={() => navigate('approvals')}
            refreshKey={live.refreshKey + ':' + reviewTick}
            openApproval={id => navigate('approvals', 'all', id)}
          >{inbox}</RequestCenter>
        : inbox;
    },
    'suppliers': () => <AdminSuppliersTab />,
    'catalog': () => <AdminCatalogTab canEdit={roles.includes('super_admin')} />,
    'orders': () => <AdminOrdersTab />,
    'supplier-prices': () => <SupplierPrices key={target} focus={target ?? undefined} refreshKey={live.refreshKey} />,
    'commission': () => <AdminCommissionTab />,
    'warehouses': () => <>{roles.includes('super_admin') && <PlatformTapinSettings />}<AdminWarehousesTab /></>,
    'historical-reconciliation': () => <HistoricalReconciliationReviewTab enableSpncx={adminSession.role === 'super_admin'} />,
    'partner-campaign': () => <AdminPartnerCampaignTab />,
    'campaigns': () => <AdminCampaignsPlansTab />,
    'ad-network': () => <AdminAdNetworkTab />,
    'referral-network': () => <AdminReferralNetworkTab />,
    'jobs-queue': () => <AdminJobsQueueTab />,
    'sms': () => <AdminSmsTab />,
    'users': () => <Suspense fallback={<RouteLoading label="در حال باز کردن فهرست کاربران…" compact />}><AdminUsersTab /></Suspense>,
    'finance-overview': () => <FinanceOverviewTab onNavigateTab={navigate} />,
    'finance-reconciliation': () => <FinanceReconciliationTab onNavigateTab={navigate} />,
    'finance-payouts': () => <FinancePayoutsTab />,
    'settlement-settings': () => <AdminSettlementSettingsTab />,
    'storage-fee-settings': () => <AdminStorageFeeSettingsTab />,
    'shipping-settings': () => <AdminShippingSettingsTab />,
    'finance-adjustments': () => <FinanceAdjustmentsTab />,
    'support-disputes': () => <SupportDisputesTab />,
    'support-tickets': () => <SupportTicketsTab />,
    'homepage': () => <AdminHomepageTab />,
    'banners': () => <AdminBannersTab />,
    'site-content': () => <AdminSiteContentTab />,
    'finance-pending-payments': () => <FinancePendingPaymentsTab />,
    'operations': () => <AdminOperationsTab />,
    'spncx-backfill': () => <AdminSpncxTab />,
    'finance-callback-retries': () => <AdminCallbackRetriesTab />,
    'reviews': () => <AdminReviewsTab />,
    'support-returns': () => <AdminSupportReturnsTab />,
    'staff': () => <AdminStaffTab />,
    'audit-logs': () => <AdminAuditLogTab />,

  };
  const linkedAlerts = alerts.filter(alert => {
    const item = findAdminSection(alert.tab);
    return item && adminSectionAllowed(item, roles, staffScoped);
  });

  return (
    <div className={role === 'super_admin' ? 'contents central-portal admin-office super-admin-theme' : 'contents central-portal admin-office'}>
      <PanelWorkspace id="admin" label="مدیریت" name={adminSession.fullName || 'پنل مدیریت'}
        office={{ roleLabel, recent, help: group && <AdminHelp key={activeTab} current={activeTab} group={group} navigate={navigate} /> }}
        menuHeading="همه بخش‌ها"
        bottomNav={open => <AdminDock groups={groups} current={activeTab} navigate={navigate} open={open} />}
        title={title} current={activeTab} home={adminDefaultSection[role]} groups={menu} href={adminSectionHref} onNavigate={navigate}
        onBackToSite={onBackToCustomerSite} onLogout={logoutAdmin}
        onOpenNotifications={() => { live.dismiss(); setNotificationsOpen(true); }} unreadCount={unreadCount}
        formatCount={toPersianDigits} mainRef={mainRef}>
        {requested && !permittedItem && (
          <div role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
            {requestedItem ? 'این بخش برای حساب شما در دسترس نیست. بخش مجاز حساب شما باز شد.' : 'این بخش پیدا نشد. بخش اصلی پنل باز شد.'}
          </div>
        )}
        <ErrorBoundary key={activeTab} title={title} onReset={() => navigate(adminDefaultSection[role])}>
          <div className="select-text" data-admin-section={activeTab}>
            <div className="office-intro">
              <AdminHeading current={activeTab} />
              {supervisor && group && group.items.length > 1 && activeTab !== 'overview' &&
                <AdminSectionLinks group={group} current={activeTab} navigate={navigate} />}
            </div>
            <SupervisorSection.Provider value={supervisor ? activeTab : undefined}>
              <InAdminWorkspace.Provider value><div className="admin-content">{tabs[activeTab]()}</div></InAdminWorkspace.Provider>
            </SupervisorSection.Provider>
          </div>
        </ErrorBoundary>
      </PanelWorkspace>
      {canReview && live.notice && !notificationsOpen && <LiveApprovalNotice item={live.notice} dismiss={live.dismiss} open={() => {
        const item = live.notice!;
        if (item.status !== 'read') void adminNotificationsApi.markNotificationsRead([item.id]).then(() => setUnreadCount(count => Math.max(0, count - 1))).catch(() => undefined);
        openApproval(item);
      }} />}
      <RoleNotificationDrawer refreshKey={live.refreshKey}
        actionFor={item => canReview && approvalTarget(item) ? () => openApproval(item) : undefined}
        isOpen={notificationsOpen} onClose={() => setNotificationsOpen(false)} title="اعلان‌های مدیریت"
        emptyTitle="اعلان جدیدی نیست." emptyHint="درخواست‌ها و رویدادهای مربوط به حساب شما اینجا نمایش داده می‌شوند."
        accent="brand" api={adminNotificationsApi} onUnreadCountChange={setUnreadCount} panelDialogId="admin-notifications-title"
        extraContent={linkedAlerts.length > 0 ? (
          <section aria-label="هشدارهای نیازمند رسیدگی" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <h4 className="text-sm font-bold text-amber-900">هشدارهای نیازمند رسیدگی</h4>
            {linkedAlerts.map(alert => (
              <button key={alert.id} type="button" onClick={() => { setNotificationsOpen(false); navigate(alert.tab, alert.id === 'pendingStoreChanges' ? 'stores' : 'all'); }}
                className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2 text-start text-sm font-bold text-slate-800 hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-brand">
                <span>{alert.title}</span>
                <span className="shrink-0 text-amber-900">{toPersianDigits(alert.count)}</span>
              </button>
            ))}
          </section>
        ) : undefined} />
    </div>
  );
}
