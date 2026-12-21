import { useEffect, useState, type ReactNode, type Ref } from 'react';
import { ArrowRight, ArrowUpLeft, Bell, Building2, LogOut, Menu, ShieldCheck, Store, Warehouse } from 'lucide-react';
import { useStoreManager } from '../../context/StoreContext';
import { useVerifiedCapabilities, WorkspaceMenu } from './WorkspaceMenu';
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
  products: 'کالاها', inventory: 'موجودی', inbound: 'ثبت کالا', settlement: 'تسویه', support: 'پشتیبانی',
};

export function PanelWorkspace<Section extends string>({
  id, label, name, title, current, home, groups, href, onNavigate, onBackToSite, onLogout,
  onOpenNotifications, unreadCount, formatCount, mainRef, headerActions, sidebarActions,
  mobileActions, mobileContext, backDescription, modal, logoutLabel = 'خروج از حساب', children,
}: {
  id: 'seller' | 'supplier' | 'warehouse' | 'admin';
  label: string;
  name: string;
  title: string;
  current?: Section;
  home?: Section;
  groups: readonly PanelNavigationGroup<Section>[];
  href: (section: Section) => string;
  onNavigate: (section: Section) => void;
  onBackToSite: () => void;
  onLogout: () => void;
  onOpenNotifications: () => void;
  unreadCount: number;
  formatCount: (count: number) => string;
  mainRef: Ref<HTMLElement>;
  headerActions?: ReactNode;
  sidebarActions?: ReactNode;
  mobileActions?: ReactNode;
  mobileContext?: ReactNode;
  backDescription?: string;
  modal?: ReactNode;
  logoutLabel?: string;
  children: ReactNode;
}) {
  const capabilities = useVerifiedCapabilities();
  const { setActiveView } = useStoreManager();
  const [menuOpen, setMenuOpen] = useState(false);
  const [goingBack, setGoingBack] = useState(false);
  const previousInPanel = hasPreviousPanelLocation(id);
  const showBack = previousInPanel || (current && home && current !== home);
  const menuTitle = `${id}-menu-title`;
  const pageTitle = `${id}-page-title`;
  const mainId = `${id}-main`;
  const Mark = panelMarks[id];
  // Resolve only against the filtered navigation provided by this panel.
  const allowed = groups.flatMap(group => group.items);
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
      setGoingBack(true);
      window.history.back();
    } else if (home) {
      returnToPanelHome(href(home));
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  return (
    <div data-panel-workspace={id} dir="rtl" className="panel-workspace flex min-h-screen flex-1 flex-col">
      <a href={`#${mainId}`} className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-2 focus:z-40 focus:rounded-lg focus:bg-white focus:p-3 focus:text-brand-deep focus:outline-2 focus:outline-brand">رفتن به محتوای پنل</a>
      <header className="panel-header sticky top-0 z-30">
        <div className="panel-header-inner mx-auto flex w-full max-w-[1480px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="panel-heading-group flex min-w-0 items-center gap-2 sm:gap-3">
            {groups.length > 0 && (
              <button type="button" onClick={() => setMenuOpen(true)} aria-label="باز کردن منوی پنل" aria-haspopup="dialog" aria-expanded={menuOpen}
                className="panel-nav-control inline-flex shrink-0 items-center gap-2 border border-brand-border bg-brand-soft px-3 text-xs font-bold text-brand-deep hover:bg-brand-border lg:hidden">
                <Menu aria-hidden="true" className="size-4" strokeWidth={1.75} /> <span className="panel-menu-word">منو</span>
              </button>
            )}
            {showBack ? <button type="button" disabled={goingBack} onClick={goBack} aria-label="بازگشت در پنل"
              title={backDescription} aria-description={backDescription}
              className="panel-nav-control inline-flex min-w-11 shrink-0 items-center justify-center gap-1.5 text-sm font-bold text-brand-deep hover:bg-brand-soft sm:px-2.5">
              <ArrowRight aria-hidden="true" className="size-5" strokeWidth={1.75} /><span className="hidden sm:inline">بازگشت</span>
            </button> : <span aria-hidden="true" className="panel-mark hidden lg:grid"><Mark className="size-5" strokeWidth={1.75} /></span>}
            <div className="min-w-0 py-2">
              <p className="panel-identity truncate" title={name}><bdi>{name}</bdi></p>
              <h1 id={pageTitle} className="panel-page-title">{title}</h1>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <WorkspaceMenu capabilities={capabilities} current={id} onNavigate={setActiveView} />
            {headerActions && <div className="hidden items-center gap-2 lg:flex">{headerActions}</div>}
            <button type="button" onClick={onOpenNotifications}
              aria-label={unreadCount ? `اعلان‌ها، ${formatCount(unreadCount)} خوانده‌نشده` : 'اعلان‌ها'} aria-haspopup="dialog"
              className="panel-nav-control relative grid size-11 place-items-center text-slate-700 hover:bg-brand-soft">
              <Bell aria-hidden="true" className="size-5" strokeWidth={1.75} />
              {unreadCount > 0 && (
                <span aria-hidden="true" className="absolute end-0 top-0 grid min-h-5 min-w-5 place-items-center rounded-full bg-brand-deep px-1 text-[10px] font-bold tabular-nums text-white ring-2 ring-white">{formatCount(unreadCount)}</span>
              )}
            </button>
            <button type="button" onClick={onLogout} aria-label={logoutLabel}
              className={`panel-nav-control ${groups.length > 0 ? 'hidden lg:flex' : 'flex'} items-center gap-2 px-3 text-sm font-bold text-slate-700 hover:bg-rose-50 hover:text-rose-800`}>
              <LogOut aria-hidden="true" className="size-4" strokeWidth={1.75} /> خروج
            </button>
          </div>
        </div>
      </header>

      {mobileContext && <div className="border-b border-brand-border bg-white px-4 py-2 sm:px-6 lg:hidden">{mobileContext}</div>}
      {mobileSections.length > 1 && <nav aria-label="دسترسی سریع پنل" className="flex border-b border-[var(--ui-line)] bg-white px-2 lg:hidden">
        {mobileSections.map(({ id: section, icon: Icon }) => (
          <a key={section} href={href(section)} aria-current={current === section ? 'page' : undefined}
            onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              event.preventDefault();
              if (current !== section || location.search) onNavigate(section);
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
            <SupplierDialogHeading id={menuTitle} title="بخش‌های پنل" detail={label} onClose={() => setMenuOpen(false)} />
          </div>
          <div className="panel-navigation-body">
            {mobileActions && <div className="mb-3 border-b border-brand-border pb-3">{mobileActions}</div>}
            <PanelNavigation groups={groups} current={current} href={href} label={`منوی موبایل ${label}`} onNavigate={section => {
              setMenuOpen(false);
              onNavigate(section);
            }} />
          </div>
          <div className="panel-navigation-footer flex flex-wrap gap-2">
            <button type="button" onClick={onBackToSite} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand">
              سایت اصلی <ArrowUpLeft aria-hidden="true" className="size-4" />
            </button>
            <button type="button" onClick={onLogout} className="min-h-11 rounded-xl px-3 text-sm font-bold text-rose-800 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-rose-700">{logoutLabel}</button>
          </div>
        </SupplierDialog>
      )}

      <div className="mx-auto flex w-full max-w-[1480px] flex-1 flex-col gap-4 px-3.5 pb-8 pt-4 sm:px-6 lg:flex-row lg:gap-6 lg:pt-6">
        {groups.length > 0 && (
          <aside className="panel-sidebar panel-surface hidden w-[245px] shrink-0 self-start overflow-y-auto overscroll-contain p-2.5 lg:sticky lg:block xl:w-[258px]">
            <p className="panel-sidebar-title">پنل {label}</p>
            <PanelNavigation groups={groups} current={current} href={href} label={`منوی پنل ${label}`} onNavigate={onNavigate} />
            <div className="mt-3 space-y-1 border-t border-slate-200 pt-2">
              {sidebarActions}
              <button type="button" onClick={onBackToSite} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 text-sm font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand">
                سایت اصلی <ArrowUpLeft aria-hidden="true" className="size-4" />
              </button>
            </div>
          </aside>
        )}
        <main ref={mainRef} id={mainId} aria-labelledby={pageTitle} tabIndex={-1} className="panel-main min-w-0 flex-1">
          {children}
        </main>
      </div>
      {modal}
    </div>
  );
}
