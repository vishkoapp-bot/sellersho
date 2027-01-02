import { PlatformLogo } from './PlatformLogo';
import { useMerchantDigits } from './useMerchantDigits';
import { useEffect, useState, type ReactNode, type Ref } from 'react';
import { ArrowRight, ArrowUpLeft, Bell, ChevronDown, ChevronLeft, LayoutGrid, Building2, CircleHelp, LogOut, Menu, ShieldCheck, Store, Warehouse } from 'lucide-react';
import { useStoreManager } from '../../context/StoreContext';
import { useVerifiedCapabilities, WorkspaceMenu, workspaceLinks } from './WorkspaceMenu';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { PanelNavigation, type PanelNavigationGroup } from './PanelNavigation';
import { hasPreviousPanelLocation, returnToPanelHome } from '../../utils/panelHistory';

const panelMarks = { seller: Store, supplier: Building2, warehouse: Warehouse, admin: ShieldCheck };
const shortcuts = {
  seller: ['overview', 'catalog', 'orders', 'wallet'],
  supplier: ['overview', 'products', 'orders', 'inventory', 'inbound', 'settlement', 'support'],
  admin: [], warehouse: [],
};
const compactTitle: Record<string, string> = {
  overview: 'پیشخوان', catalog: 'کالاها', orders: 'سفارش‌ها', wallet: 'کیف پول',
  products: 'کالاها', inventory: 'موجودی', inbound: 'محموله', settlement: 'تسویه', support: 'پشتیبانی',
};

export function PanelWorkspace<Section extends string>({
  id, label, name, title, current, home, groups, href, onNavigate, onBackToSite, onLogout,
  onOpenNotifications, unreadCount, formatCount, mainRef, headerActions, headerNotice, sidebarActions,
  mobileActions, mobileContext, backDescription, modal, logoutLabel = 'خروج از حساب', children,
  bottomNav, menuHeading, leaveGuard, mobileGroups, merchant, sectionActions, office,
}: {
  id: 'seller' | 'supplier' | 'warehouse' | 'admin';
  label: string;
  name: string;
  title: string;
  current?: Section;
  home?: Section;
  groups: readonly PanelNavigationGroup<Section>[];
  mobileGroups?: readonly PanelNavigationGroup<Section>[];
  merchant?: boolean;
  office?: { roleLabel: string; help: ReactNode; recent: Section[] };
  sectionActions?: ReactNode;
  href: (section: Section) => string;
  onNavigate: (section: Section) => void;
  onBackToSite: () => void;
  onLogout: () => void;
  onOpenNotifications: () => void;
  unreadCount: number;
  formatCount: (count: number) => string;
  mainRef: Ref<HTMLElement>;
  headerActions?: ReactNode;
  headerNotice?: ReactNode;
  sidebarActions?: ReactNode;
  mobileActions?: ReactNode;
  mobileContext?: ReactNode;
  backDescription?: string;
  modal?: ReactNode;
  logoutLabel?: string;
  children: ReactNode;
  /**
   * Fixed mobile bottom navigation (seller panel). When provided it
   * replaces the top quick-access row. Its "more" button opens
   * the same grouped menu dialog via the callback argument.
   */
  bottomNav?: (openMore: () => void) => ReactNode;
  /** Heading of the mobile menu dialog (seller: «بیشتر»). */
  menuHeading?: string;
  /**
   * Unsaved-work guard (seller add-product draft): every way out of the
   * panel — header back, section navigation, workspace menu, main
   * site, logout — runs through it. `historyBack` marks actions that
   * call window.history.back() so the guard can account for its own
   * sentinel history entry.
   */
  leaveGuard?: (action: () => void, options?: { historyBack?: boolean }) => void;
}) {
  const guard = (action: () => void, options?: { historyBack?: boolean }) => {
    if (leaveGuard) leaveGuard(action, options);
    else action();
  };
  useMerchantDigits(merchant);
  const capabilities = useVerifiedCapabilities();
  const { setActiveView } = useStoreManager();
  const [menuOpen, setMenuOpen] = useState(false);
  const [goingBack, setGoingBack] = useState(false);
  const roleInMenu = merchant && groups.length > 0 && workspaceLinks(capabilities ?? []).length === 1;
  const workspaceMenu = <WorkspaceMenu capabilities={capabilities} current={id} onNavigate={view => guard(() => setActiveView(view))} />;
  const previousInPanel = hasPreviousPanelLocation(id);
  const showBack = previousInPanel || (current && home && current !== home);
  const menuTitle = `${id}-menu-title`;
  const pageTitle = `${id}-page-title`;
  const mainId = `${id}-main`;
  const Mark = panelMarks[id];
  // Resolve only against the filtered navigation provided by this panel.
  const allowed = groups.flatMap(group => group.items);
  const shopPanel = id === 'supplier' || id === 'seller';
  const family = groups.find(group => group.items.some(item => item.id === current));
  const destination = family?.items.find(item => item.id === current);
  const menuPath = id !== 'warehouse' && family && destination
    ? [family.items.length > 1 ? family.label : label, destination.label].join(' ‹ ')
    : label;
  const panelHelp = shopPanel && allowed.find(item => item.id === 'support');
  const recent = office?.recent.flatMap(id => allowed.filter(item => item.id === id)) ?? [];
  const shopBrand = (shopPanel || office) && <span className="merchant-brand"><PlatformLogo />سلرشو</span>;
  const mobileSections = shortcuts[id].flatMap(key => allowed.filter(item => item.id === key)).slice(0, 4);

  useEffect(() => {
    const closeMenu = () => setMenuOpen(false);
    const restore = () => { closeMenu(); setGoingBack(false); };
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = (event: MediaQueryListEvent) => { if (event.matches) closeMenu(); };
    window.addEventListener('popstate', restore);
    desktop.addEventListener('change', closeOnDesktop);
    return () => {
      window.removeEventListener('popstate', restore);
      desktop.removeEventListener('change', closeOnDesktop);
    };
  }, []);

  function goBack() {
    if (goingBack) return;
    if (hasPreviousPanelLocation(id)) {
      guard(() => {
        setGoingBack(true);
        window.history.back();
      }, { historyBack: true });
    } else if (home) {
      guard(() => {
        returnToPanelHome(href(home));
        window.scrollTo({ top: 0, behavior: 'instant' });
      });
    }
  }

  return (
    <div data-panel-workspace={id} data-merchant={merchant || undefined} dir="rtl" className="panel-workspace flex min-h-screen flex-1 flex-col">
      <a href={`#${mainId}`} className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-2 focus:z-40 focus:rounded-lg focus:bg-white focus:p-3 focus:text-brand-deep focus:outline-2 focus:outline-brand">رفتن به محتوای پنل</a>
      <header className="panel-header sticky top-0 z-30">
        <div className="panel-header-inner mx-auto flex w-full max-w-[1480px] items-center justify-between gap-3 px-4 sm:px-6">
          {shopBrand}
          <div className="panel-heading-group flex min-w-0 items-center gap-2 sm:gap-3">
            {groups.length > 0 && (!bottomNav || shopPanel || office) && (
              <button type="button" onClick={() => setMenuOpen(true)} aria-label="باز کردن منوی پنل" aria-haspopup="dialog" aria-expanded={menuOpen}
                className="panel-nav-control inline-flex shrink-0 items-center gap-2 border border-brand-border bg-brand-soft px-3 text-xs font-bold text-brand-deep hover:bg-brand-border lg:hidden">
                <Menu aria-hidden="true" className="size-4" strokeWidth={merchant ? 1.5 : 1.75} /> <span className="panel-menu-word">منو</span>
              </button>
            )}
            {showBack ? <button type="button" disabled={goingBack} onClick={goBack} aria-label="بازگشت در پنل"
              title={backDescription} aria-description={backDescription}
              className="panel-nav-control inline-flex min-w-11 shrink-0 items-center justify-center gap-1.5 text-sm font-bold text-brand-deep hover:bg-brand-soft sm:px-2.5">
              <ArrowRight aria-hidden="true" className="size-5" strokeWidth={merchant ? 1.5 : 1.75} /><span className="hidden sm:inline">بازگشت</span>
            </button> : <span aria-hidden="true" className="panel-mark hidden lg:grid"><Mark className="size-5" strokeWidth={merchant ? 1.5 : 1.75} /></span>}
            {(shopPanel || office) && <span className="merchant-mobile-brand">{shopBrand}</span>}
            {office ? <div className="office-crumb">
              <b>پنل {label}</b><ChevronLeft size={17} aria-hidden /><span id={pageTitle}>{title}</span>
            </div> : <div className="min-w-0 py-2">
              <p className="panel-identity truncate" title={name}><bdi>{name}</bdi></p>
              {id === 'seller' && <span className="seller-crumb">پنل دراپ‌شیپر</span>}
              <h1 id={pageTitle} className="panel-page-title">{title}</h1>
            </div>}
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {office && <>
              <button type="button" className="office-role" aria-haspopup="dialog" aria-expanded={menuOpen}
                title={name} aria-label={`${office.roleLabel}، ${name}، منوی حساب`} onClick={() => setMenuOpen(true)}>
                <Mark size={18} aria-hidden />{office.roleLabel}<ChevronDown size={15} aria-hidden />
              </button>
              {office.help}
            </>}
            {!office && !roleInMenu && workspaceMenu}
            {headerActions && <div className="panel-header-actions hidden items-center gap-2 lg:flex">{headerActions}</div>}
            {panelHelp && <button type="button" aria-label="راهنما و پشتیبانی" className="panel-nav-control merchant-help-button"
              onClick={() => guard(() => onNavigate(panelHelp.id))}><CircleHelp aria-hidden size={20} /></button>}
            <button type="button" onClick={onOpenNotifications}
              aria-label={unreadCount ? `اعلان‌ها، ${formatCount(unreadCount)} خوانده‌نشده` : 'اعلان‌ها'} aria-haspopup="dialog"
              className="panel-nav-control relative grid size-11 place-items-center text-slate-700 hover:bg-brand-soft">
              <Bell aria-hidden="true" className="size-5" strokeWidth={merchant ? 1.5 : 1.75} />
              {unreadCount > 0 && (
                <span aria-hidden="true" className="absolute end-0 top-0 grid min-h-5 min-w-5 place-items-center rounded-full border border-brand-border bg-brand-soft px-1 text-xs font-bold tabular-nums text-brand-deep ring-2 ring-white">{formatCount(unreadCount)}</span>
              )}
            </button>
            <button type="button" onClick={() => guard(onLogout)} aria-label={logoutLabel}
              className={`panel-nav-control ${groups.length > 0 ? 'hidden lg:flex' : 'flex'} items-center gap-2 px-3 text-sm font-bold text-slate-700 hover:bg-rose-50 hover:text-rose-800`}>
              <LogOut aria-hidden="true" className="size-4" strokeWidth={merchant ? 1.5 : 1.75} /> خروج
            </button>
          </div>
        </div>
        {headerNotice}
      </header>

      {mobileContext && <div className="border-b border-brand-border bg-white px-4 py-2 sm:px-6 lg:hidden">{mobileContext}</div>}
      {!bottomNav && mobileSections.length > 1 && <nav aria-label="دسترسی سریع پنل" className="flex border-b border-[var(--ui-line)] bg-white px-2 lg:hidden">
        {mobileSections.map(({ id: section, icon: Icon }) => (
          <a key={section} href={href(section)} aria-current={current === section ? 'page' : undefined}
            onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              event.preventDefault();
              if (current !== section || location.search) guard(() => onNavigate(section));
            }}
            className={`inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 border-b-2 py-1 text-[.8125rem] font-semibold focus-visible:outline-2 focus-visible:outline-brand ${current === section
              ? 'border-brand-deep font-extrabold text-brand-deep' : 'border-transparent text-slate-600 hover:bg-brand-bg'}`}>
            <Icon size={16} aria-hidden="true" className="hidden shrink-0 min-[410px]:block"/>
            {compactTitle[section]}
          </a>
        ))}
      </nav>}

      {menuOpen && !modal && (
        <SupplierDialog titleId={menuTitle} onDismiss={() => setMenuOpen(false)} placement="navigation">
          <div className="panel-navigation-heading">
            <SupplierDialogHeading id={menuTitle} title={menuHeading ?? 'بخش‌های پنل'} detail={menuPath} onClose={() => setMenuOpen(false)} />
          </div>
          <div className="panel-navigation-body">
            {recent.length > 0 && <section className="office-recent">
              <h4>آخرین بازدیدها</h4>
              {recent.map(({ id, icon: Icon, label }) => <button type="button" key={id} onClick={() => {
                setMenuOpen(false);
                guard(() => onNavigate(id));
              }}><Icon size={18} aria-hidden />{label}<ChevronLeft size={16} aria-hidden /></button>)}
            </section>}
            {office && <div className="office-account"><Mark size={21} aria-hidden /><bdi>{name}</bdi><small>{office.roleLabel}</small></div>}
            {(roleInMenu || office) && workspaceMenu}
            <PanelNavigation groups={mobileGroups ?? groups} directory={id !== 'warehouse'} expandGroups={id === 'warehouse'} current={current} href={href} label={`منوی موبایل ${label}`} onNavigate={section => {
              setMenuOpen(false);
              guard(() => onNavigate(section));
            }} />
            {mobileActions && <div className="mt-3 border-t border-brand-border pt-3">{mobileActions}</div>}
          </div>
          <div className="panel-navigation-footer flex flex-wrap gap-2">
            <button type="button" onClick={() => { setMenuOpen(false); guard(onBackToSite); }} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand">
              سایت اصلی <ArrowUpLeft aria-hidden="true" className="size-4" />
            </button>
            <button type="button" onClick={() => { setMenuOpen(false); guard(onLogout); }} className="min-h-11 rounded-xl px-3 text-sm font-bold text-rose-800 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-rose-700">{logoutLabel}</button>
          </div>
        </SupplierDialog>
      )}

      <div className={`mx-auto flex w-full max-w-[1480px] flex-1 flex-col gap-4 px-3.5 pt-4 sm:px-6 lg:flex-row lg:gap-6 lg:pt-6 ${bottomNav ? 'pb-28 lg:pb-8' : 'pb-8'}`}>
        {groups.length > 0 && (
          <aside className="panel-sidebar panel-surface hidden w-[245px] shrink-0 self-start overflow-y-auto overscroll-contain p-2.5 lg:sticky lg:block xl:w-[258px]">
            {office ? null : shopPanel ? <p className="merchant-identity"><Store size={22} aria-hidden /><bdi>{name}</bdi></p> : <p className="panel-sidebar-title">{merchant && <span className="merchant-logo inline-flex items-center gap-2"><PlatformLogo />سلرشو</span>}پنل {label}</p>}
            <PanelNavigation groups={groups} directory={id !== 'warehouse'} current={current} href={href} label={`منوی پنل ${label}`} onNavigate={section => guard(() => onNavigate(section))} />
            {(id === 'seller' || office) && <button type="button" className={office ? 'office-sections' : 'seller-sections'} aria-haspopup="dialog" aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}><LayoutGrid aria-hidden size={19} />همه بخش‌ها</button>}
            <div className="mt-3 space-y-1 border-t border-slate-200 pt-2">
              {office && <button className="office-account" type="button" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}>
                <Mark size={21} aria-hidden /><span><bdi>{name}</bdi><small>{office.roleLabel}</small></span><ChevronDown size={16} aria-hidden />
              </button>}
              {sidebarActions}
              {roleInMenu && workspaceMenu}
              <button type="button" onClick={() => guard(onBackToSite)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 text-sm font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand">
                سایت اصلی <ArrowUpLeft aria-hidden="true" className="size-4" />
              </button>
            </div>
          </aside>
        )}
        <main ref={mainRef} id={mainId} aria-labelledby={pageTitle} tabIndex={-1} className="panel-main min-w-0 flex-1">
          {sectionActions}
          {children}
        </main>
      </div>
      {bottomNav && groups.length > 0 && bottomNav(() => setMenuOpen(true))}
      {modal}
    </div>
  );
}
