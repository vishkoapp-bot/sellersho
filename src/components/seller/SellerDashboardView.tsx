import { faText, PanelAction, RelatedSections } from '../common/MerchantUI';
import { useLiveApprovals } from '../common/LiveApprovalNotice';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ExternalLink, Plus, Store as StoreIcon, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { ApiError, isMockMode } from '../../services/apiClient';
import { sellerNotificationsApi } from '../../services/notificationsApi';
import { storeApi } from '../../services/storeApi';
import { isUsableContract } from '../../services/contractApi';
import { newUuid } from '../../services/uuid';
import type { Store } from '../../types';
import { isSellerDashboardTab, isStoreScopeSlug, sellerShareUrl, type SellerDashboardTab } from '../../utils/routing';
import { ErrorBoundary } from '../ErrorBoundary';
import { PanelWorkspace } from '../common/PanelWorkspace';
import { hasPreviousPanelLocation, pushPanelLocation } from '../../utils/panelHistory';
import { RoleNotificationDrawer } from '../common/RoleNotificationDrawer';
import { reviewApi } from '../../services/reviewApi';
import { ReviewModeration } from '../reviews/ReviewModeration';
import { SellerAdsWidgetTab } from './SellerAdsWidgetTab';
import { SellerAnalyticsTab } from './SellerAnalyticsTab';
import { SellerProfileProvider, useSellerProfile } from '../../context/SellerProfileContext';
import { SellerAuthGuard } from './SellerAuthGuard';
import { SellerCatalogTab } from './SellerCatalogTab';
import { SellerGoalsTab } from './SellerGoalsTab';
import { SellerAddProductFlow } from './SellerAddProductFlow';
import { SellerMobileNav } from './SellerMobileNav';
import { getSellerWorkCounts } from '../../services/panelWorkApi';
import { SellerDiscountCampaignsTab } from './SellerDiscountCampaignsTab';
import { SellerDiscountTab } from './SellerDiscountTab';
import { SellerLinksTab } from './SellerLinksTab';
import { readSellerWork, sellerMenu, sellerNavigation, sellerSectionHref, type SellerWorkFilter } from './SellerNavigation';
import { SellerOrdersTab } from './SellerOrdersTab';
import { useSellerOnboardingDraft } from '../../context/SellerOnboardingContext';
import { SellerStep3 } from '../SellerStep3';
import { SellerOverviewTab } from './SellerOverviewTab';
import { SellerPricingTab } from './SellerPricingTab';
import { SellerReferralTab } from './SellerReferralTab';
import { SellerReturnsTab } from './SellerReturnsTab';
import { SellerSearchInsightTab } from './SellerSearchInsightTab';
import { SellerCreateStoreDialog, SellerRenewContractDialog } from './SellerStoreDialogs';
import { SellerStoreSetupTab } from './SellerStoreSetupTab';
import { SellerSubscriptionTab, sellerStoreLimit, ProfileExpiry } from './SellerSubscriptionTab';
import { SellerSupportTab } from './SellerSupportTab';
import { SellerTemplateTab } from './SellerTemplateTab';
import { SellerWalletTab } from './SellerWalletTab';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';

interface SellerDashboardViewProps {
  onBackToCustomerSite: () => void;
}

const readSectionSearch = () => typeof window === 'undefined' ? '' : window.location.search;
const tabLabel = (tab: string) => sellerNavigation.flatMap(group => group.items).find(item => item.id === tab)?.label ?? 'خانه';
const sectionTitle = (tab: string, work?: SellerWorkFilter) => work === 'attention' ? 'کالاهای نیازمند رسیدگی'
  : work === 'follow-up' ? 'سفارش‌های نیازمند پیگیری' : tabLabel(tab);

function StorePicker({ current, stores, onSelect, onManage }: {
  current: Store;
  stores: Store[];
  onSelect: (store: Store) => void;
  onManage?: () => void;
}) {
  return (
    <div className="seller-switch">
      {onManage && <button type="button" onClick={onManage} aria-label="مدیریت فروشگاه‌ها" title="مدیریت فروشگاه‌ها">
        <StoreIcon aria-hidden size={18} />
      </button>}
      <select aria-label="فروشگاه فعال" value={current.id} onChange={event => {
        const selected = stores.find(store => store.id === event.target.value);
        if (selected) onSelect(selected);
      }} className="min-h-11 min-w-0 max-w-full flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-brand lg:max-w-52">
        {!stores.some(store => store.id === current.id) && <option value={current.id}>{current.name}</option>}
        {stores.map(store => <option value={store.id} key={store.id}>{store.name}</option>)}
      </select>
    </div>
  );
}

export function SellerDashboardView(props: SellerDashboardViewProps) {
  const { sellerSession } = useStore();
  return <SellerAuthGuard onBackToCustomerSite={props.onBackToCustomerSite}>
    <SellerProfileProvider key={sellerSession?.mobile}><SellerDashboardContent {...props} /></SellerProfileProvider>
  </SellerAuthGuard>;
}

function SellerDashboardContent({ onBackToCustomerSite }: SellerDashboardViewProps) {
  const account = useSellerProfile();
  const {
    currentStore, setCurrentStore, patchStore, stores, addStore, platformSettings, updateContracts, sellerSession, logoutSeller,
    toPersianDigits, sellerDashboardTab, setSellerDashboardTab, setActiveView,
  } = useStore();
  const onboarding = useSellerOnboardingDraft();
  const { info, success } = useToast();
  const [unreadCount, setUnreadCount] = useState(0);
  const [orderFollowUp, setOrderFollowUp] = useState<{ slug: string; count: number }>();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [showStoreForm, setShowStoreForm] = useState(false);
  const [sectionSearch, setSectionSearch] = useState(readSectionSearch);
  const mainRef = useRef<HTMLElement>(null);
  const [manageFirst, setManageFirst] = useState(false);
  const [managementOpen, setManagementOpen] = useState(false);
  const managingStores = manageFirst && managementOpen;
  const storeManagement = useRef<HTMLDetailsElement>(null);

  const live = useLiveApprovals(sellerNotificationsApi, isMockMode() ? undefined : sellerSession?.token, false, setUnreadCount);
  const openNotifications = () => { live.dismiss(); setNotificationsOpen(true); };

  useEffect(() => {
    if (isMockMode() || !currentStore.slug || sellerDashboardTab === 'overview' || sellerDashboardTab === 'goals') return;
    const controller = new AbortController();
    const slug = currentStore.slug;
    getSellerWorkCounts(slug, controller.signal)
      .then(result => { if (!controller.signal.aborted) setOrderFollowUp({ slug, count: result.orderFollowUp }); })
      .catch(() => { if (!controller.signal.aborted) setOrderFollowUp(undefined); });
    return () => controller.abort();
  }, [currentStore.slug, sellerDashboardTab]);

  useEffect(() => {
    const restoreSearch = () => {
      const search = readSectionSearch();
      if (search === sectionSearch) return;
      setSectionSearch(search);
      window.requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
    };
    window.addEventListener('popstate', restoreSearch);
    return () => window.removeEventListener('popstate', restoreSearch);
  }, [sectionSearch]);

  const activeTab = isSellerDashboardTab(sellerDashboardTab) ? sellerDashboardTab : 'overview';
  useEffect(() => {
    if (activeTab !== 'overview') setManageFirst(false);
  }, [activeTab]);
  const params = new URLSearchParams(sectionSearch);
  const reviewing = activeTab === 'reviews';
  const [pendingReviews, setPendingReviews] = useState<{ storeId: string; label: string }>();
  useEffect(() => {
    const storeId = currentStore.id;
    if (reviewing || isMockMode() || !storeId) return;
    const controller = new AbortController();
    reviewApi.queue({ role: 'seller', storeId }, 'pending', 0, 20, controller.signal).then(result => {
      if (!controller.signal.aborted && Array.isArray(result.reviews)) {
        setPendingReviews({ storeId, label: result.reviews.length ? result.reviews.length.toLocaleString('fa-IR') + (result.hasMore ? '+' : '') : '' });
      }
    }).catch(() => { if (!controller.signal.aborted) setPendingReviews(undefined); });
    return () => controller.abort();
  }, [currentStore.id, reviewing]);
  const reviewLabel = pendingReviews?.storeId === currentStore.id ? pendingReviews.label : '';
  const navigation = !reviewLabel ? sellerNavigation : sellerNavigation.map(group => ({
    ...group, items: group.items.map(item => item.id === 'reviews'
      ? { ...item, label: item.label + ' (' + reviewLabel + ' در انتظار)' } : item),
  }));
  const workFilter = readSellerWork(activeTab, params.get('work'));
  const addFlow = activeTab === 'catalog' && !workFilter && params.get('flow') === 'add';
  const nearby: Array<Array<[SellerDashboardTab, string]>> = [
    [['orders', 'سفارش‌ها'], ['returns', 'مرجوعی‌ها'], ['reviews', 'نظرها']],
    [['catalog', 'انتخاب کالا'], ['pricing', 'تنظیم سود']],
    [['analytics', 'تحلیل فروش'], ['search-insight', 'جست‌وجوی مشتریان']],
    [['discount-campaigns', 'کمپین'], ['discount-codes', 'کد تخفیف'], ['ads', 'تبلیغات']],
    [['store-setup', 'مشخصات'], ['template', 'ظاهر'], ['links', 'معرفی فروشگاه']],
  ];
  const related = nearby.find(items => items.some(([tab]) => tab === activeTab));
  const activeTitle = addFlow ? 'افزودن محصول' : sectionTitle(activeTab, workFilter);
  const requestedShopId = params.get('shop');
  const ownedStores = stores.filter(store => store.ownerType === 'dropshipper' &&
    (!isMockMode() || store.id === sellerSession?.storeId || store.ownerName === currentStore.ownerName))
    .map(store => store.id === currentStore.id ? currentStore : store);
  const linkedShop = ownedStores.find(store => store.id === requestedShopId);
  const unavailableShop = requestedShopId !== null && !linkedShop;
  const switchingShop = Boolean(linkedShop && linkedShop.id !== currentStore.id);
  const selectedShopId = ownedStores.length > 1 || requestedShopId !== null ? currentStore.id : undefined;

  useLayoutEffect(() => {
    if (switchingShop && linkedShop) setCurrentStore(linkedShop);
    if (ownedStores.length <= 1 || requestedShopId !== null) return;
    // Keep the entry scoped before another storefront adds a history entry.
    const url = new URL(window.location.href);
    url.searchParams.set('shop', currentStore.id);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    setSectionSearch(url.search);
  }, [switchingShop, linkedShop, ownedStores.length, requestedShopId, currentStore.id, setCurrentStore]);

  const sectionHref = (tab: SellerDashboardTab, work?: SellerWorkFilter) => sellerSectionHref(tab, work, selectedShopId);
  // Unsaved add-flow draft guard: EVERY way out asks first instead of
  // dropping work — bottom nav, sidebar, mobile menu, store switch,
  // the flow's own close, the panel header back button, the workspace
  // menu, «سایت اصلی», logout, and the browser back button (via a
  // sentinel history entry pushed while the draft is dirty; refresh /
  // tab close are covered by the flow's beforeunload handler).
  const flowDirtyRef = useRef(false);
  const [flowDirty, setFlowDirty] = useState(false);
  const guardBypassRef = useRef(false);
  const guardSentinelRef = useRef(false);
  const suppressGuardPopRef = useRef(false);
  const [pendingLeave, setPendingLeave] = useState<{ action: () => void; historyBack?: boolean } | null>(null);
  const guardLeave = (action: () => void, options?: { historyBack?: boolean }) => {
    if (addFlow && flowDirtyRef.current && !guardBypassRef.current) {
      setPendingLeave({ action, historyBack: options?.historyBack });
    } else action();
  };
  useEffect(() => {
    if (addFlow && flowDirty && !guardSentinelRef.current) {
      guardSentinelRef.current = true;
      window.history.pushState(
        { ...window.history.state, sellerFlowGuard: true }, '',
        window.location.pathname + window.location.search + window.location.hash);
    } else if (!flowDirty && guardSentinelRef.current) {
      guardSentinelRef.current = false;
      if (window.history.state?.sellerFlowGuard) {
        suppressGuardPopRef.current = true;
        window.history.back();
      }
    }
  }, [addFlow, flowDirty]);
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      if (suppressGuardPopRef.current) { suppressGuardPopRef.current = false; return; }
      if (!guardSentinelRef.current || !flowDirtyRef.current) return;
      if ((event.state as { sellerFlowGuard?: boolean } | null)?.sellerFlowGuard) return;
      // The browser back button popped the sentinel onto the flow
      // entry: re-arm it and ask before actually leaving.
      window.history.pushState(
        { ...window.history.state, sellerFlowGuard: true }, '',
        window.location.pathname + window.location.search + window.location.hash);
      setPendingLeave({ action: () => undefined, historyBack: true });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const confirmLeave = () => {
    if (!pendingLeave) return;
    const { action, historyBack } = pendingLeave;
    setPendingLeave(null);
    guardBypassRef.current = true;
    try {
      if (historyBack && guardSentinelRef.current && window.history.state?.sellerFlowGuard
        && hasPreviousPanelLocation('seller')) {
        // Skip the sentinel and the flow entry in one move, back to
        // the panel section the seller entered the flow from.
        guardSentinelRef.current = false;
        window.history.go(-2);
      } else if (historyBack) {
        // Direct entry (flow=add as the first history entry): there is
        // no panel entry behind the flow, so go(-2) would go nowhere
        // and strand the seller in the draft. Close the flow in place
        // instead — replace the sentinel entry with the default
        // dashboard view and clear every piece of guard state first,
        // so no effect tries to pop history afterwards.
        guardSentinelRef.current = false;
        suppressGuardPopRef.current = false;
        flowDirtyRef.current = false;
        doNavigate('overview', undefined, { replace: true });
        if (window.history.state?.sellerFlowGuard) {
          window.history.replaceState(
            { ...window.history.state, sellerFlowGuard: undefined }, '',
            window.location.pathname + window.location.search + window.location.hash);
        }
        setFlowDirty(false);
      } else action();
    } finally {
      guardBypassRef.current = false;
    }
  };
  const doNavigate = (tab: string, work?: SellerWorkFilter, options?: { orderNumber?: string; replace?: boolean; keepPosition?: boolean; store?: Store; flow?: 'add' }) => {
    if (!isSellerDashboardTab(tab)) return;
    if (tab === activeTab && work === workFilter && !unavailableShop && !options?.store
      && Boolean(options?.flow) === addFlow) return;
    const baseHref = sellerSectionHref(tab, work, options?.store?.id ?? selectedShopId);
    const href = options?.flow
      ? `${baseHref}${baseHref.includes('?') ? '&' : '?'}flow=${options.flow}` : baseHref;
    if (href === window.location.pathname + window.location.search + window.location.hash) return;
    const state = { ...window.history.state, activeView: 'seller_dashboard', sellerTab: tab };
    if (tab === 'orders' && options?.orderNumber) {
      state.sellerOrderQuery = { shop: currentStore.id, term: options.orderNumber.toLowerCase() };
    } else if (tab === 'orders' && work === 'follow-up' && activeTab !== 'orders') {
      delete state.sellerOrderQuery;
    }
    if (options?.replace) window.history.replaceState(state, '', href);
    else pushPanelLocation('seller', href, state);
    setSellerDashboardTab(tab);
    setSectionSearch(readSectionSearch());
    if (!options?.keepPosition) window.requestAnimationFrame(() => {
      if (!options?.store) mainRef.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
  };
  const navigate = (tab: string, work?: SellerWorkFilter, options?: { replace?: boolean; keepPosition?: boolean; store?: Store; flow?: 'add' }) =>
    guardLeave(() => doNavigate(tab, work, options));
  const selectShop = (store: Store) => {
    if (store.id !== currentStore.id || unavailableShop) navigate(activeTab, workFilter, { store });
  };
  const canGoBack = hasPreviousPanelLocation('seller');
  const previous = canGoBack && window.history.state?.previousPanelHref;
  const previousParams = typeof previous === 'string' ? new URLSearchParams(previous.split('?')[1]) : null;
  const previousTab = previousParams?.get('tab') ?? 'overview';
  const previousShop = ownedStores.find(store => store.id === previousParams?.get('shop'));
  const backDescription = canGoBack && !previousParams ? 'بازگشت به بخش قبلی'
    : `بازگشت به ${sectionTitle(previousTab, readSellerWork(previousTab, previousParams?.get('work') ?? null))}${previousShop && previousShop.id !== currentStore.id ? `، ${previousShop.name}` : ''}`;
  const storefrontHref = !unavailableShop && !switchingShop && isStoreScopeSlug(currentStore.slug)
    ? sellerShareUrl(currentStore) : undefined;
  const maxStores = account.profile?.maxStores ?? sellerStoreLimit(ownedStores);
  const canCreateStore = !account.profile?.expired && Math.max(account.profile?.storeCount ?? 0, ownedStores.length) < maxStores;
  const contract = {
    text: platformSettings.contracts?.sellerContractText ?? '',
    version: platformSettings.contracts?.sellerContractVersion ?? 0,
  };
  const needsContract = isUsableContract(contract) && (currentStore.signedContractVersion ?? 0) < contract.version;

  async function refreshContract() {
    updateContracts(await storeApi.getSellerContract());
  }

  async function saveWithCurrentContract(save: () => Promise<Store>) {
    try {
      return await save();
    } catch (cause) {
      if (cause instanceof ApiError && cause.body?.code === 'contract_unavailable') {
        updateContracts({ sellerContractText: '' });
        info('قرارداد تأییدشده در دسترس نیست. پذیرشی ثبت نشد.');
      } else if (cause instanceof ApiError && cause.body?.code === 'contract_version_changed') {
        updateContracts({ sellerContractText: '' });
        try { await refreshContract(); }
        catch { /* The contract form offers a retry while there is no text. */ }
      }
      throw cause;
    }
  }

  async function createStore(name: string, slug: string, acceptedContractVersion: number) {
    if (!canCreateStore) throw new Error('ظرفیت ساخت فروشگاه در این حساب تکمیل شده است.');
    let created: Store;
    if (isMockMode()) {
      created = {
        ...currentStore,
        id: `store-${newUuid()}`,
        name,
        slug,
        activePlanId: 'vip',
        tagline: '',
        description: '',
        totalSales: 0,
        monthlyRevenueEstimate: 0,
        activeCategories: [],
        activeProductIds: [],
        selectedNicheIds: [],
        builderConfig: undefined,
        customDomain: undefined,
        referralCode: undefined,
        productPriceOverrides: {},
        nichePriceOverrides: {},
        signedContractVersion: acceptedContractVersion,
      };
    } else {
      created = await saveWithCurrentContract(() => storeApi.registerStore({
        storeName: name, slug, ownerName: sellerSession?.fullName || currentStore.ownerName,
        profitMarginPercent: currentStore.profitMarginPercent, acceptedContractVersion,
      }));
    }
    addStore(created);
    doNavigate('catalog', undefined, { store: created, flow: 'add' });
    account.refresh();
    success(`فروشگاه «${created.name}» ساخته شد.`);
  }

  async function acceptContract(version: number) {
    const { id, slug } = currentStore;
    if (!isMockMode()) {
      if (!slug) throw new Error('فروشگاه پیدا نشد. دوباره وارد حساب شو.');
      const saved = await saveWithCurrentContract(() => storeApi.saveStoreSettings(slug, { signedContractVersion: version }));
      if (saved?.id !== id || saved.signedContractVersion !== version) throw new Error('ثبت پذیرش این نسخهٔ قرارداد تأیید نشد.');
    }
    patchStore(id, { signedContractVersion: version });
    success(`نسخهٔ ${toPersianDigits(version)} قرارداد تأیید و ثبت شد.`);
  }

  const logout = () => guardLeave(() => {
    const slug = currentStore.slug;
    logoutSeller();
    info('از حساب فروشنده خارج شدی.');
    if (slug) setActiveView('seller_storefront', { storeSlug: slug });
    else setActiveView('customer');
  });

  const openManagement = () => guardLeave(() => {
    if (canCreateStore) setShowStoreForm(true);
    else navigate('subscription');
  });
  const showStores = () => {
    // Async home metrics must not push the requested controls below the viewport.
    setManageFirst(true);
    navigate('overview');
    window.requestAnimationFrame(() => {
      const details = storeManagement.current;
      if (!details) return;
      details.open = true;
      details.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
      details.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
  };
  const shopLink = storefrontHref && (
    <a href={storefrontHref} target="_blank" rel="noopener noreferrer"
      aria-label="مشاهدهٔ فروشگاه عمومی در زبانهٔ جدید"
      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand">
      فروشگاه عمومی <ExternalLink aria-hidden="true" className="size-4" />
    </a>
  );
  const storeList = (
    <details ref={storeManagement} className="group seller-store-list" data-priority={manageFirst || undefined}
      onToggle={event => setManagementOpen(event.currentTarget.open)}>
      <summary className="flex min-h-11 scroll-mt-24 cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-bold text-slate-900 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <StoreIcon aria-hidden="true" className="size-4 shrink-0 text-brand-deep" />
        <span className="flex-1">فروشگاه‌های من</span>
        <span className="text-xs font-normal text-slate-600">{toPersianDigits(ownedStores.length)} از {toPersianDigits(maxStores)}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-500 group-open:rotate-180" />
      </summary>
      <div className="seller-management">
        <div className="merchant-stack">
        <ul className="seller-stores">
          {ownedStores.map(store => <li key={store.id}>
            <StoreIcon size={22} aria-hidden />
            <div><strong>{store.name}</strong>{store.activeProductIds && <small>{toPersianDigits(store.activeProductIds.length)} کالا در ویترین</small>}</div>
            {store.id === currentStore.id ? <span className="merchant-tag">فروشگاه فعال</span>
              : <PanelAction secondary onClick={() => selectShop(store)}>انتخاب</PanelAction>}
          </li>)}
        </ul>
        <PanelAction secondary={!managingStores} onClick={openManagement}>
          {canCreateStore && <Plus aria-hidden="true" className="size-4" />}
          {canCreateStore ? 'ساخت فروشگاه جدید' : 'دیدن ظرفیت حساب'}
        </PanelAction>
        </div>
        <nav aria-label="مدیریت فروشگاه فعال" className="merchant-stack">
          <h3><bdi>{currentStore.name}</bdi></h3>
          <p className="merchant-meta">تغییرات فقط برای فروشگاه فعال ذخیره می‌شوند.</p>
          {([['store-setup', 'مشخصات و نشانی'], ['template', 'ظاهر فروشگاه'], ['links', 'معرفی فروشگاه']] as const).map(([tab, label]) =>
            <a key={tab} href={sectionHref(tab)} className="merchant-row" onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              event.preventDefault();
              navigate(tab);
            }}>{label}<ChevronLeft aria-hidden size={18} /></a>)}
        </nav>
      </div>
    </details>
  );
  const storePicker = unavailableShop && !ownedStores.length ? undefined : ownedStores.length > 1 || unavailableShop
    ? <StorePicker current={currentStore} stores={ownedStores} onSelect={selectShop} onManage={unavailableShop ? undefined : () => guardLeave(showStores)} />
    : <button type="button" className="seller-switch" onClick={() => guardLeave(showStores)} aria-label={`مدیریت فروشگاه‌ها، ${currentStore.name}`}>
      <StoreIcon size={18} aria-hidden /><bdi>{currentStore.name}</bdi><ChevronDown size={14} aria-hidden />
    </button>;

  return (
    <>
      <PanelWorkspace merchant id="seller" mobileGroups={sellerMenu(navigation)} label="فروشنده" name={unavailableShop ? 'پنل دراپ‌شیپر' : currentStore.name || 'پنل دراپ‌شیپر'}
        title={activeTitle} current={activeTab} home="overview" groups={unavailableShop ? [] : sellerMenu(navigation, true)} href={sectionHref} onNavigate={navigate}
        onBackToSite={() => guardLeave(onBackToCustomerSite)} onLogout={logout} leaveGuard={guardLeave} onOpenNotifications={openNotifications}
        unreadCount={unreadCount} formatCount={toPersianDigits} mainRef={mainRef} sidebarActions={shopLink}
        headerNotice={live.notice && !notificationsOpen && (
          <aside className="seller-result" role="status" aria-live="polite">
            <div>
              <button type="button" className="seller-result-link" onClick={openNotifications}>
                <span>
                  <strong>{faText(live.notice.title)}</strong>
                  {live.notice.body && live.notice.body.length <= 96 && <span>{faText(live.notice.body)}</span>}
                </span>
                <span className="merchant-line">دیدن اعلان <ChevronLeft size={16} aria-hidden /></span>
              </button>
              <button type="button" className="merchant-icon" aria-label="بستن اعلان" onClick={live.dismiss}>
                <X size={20} aria-hidden />
              </button>
            </div>
          </aside>
        )}
        headerActions={storePicker} backDescription={backDescription}
        menuHeading="همه بخش‌ها"
        sectionActions={!unavailableShop && !switchingShop && !addFlow && !workFilter && related &&
          <RelatedSections sections={related} current={activeTab} href={sectionHref} navigate={navigate} />}
        bottomNav={unavailableShop ? undefined : openMore => (
          <SellerMobileNav current={activeTab} href={tab => sectionHref(tab)}
            onNavigate={tab => navigate(tab)} onOpenMore={openMore}
            orderFollowUp={orderFollowUp?.slug === currentStore.slug ? orderFollowUp.count : undefined} formatCount={toPersianDigits} />
        )}
        mobileActions={<div className="space-y-1">
          {shopLink}
          <button type="button" onClick={openManagement}
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand">
            {canCreateStore ? 'ساخت فروشگاه جدید' : 'دیدن ظرفیت حساب'}
            {canCreateStore && <Plus aria-hidden="true" className="size-4" />}
          </button>
        </div>}
        modal={!unavailableShop && !switchingShop && needsContract ? <SellerRenewContractDialog key={currentStore.id} contract={contract} onRetry={refreshContract} onAccept={acceptContract} onExit={logout} />
          : showStoreForm ? <SellerCreateStoreDialog maxStores={maxStores} contract={contract} onRetry={refreshContract} onCreate={createStore} onClose={() => setShowStoreForm(false)} />
          : null}>
        {unavailableShop ? <section className="panel-surface space-y-3 p-4 sm:p-5" aria-labelledby="seller-shop-unavailable">
          <h2 id="seller-shop-unavailable" className="text-base font-bold text-slate-900">این فروشگاه در دسترس نیست</h2>
          <p className="text-sm leading-7 text-slate-700">پیوند ممکن است قدیمی باشد یا فروشگاه به حساب دیگری تعلق داشته باشد.</p>
          <button type="button" onClick={() => navigate('overview', undefined, { replace: true })}
            className="min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white focus-visible:outline-2 focus-visible:outline-brand">
            خانه فروشگاه «{currentStore.name}»
          </button>
        </section> : !switchingShop && <ErrorBoundary key={`${currentStore.id}:${activeTab}`} title={activeTitle} onReset={() => navigate('overview')}>
          <div data-shop-section={activeTab} className="shop-section">
          {account.profile && activeTab !== 'subscription' && <ProfileExpiry profile={account.profile} onRenew={() => navigate('subscription')} />}
          {activeTab === 'overview' && <>
            {manageFirst && <>
              {managingStores && <div className="seller-page"><h2>مدیریت فروشگاه‌ها</h2><p>از اینجا بین فروشگاه‌ها جابه‌جا شو.</p></div>}
              {storeList}
            </>}
            <SellerOverviewTab reviewLabel={reviewLabel} key={currentStore.id} secondaryAction={managingStores} onWork={setOrderFollowUp} onNavigateTab={navigate} sectionHref={sectionHref} storefrontHref={storefrontHref} />
            {!manageFirst && storeList}
          </>}
          {activeTab === 'goals' && <SellerGoalsTab key={currentStore.id} onWork={setOrderFollowUp} onNavigateTab={navigate} sectionHref={sectionHref} />}
          {activeTab === 'store-setup' && <SellerStoreSetupTab key={currentStore.id} refreshKey={live.refreshKey} onSubscription={() => navigate('subscription')} />}
          {activeTab === 'catalog' && !addFlow && !workFilter && onboarding?.newStoreId === currentStore.id && !currentStore.activeProductIds?.length &&
            <SellerStep3 createdStore={currentStore} onDismiss={() => onboarding?.setNewStoreId(null)} />}
          {addFlow && <SellerAddProductFlow key={currentStore.id} storefrontHref={storefrontHref}
            onDirtyChange={dirty => { flowDirtyRef.current = dirty; setFlowDirty(dirty); }}
            onCapacity={() => navigate('subscription')}
            onExit={() => navigate('catalog')} onDone={() => doNavigate('overview')} />}
          {activeTab === 'catalog' && !addFlow && <SellerCatalogTab onSubscription={() => navigate('subscription')} attentionOnly={workFilter === 'attention'}
            onExitAttention={() => navigate('catalog', undefined, { replace: true })}
            onShowAttention={() => navigate('catalog', 'attention')}
            onOpenPricing={() => navigate('pricing')} onAddFlow={() => navigate('catalog', undefined, { flow: 'add' })} storefrontHref={storefrontHref} />}
          {activeTab === 'pricing' && <SellerPricingTab key={currentStore.id} onOpenCatalog={() => navigate('catalog')} />}
          {activeTab === 'orders' && <SellerOrdersTab key={currentStore.id} onAddProduct={() => navigate('catalog', undefined, { flow: 'add' })} followUpOnly={workFilter === 'follow-up'}
            onFollowUpChange={enabled => navigate('orders', enabled ? 'follow-up' : undefined, { replace: true, keepPosition: true })}
            onNavigateTab={navigate} storefrontHref={storefrontHref} />}
          {activeTab === 'returns' && <SellerReturnsTab key={currentStore.id} onOrder={orderNumber => doNavigate('orders', undefined, { orderNumber })} onWallet={() => navigate('wallet')} />}
          {activeTab === 'reviews' && <ReviewModeration role="seller" storeId={currentStore.id} onPending={setPendingReviews} />}
          {activeTab === 'links' && <SellerLinksTab />}
          {activeTab === 'wallet' && <SellerWalletTab onSubscription={() => navigate('subscription')} />}
          {activeTab === 'referral' && <SellerReferralTab />}
          {activeTab === 'subscription' && <SellerSubscriptionTab onManageStores={showStores} />}
          {activeTab === 'ads' && <SellerAdsWidgetTab key={currentStore.id} onOpenCatalog={() => navigate('catalog')} />}
          {activeTab === 'support' && <SellerSupportTab storeId={currentStore.id} />}
          {activeTab === 'template' && <SellerTemplateTab key={currentStore.id} />}
          {activeTab === 'analytics' && <SellerAnalyticsTab onCatalog={() => navigate("catalog")} />}
          {activeTab === 'search-insight' && <SellerSearchInsightTab onShare={() => navigate("links")} />}
          {activeTab === 'discount-campaigns' && <SellerDiscountCampaignsTab key={currentStore.id} onOpenCatalog={() => navigate('catalog')} />}
          {activeTab === 'discount-codes' && <SellerDiscountTab key={currentStore.id} />}
          </div>
        </ErrorBoundary>}
      </PanelWorkspace>
      {pendingLeave && (
        <SupplierDialog titleId="seller-flow-leave-title" descriptionId="seller-flow-leave-note" onDismiss={() => setPendingLeave(null)}>
          <div className="seller-leave">
            <SupplierDialogHeading id="seller-flow-leave-title" title="خروج بدون ذخیره؟"
              onClose={() => setPendingLeave(null)} />
            <p id="seller-flow-leave-note">با خروج، انتخاب کالاها و تغییرات سود از دست می‌رود.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" autoFocus onClick={() => setPendingLeave(null)}
                className="inline-flex min-h-11 items-center rounded-lg bg-brand px-4 font-bold text-white hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-brand">
                بازگشت به ویرایش
              </button>
              <button type="button" onClick={confirmLeave}
                className="inline-flex min-h-11 items-center rounded-lg border border-brand-border bg-white px-4 font-bold text-rose-800 focus-visible:outline-2 focus-visible:outline-brand">
                دور بینداز و برو
              </button>
            </div>
          </div>
        </SupplierDialog>
      )}
      <RoleNotificationDrawer merchant refreshKey={live.refreshKey} isOpen={notificationsOpen} onClose={() => setNotificationsOpen(false)} title="اعلان‌های فروشگاه"
        emptyTitle="اعلان جدیدی نیست." emptyHint="سفارش تازه، تسویه و تغییرهای مالی فروشگاه اینجا نمایش داده می‌شوند."
        accent="brand" api={sellerNotificationsApi} onUnreadCountChange={setUnreadCount} panelDialogId="seller-notifications-title" />
    </>
  );
}
