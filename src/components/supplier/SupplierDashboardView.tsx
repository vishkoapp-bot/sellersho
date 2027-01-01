import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { SupplierAuthGuard } from './SupplierAuthGuard';
import { ApiError } from '../../services/apiClient';
import { contractApi, isUsableContract, type ContractRevision } from '../../services/contractApi';

import { SupplierHelp, AccountShortcuts } from './SupplierGuide';
import { SupplierOverviewTab } from './SupplierOverviewTab';
import { SupplierProductsTab } from './SupplierProductsTab';
import { SupplierInventoryTab } from './SupplierInventoryTab';
import { SupplierInboundFlowTab, type ShipmentStage } from './SupplierInboundFlowTab';
import { SupplierDiscrepanciesTab } from './SupplierDiscrepanciesTab';
import { SupplierAdsCampaignTab } from './SupplierAdsCampaignTab';
import { SupplierSettlementTab } from './SupplierSettlementTab';
import { SupplierOrdersTab } from './SupplierOrdersTab';
import { SellerSupportTab } from '../seller/SellerSupportTab';
import { SupplierTeamTab } from './SupplierTeamTab';
import { SupplierAnalyticsTab, SupplierCustomerReturnsTab, SupplierMyWarehousesTab, SupplierShippingMethodsTab, SupplierDemandInsightTab, SupplierContractTab } from './SupplierNewTabs';
import { SupplierProfileTab } from './SupplierProfileTab';
import { supplierApi } from '../../services/supplierApi';
import { SupplierNotificationDrawer } from './SupplierNotificationDrawer';
import { SupplierDialog } from './SupplierDialog';
import { WorkspaceAlternatives } from '../common/WorkspaceAlternatives';
import { PanelWorkspace } from '../common/PanelWorkspace';
import { pushPanelLocation } from '../../utils/panelHistory';
import { getSupplierNavigation, supplierDesktopGroups, SupplierDock, supplierMobileGroups, supplierRelatedSections } from './SupplierNavigation';
import { PanelAction, RelatedSections, fa } from '../common/MerchantUI';

interface Props {
  onBackToCustomerSite: () => void;
}

type SectionDestination = 'ready' | 'overdue' | 'open' | 'awaiting-response' | 'propose' | 'proposals'
  | 'pending-review' | 'needs-correction' | 'approved' | 'offer-ready' | 'carton-source' | 'edit' | ShipmentStage;

function readSupplierLocation() {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const view = params.get('view');
  const requested = params.get('section');
  const section = requested === 'inbound' && view === 'products' ? 'products' : requested || 'overview';
  const destination = (section === 'orders' && (view === 'ready' || view === 'overdue'))
    || (section === 'products' && (view === 'edit' || view === 'propose' || view === 'proposals' || view === 'pending-review'
      || view === 'needs-correction' || view === 'approved' || view === 'offer-ready'))
    || (section === 'inbound' && (view === 'prepare' || view === 'track' || view === 'open'))
    || (section === 'my-warehouses' && view === 'carton-source')
    || (section === 'discrepancies' && view === 'awaiting-response') ? view : undefined;
  const productId = section === 'products' && (!destination || destination === 'edit') ? params.get('product')?.trim() || undefined : undefined;
  return { section, destination, productId };
}

function supplierSectionHref(section: string, destination?: SectionDestination, productId?: string) {
  const inBrowser = typeof window !== 'undefined';
  const params = new URLSearchParams(inBrowser ? window.location.search : '');
  for (const key of ['shipment', 'warehouseOrder', 'orderPage', 'orderRef', 'orderWork']) params.delete(key);
  if (section === 'overview') params.delete('section');
  else params.set('section', section);
  if (destination) params.set('view', destination);
  else params.delete('view');
  if (section === 'products' && productId) params.set('product', productId);
  else params.delete('product');
  const search = params.toString();
  return `${inBrowser ? window.location.pathname : '/supplier'}${search ? `?${search}` : ''}`;
}

export const SupplierDashboardView: React.FC<Props> = ({ onBackToCustomerSite }) => {
  const { supplierSession } = useStore();
  // Keep the private workspace (including its requests and selected proposal)
  // outside the sign-in flow and reset it when the supplier changes.
  return <SupplierAuthGuard onBackToCustomerSite={onBackToCustomerSite}>
    <SupplierWorkspace key={supplierSession?.supplierId} onBackToCustomerSite={onBackToCustomerSite} />
  </SupplierAuthGuard>;
};

const SupplierWorkspace: React.FC<Props> = ({ onBackToCustomerSite }) => {
  const { supplierSession, setSupplierSession, logoutSupplier, platformSettings, updateContracts } = useStore();
  const { info, success, error } = useToast();
  const [location, setLocation] = useState(readSupplierLocation);
  const mainRef = useRef<HTMLElement>(null);
  const navigateTab = useCallback((tab: string, destination?: SectionDestination, focusContent = true, productId?: string) => {
    const href = supplierSectionHref(tab, destination, productId);
    if (href !== window.location.pathname + window.location.search) {
      pushPanelLocation('supplier', href, window.history.state);
    }
    setLocation(readSupplierLocation());
    if (focusContent) {
      window.requestAnimationFrame(() => {
        mainRef.current?.focus({ preventScroll: true });
        mainRef.current?.parentElement?.scrollTo({ top: 0, behavior: 'instant' });
        window.scrollTo({ top: 0, behavior: 'instant' });
      });
    }
  }, []);
  useEffect(() => {
    const syncLocation = () => {
      const currentLocation = readSupplierLocation();
      setLocation(currentLocation);
      if (!currentLocation.productId) window.requestAnimationFrame(() => {
        mainRef.current?.parentElement?.scrollTo({ top: 0, behavior: 'instant' });
        mainRef.current?.focus({ preventScroll: true });
      });
    };
    window.addEventListener('popstate', syncLocation);
    return () => window.removeEventListener('popstate', syncLocation);
  }, []);
  // Reject-notification bell (DESIGN.md §4.3): unread count lives here,
  // NOT in StoreContext.setUnreadNotificationCount — that counter feeds
  // the customer/storefront header bell and would leak supplier counts
  // into the storefront. focusProposalId is the deep-link target the
  // drawer hands to SupplierProductsTab (one tap -> proposed_offers,
  // highlight + SupplierFeedbackModal).
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [workflowProductId, setWorkflowProductId] = useState('');
  const [focusProposalId, setFocusProposalId] = useState<string | null>(null);
  const [reviewedContract, setReviewedContract] = useState<ContractRevision | null>(null);
  const [contractSaving, setContractSaving] = useState(false);
  const [readingContract, setReadingContract] = useState(false);
  const [contractNeedsRefresh, setContractNeedsRefresh] = useState(false);
  useEffect(() => { setReviewedContract(null); }, [supplierSession?.token]);
  const latestContractVersion = platformSettings.contracts?.supplierContractVersion || 0;
  const contractText = platformSettings.contracts?.supplierContractText ?? '';
  const validRevision = isUsableContract({ version: latestContractVersion, text: contractText });
  const contractAvailable = !contractNeedsRefresh && validRevision;
  const contractChecked = contractAvailable && reviewedContract?.version === latestContractVersion && reviewedContract.text === contractText;
  const signedContractVersion = supplierSession?.signedContractVersion ?? 0;
  const canAcceptContract = supplierSession?.permissions?.includes('supplier.manage') ?? false;
  // Live parity (SupplierDashboardView-MERGED.js header, both occurrences): the header shows
  // نامشخص only when warehouseCityConfirmed is explicitly false, otherwise the city.
  // Cast: the flag rides on the session object at runtime (see AuthContext) but is not yet
  // declared on the SupplierSession type; drop the cast once the type field lands.
  const showContractModal = !!supplierSession && canAcceptContract && validRevision && signedContractVersion < latestContractVersion;
  async function refreshContract() {
    setReadingContract(true);
    try {
      const { supplierContractText, supplierContractVersion } = await contractApi.publicContracts();
      updateContracts({ supplierContractText, supplierContractVersion });
      setContractNeedsRefresh(false);
      info(supplierContractText
        ? 'متن تازهٔ قرارداد بارگذاری شد. آن را بخوان و دوباره تأیید کن.'
        : 'قرارداد تأییدشده در دسترس نیست. پذیرشی ثبت نشد.');
    } catch {
      error('دریافت متن تازهٔ قرارداد انجام نشد. دوباره تلاش کن.');
    } finally {
      setReadingContract(false);
    }
  }
  const acceptContract = async () => {
    if (!contractChecked || !supplierSession || contractSaving) return;
    setContractSaving(true);
    try {
      const { signedContractVersion: acceptedVersion } = await supplierApi.acceptContract(latestContractVersion);
      setSupplierSession(current => current?.token === supplierSession.token ? { ...current, signedContractVersion: acceptedVersion } : current);
      success(`نسخهٔ ${fa(acceptedVersion)} قرارداد تأیید و ثبت شد.`);
    } catch (cause: unknown) {
      if (cause instanceof ApiError && cause.body?.code === 'contract_unavailable') {
        setReviewedContract(null);
        updateContracts({ supplierContractText: '' });
        info('قرارداد تأییدشده در دسترس نیست. پذیرشی ثبت نشد.');
      } else if (cause instanceof ApiError && cause.status === 409 && cause.body?.code === 'contract_version_changed') {
        setReviewedContract(null);
        setContractNeedsRefresh(true);
        await refreshContract();
      } else {
        error(cause instanceof Error ? cause.message : 'ثبت تأیید قرارداد انجام نشد.');
      }
    } finally {
      setContractSaving(false);
    }
  };

  const permissions = supplierSession?.permissions || [];
  const manager = permissions.includes('supplier.manage');
  const navigation = getSupplierNavigation(permissions);
  const allowedTabs = navigation.flatMap(group => group.items);
  const panelHome = ['overview', 'orders', 'products', 'inventory', 'settlement', 'ads', 'support']
    .find(section => allowedTabs.some(tab => tab.id === section));
  const currentTab = allowedTabs.find(item => item.id === location.section)
    ?? allowedTabs.find(item => item.id === panelHome);
  const visibleTab = currentTab?.id;
  const activeTabLabel = currentTab?.label ?? 'پنل تأمین‌کننده';
  const tabDestination = visibleTab === location.section ? location.destination : undefined;
  const proposalFilter = tabDestination === 'pending-review' ? 'pending' : tabDestination === 'needs-correction' ? 'rejected'
    : tabDestination === 'approved' ? 'approved' : undefined;
  const sectionUnavailable = location.section !== 'overview' && location.section !== visibleTab && !!visibleTab;
  const canManageProducts = manager || permissions.includes('products.manage');
  const canManageShipments = manager || permissions.includes('inventory.manage');
  const warehouseFromCarton = canManageShipments && visibleTab === 'my-warehouses' && tabDestination === 'carton-source';
  const [retainCarton, setRetainCarton] = useState(false);
  useEffect(() => {
    if (visibleTab !== 'inbound' && !warehouseFromCarton) setRetainCarton(false);
  }, [visibleTab, warehouseFromCarton]);
  const shipmentStage = tabDestination === 'track' ? 'track' : 'prepare';
  const consumeWorkflowProduct = useCallback(() => setWorkflowProductId(''), []);
  const handleShipmentStage = useCallback((stage: ShipmentStage) => navigateTab('inbound', stage, false), [navigateTab]);
  const logout = () => {
    logoutSupplier();
    info('از حساب تأمین‌کننده خارج شدی.');
  };

  // Read once on entry, including a direct link to Products, then refresh
  // on subsequent visits to Products. Only the latest response may apply.
  const latestUnreadRequest = useRef(0);
  useEffect(() => {
    if (latestUnreadRequest.current && visibleTab !== 'products') return;
    const request = ++latestUnreadRequest.current;
    supplierApi.getNotifications().then(res => {
      if (request === latestUnreadRequest.current) setUnreadNotifCount(res.unreadCount);
    }).catch(() => {});
  }, [visibleTab]);
  const handleSelectNotifProposal = useCallback((proposalId: string) => {
    setIsNotifOpen(false);
    navigateTab('products', 'proposals', false);
    setFocusProposalId(proposalId);
  }, [navigateTab]);
  const openApprovedProduct = useCallback((productId: string) => {
    setIsNotifOpen(false);
    setFocusProposalId(null);
    navigateTab('products', undefined, false, productId);
  }, [navigateTab]);

  return (
    <>
      <PanelWorkspace id="supplier" merchant
        mobileGroups={supplierMobileGroups(navigation)}
        menuHeading="بخش‌های تأمین‌کننده"
        bottomNav={openMenu => <SupplierDock openMenu={openMenu} groups={navigation} current={visibleTab}
          href={supplierSectionHref} navigate={navigateTab} />}
        sectionActions={visibleTab && <RelatedSections current={visibleTab}
          sections={supplierRelatedSections(navigation, visibleTab)} href={supplierSectionHref} navigate={navigateTab} />}
        label="تأمین‌کننده" name={supplierSession?.companyName || 'پنل تأمین‌کننده'}
        title={activeTabLabel} current={visibleTab} home={panelHome} groups={supplierDesktopGroups(navigation)} href={supplierSectionHref} onNavigate={navigateTab}
        onBackToSite={onBackToCustomerSite} onLogout={logout} unreadCount={unreadNotifCount} formatCount={fa}
        onOpenNotifications={() => { latestUnreadRequest.current++; setIsNotifOpen(true); }} mainRef={mainRef}
        modal={showContractModal ? (
          <SupplierDialog titleId="supplier-contract-title" descriptionId="supplier-contract-description">
          <h2 id="supplier-contract-title" className="text-lg font-bold text-slate-900">قرارداد همکاری به‌روز شده است</h2>
          <p id="supplier-contract-description" className="mt-2 text-sm leading-7 text-slate-700">
            برای ادامهٔ کار، نسخهٔ {fa(latestContractVersion)} قرارداد را بخوان و تأیید کن.
          </p>
          {contractAvailable ? (
            <div role="region" aria-label="متن قرارداد" tabIndex={0} className="my-4 max-h-56 overflow-y-auto overscroll-contain whitespace-pre-line rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm leading-7 text-slate-800 focus-visible:outline-2 focus-visible:outline-brand">
              {contractText}
            </div>
          ) : (
            <button type="button" className="my-4 min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-bold text-brand-deep disabled:opacity-50" disabled={readingContract || contractSaving} onClick={() => void refreshContract()}>
              {readingContract ? 'در حال دریافت متن قرارداد…' : 'دریافت متن قرارداد'}
            </button>
          )}
          <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold text-slate-800 focus-within:outline-2 focus-within:outline-brand">
            <input type="checkbox" aria-describedby="supplier-contract-description" checked={contractChecked} disabled={contractSaving || !contractAvailable} onChange={event => setReviewedContract(event.target.checked ? { version: latestContractVersion, text: contractText } : null)} className="size-4 shrink-0 accent-brand-deep" />
            متن تازهٔ قرارداد را خواندم و قبول دارم.
          </label>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <PanelAction pending={contractSaving} disabled={!contractChecked} aria-describedby="supplier-contract-description"
              onClick={() => void acceptContract()}>قبول دارم، ادامه بده</PanelAction>
            <button type="button" disabled={contractSaving} onClick={logout} className="min-h-11 rounded-xl px-3 text-sm font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50">خروج از حساب</button>
          </div>
          {!contractSaving && <WorkspaceAlternatives current="supplier" />}
        </SupplierDialog>
        ) : null}>
          <div className="supply-content min-w-0" data-supplier-page={visibleTab}>
            {visibleTab === 'overview' && manager && supplierSession?.needsOwnerContact && (
              <div role="status" className="supply-between mb-4 rounded-lg bg-brand-soft p-3">
                <strong>مشخصات مالک یا شهر انبار کامل نیست.</strong>
                <button type="button" className="min-h-11 font-bold underline" onClick={() => navigateTab('profile')}>
                  تکمیل پروفایل
                </button>
              </div>
            )}
            {!currentTab && (
              <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-950">
                دسترسی‌های حساب دریافت نشد. برای تازه‌کردن دسترسی، دوباره وارد حساب شو.
                <button type="button" onClick={logout} className="ms-2 min-h-11 rounded-lg px-3 text-sm font-bold underline focus-visible:outline-2 focus-visible:outline-brand">خروج از حساب</button>
              </div>
            )}
            {sectionUnavailable && (
              <p role="status" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">این بخش در دسترس حساب تو نیست. بخش‌های مجاز در منوی پنل نمایش داده می‌شوند.</p>
            )}
            {visibleTab === 'overview' && <SupplierOverviewTab onNavigateTab={navigateTab} sectionHref={supplierSectionHref} />}
            {visibleTab === 'orders' && <SupplierOrdersTab key={tabDestination ?? 'all'} initialFilter={tabDestination === 'ready' || tabDestination === 'overdue' ? tabDestination : 'all'} />}
            {visibleTab === 'products' && <SupplierProductsTab
              returnToInventory={tabDestination === 'edit' && canManageShipments ? () => navigateTab('inventory') : undefined}
              key={location.productId ? `product:${location.productId}:${tabDestination ?? ''}` : tabDestination ?? 'catalog'}
              openProposal={tabDestination === 'propose'}
              showProposals={tabDestination === 'proposals' || !!proposalFilter}
              initialProposalFilter={proposalFilter}
              initialOfferFilter={tabDestination === 'offer-ready'}
              onProposalSubmitted={tabDestination === 'proposals' ? undefined : () => navigateTab('products', 'proposals')}
              onOpenWarehouses={canManageShipments ? () => navigateTab('my-warehouses') : undefined}
              onPrepareShipment={canManageShipments ? (id) => { setWorkflowProductId(id); navigateTab('inbound', 'prepare'); } : undefined}
              focusProposalId={focusProposalId}
              onFocusConsumed={() => setFocusProposalId(null)}
              focusProductId={location.productId}
              onOpenProduct={openApprovedProduct}
            />}
            {visibleTab === 'inventory' && <SupplierInventoryTab onProduct={canManageProducts ? id => navigateTab('products', 'edit', false, id) : undefined} onPropose={canManageProducts ? () => navigateTab('products', 'propose') : undefined} />}
            {(visibleTab === 'inbound' || (warehouseFromCarton && retainCarton)) && <div hidden={visibleTab !== 'inbound'}><SupplierInboundFlowTab
              key={supplierSession?.supplierId}
              initialProductId={workflowProductId}
              active={visibleTab === 'inbound'}
              activeStage={warehouseFromCarton ? 'prepare' : tabDestination === 'open' ? 'track' : shipmentStage}
              openOnly={tabDestination === 'open'}
              onStageChange={handleShipmentStage}
              onProductConsumed={consumeWorkflowProduct}
              onOpenWarehouses={() => {
                setRetainCarton(true);
                navigateTab('my-warehouses', 'carton-source');
              }}
              onProducts={canManageProducts ? () => navigateTab('products') : undefined}
              canManageShipments={canManageShipments}
            /></div>}
            {visibleTab === 'discrepancies' && <SupplierDiscrepanciesTab key={tabDestination ?? 'all'} initialAwaitingOnly={tabDestination === 'awaiting-response'} />}
            {visibleTab === 'ads' && <SupplierAdsCampaignTab onSupport={() => navigateTab('support')} />}
            {visibleTab === 'settlement' && <SupplierSettlementTab key={supplierSession?.supplierId} />}
            {visibleTab === 'team' && <SupplierTeamTab />}
            {visibleTab === 'analytics' && <SupplierAnalyticsTab />}
            {visibleTab === 'demand-insight' && <SupplierDemandInsightTab onPropose={() => navigateTab('products', 'propose')} />}
            {visibleTab === 'customer-returns' && <SupplierCustomerReturnsTab />}
            {visibleTab === 'my-warehouses' && <>
              {warehouseFromCarton && <a href={supplierSectionHref('inbound', 'prepare')} onClick={event => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                navigateTab('inbound', 'prepare');
              }} className="mb-3 inline-flex min-h-11 items-center rounded-xl border border-brand-border bg-white px-4 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">بازگشت به آماده‌سازی محموله</a>}
              <SupplierMyWarehousesTab onShipping={allowedTabs.some(t => t.id === 'shipping-methods') ? () => navigateTab('shipping-methods') : undefined} />
            </>}
            {visibleTab === 'shipping-methods' && <SupplierShippingMethodsTab onWarehouses={allowedTabs.some(t => t.id === 'my-warehouses') ? () => navigateTab('my-warehouses') : undefined} />}
            {visibleTab === 'profile' && <AccountShortcuts navigate={navigateTab} />}
            {visibleTab === 'profile' && <div id="supplier-profile-settings" tabIndex={-1}><SupplierProfileTab onOpenWarehouses={() => navigateTab('my-warehouses')}
              onOwnerSaved={managerName => setSupplierSession(current => current && current.supplierId === supplierSession?.supplierId
                ? { ...current, managerName, needsOwnerContact: false } : current)} /></div>}
            {visibleTab === 'contract' && <SupplierContractTab />}
            {visibleTab === 'support' && <SupplierHelp><SellerSupportTab role="supplier" /></SupplierHelp>}
          </div>
      </PanelWorkspace>
      <SupplierNotificationDrawer
        isOpen={isNotifOpen}
        onClose={() => setIsNotifOpen(false)}
        onSelectProposal={handleSelectNotifProposal}
        onSelectProduct={canManageProducts ? openApprovedProduct : undefined}
        onUnreadCountChange={setUnreadNotifCount}
      />
    </>
  );
};
