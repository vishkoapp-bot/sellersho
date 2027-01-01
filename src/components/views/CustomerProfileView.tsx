import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { workspaceLinks } from '../common/WorkspaceMenu';
import { ApiError, isMockMode } from '../../services/apiClient';
import { authApi } from '../../services/authApi';
import { User, Package, Heart, ShieldCheck, LogOut, ChevronLeft, Wallet, RotateCcw, Pencil } from 'lucide-react';
import { CustomerWorkspace, accountPages, type AccountSection } from '../customer/CustomerWorkspace';
import { CustomerPurchases } from '../customer/CustomerPurchases';
import { orderApi } from '../../services/orderApi';
import { toPersianDigits } from '../../utils/formatters';
import { HelpExplainer } from '../common/HelpExplainer';
import { followStoreLink } from '../../utils/followStoreLink';
import { RouteLoading } from '../common/RouteLoading';

const AccountOrders = lazy(() => import('./CustomerOrdersView').then(module => ({ default: module.CustomerOrdersView })));
const AccountWishlist = lazy(() => import('./CustomerWishlistView').then(module => ({ default: module.CustomerWishlistView })));
const AccountTerms = lazy(() => import('./StaticPageView').then(module => ({ default: module.StaticPageView })));

function readAccountSection(direct?: 'orders' | 'wishlist'): AccountSection | null {
  if (direct) return direct === 'orders' && window.location.hash === '#returns' ? 'returns' : direct;
  const section = new URLSearchParams(window.location.search).get('section');
  return section && Object.hasOwn(accountPages, section) ? section as AccountSection : null;
}

type AccountRowProps = React.PropsWithChildren<{
  title: string;
  section: AccountSection;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  onOpen: () => void;
}>;
const AccountRow: React.FC<AccountRowProps> = ({ title, section, icon: Icon, onOpen, children }) => (
  <button type="button" data-account-section={section} onClick={onOpen}
    className="flex w-full items-center gap-3 px-4 py-3.5 text-start hover:bg-[var(--account-soft)] focus-visible:outline-offset-[-3px] sm:px-5 sm:py-4">
    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--account-soft)] text-[var(--account-accent)]">
      <Icon className="size-[18px]" aria-hidden />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-bold">{title}</span>
      <span className="block text-[13px] leading-5 text-[var(--account-muted)]">{children}</span>
    </span>
    <ChevronLeft className="size-4 shrink-0 text-[var(--account-muted)]" aria-hidden="true" />
  </button>
);

export const CustomerReturnsMenuRow: React.FC<{
  returnsCount: number | null;
  unavailable?: boolean;
  onOpen: () => void;
}> = ({ returnsCount, unavailable, onOpen }) => (
  <AccountRow title="مرجوعی‌های من" section="returns" icon={RotateCcw} onOpen={onOpen}>
    <span className="block">{unavailable ? 'پیگیری وضعیت مرجوعی' : returnsCount === null
      ? 'در حال دریافت…'
      : returnsCount === 0 ? 'هنوز مرجوعی‌ای ثبت نکرده‌اید' : `${toPersianDigits(returnsCount)} مرجوعی ثبت شده`}</span>
    <span className="block">مهلت مرجوعی را در جزئیات سفارش ببینید.</span>
  </AccountRow>
);

export const CustomerProfileView: React.FC<{
  onBack: () => void;
  direct?: 'orders' | 'wishlist';
  storeTools?: React.ReactNode;
}> = ({ onBack, direct, storeTools }) => {
  const {
    customerUser, logoutCustomer, orders, wishlistIds, currentStore, routeStoreSlug,
    setActiveView, formatPrice,
  } = useStore();
  const { success } = useToast();
  const { currentUser, isAuthenticated, isSessionReady, updateProfileName, refreshToken } = useAuth();
  const [activatingCustomer, setActivatingCustomer] = useState(false);
  const [activationError, setActivationError] = useState('');
  const activateCustomer = async () => {
    setActivationError('');
    setActivatingCustomer(true);
    try {
      await authApi.activateCustomer();
      await refreshToken();
    } catch (cause) {
      setActivationError(cause instanceof ApiError && cause.status === 403
        ? cause.message : 'فعال‌سازی خرید انجام نشد. دوباره تلاش کن.');
    } finally {
      setActivatingCustomer(false);
    }
  };
  const [section, setSection] = useState(() => readAccountSection(direct));
  const accountContentRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLElement>(null);
  const menuOrigin = useRef<AccountSection | null>(null);
  useEffect(() => {
    const restoreSection = () => setSection(readAccountSection(direct));
    window.addEventListener('popstate', restoreSection);
    window.addEventListener('hashchange', restoreSection);
    return () => {
      window.removeEventListener('popstate', restoreSection);
      window.removeEventListener('hashchange', restoreSection);
    };
  }, [direct]);
  const goToProfile = () => setActiveView('customer_profile', { storeSlug: routeStoreSlug ?? undefined });
  const openSection = (next: AccountSection) => {
    if (next === section) return;
    if (direct === 'orders' && (next === 'returns' || next === 'orders')) {
      const url = new URL(window.location.href);
      url.hash = next === 'returns' ? 'returns' : '';
      window.history.replaceState(window.history.state, '', url);
      setSection(next);
      return;
    }
    if (direct) goToProfile();
    const url = new URL(window.location.href);
    url.searchParams.set('section', next);
    if (section) window.history.replaceState(window.history.state, '', url);
    else {
      menuOrigin.current = next;
      window.history.pushState({ ...window.history.state, fromAccountMenu: true }, '', url);
    }
    setSection(next);
  };

  const backToAccountMenu = () => {
    if (direct) return goToProfile();
    if (!section) return window.scrollTo(0, 0);
    menuOrigin.current ??= section;
    if (window.history.state?.fromAccountMenu) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('section');
    window.history.replaceState(window.history.state, '', url);
    setSection(null);
  };
  const central = routeStoreSlug == null && currentStore?.ownerType !== 'dropshipper';
  const savedName = (currentUser?.fullName ?? customerUser.fullName).trim();
  const fullName = savedName === 'کاربر جدید' ? '' : savedName;
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState('');
  const [nameSaved, setNameSaved] = useState(false);
  const capabilities = currentUser?.capabilities;
  const canShop = !!capabilities?.includes('customer') || (isMockMode() && customerUser.isLoggedIn);
  const accountSection = section === 'panels' ? (central ? section : null)
    : canShop || section === 'details' || section === 'menu' ? section : null;
  useEffect(() => {
    if (accountSection) {
      const content = accountContentRef.current;
      content?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    } else if (menuOrigin.current) {
      const origin = accountMenuRef.current?.querySelector<HTMLButtonElement>(
        `[data-account-section="${menuOrigin.current}"]`,
      );
      origin?.focus({ preventScroll: true });
      origin?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      menuOrigin.current = null;
    }
  }, [accountSection]);
  const mobile = currentUser?.mobile || customerUser.mobile;
  const panels = central && isAuthenticated && isSessionReady && currentUser
    ? workspaceLinks(capabilities ?? [])
    : [];

  const saveName = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingName) return;
    const name = nameDraft.trim();
    const length = Array.from(name).length;
    if (length < 2 || length > 100 || name === 'کاربر جدید') {
      setNameError('نام و نام خانوادگی را بین ۲ تا ۱۰۰ نویسه وارد کنید.');
      return;
    }
    setNameError('');
    setSavingName(true);
    try {
      await updateProfileName(name);
      setNameSaved(true);
      setEditingName(false);
    } catch {
      setNameError('ذخیرهٔ نام ممکن نشد. دوباره تلاش کنید.');
    } finally {
      setSavingName(false);
    }
  };
  const storeId = currentStore?.id;
  const orderCount = storeId ? orders.filter(order => order.storeId === storeId).length : 0;

  const [returnSummary, setReturnSummary] = useState<{ storeId: string; total: number | null }>();
  useEffect(() => {
    if (!canShop || !storeId || accountSection) return;
    const request = new AbortController();
    orderApi.getMyReturnCount(storeId, request.signal)
      .then(total => { if (!request.signal.aborted) setReturnSummary({ storeId, total }); })
      .catch(() => { if (!request.signal.aborted) setReturnSummary({ storeId, total: null }); });
    return () => request.abort();
  }, [canShop, mobile, storeId, accountSection]);

  const returnsCount = returnSummary?.storeId === storeId ? returnSummary?.total ?? null : null;
  const returnsUnavailable = returnSummary?.storeId === storeId && returnSummary?.total === null;
  const logout = () => {
    logoutCustomer();
    success('از حساب کاربری خارج شدید.');
    onBack();
  };

  const workspaceNavigation = panels.length > 0 && (
    <nav aria-labelledby="account-panels-title" className="buyer-card buyer-panels">
      <h2 id="account-panels-title" className="px-4 pb-2 pt-4 text-base font-bold sm:px-5">پنل‌های من</h2>
      {panels.map(({ view, title, icon: Icon, href }) => (
          <a key={view} href={href} onClick={event => followStoreLink(event, () => setActiveView(view))}
            className="flex min-h-12 items-center gap-3 border-t border-[var(--account-line)] px-4 py-2 text-sm font-bold hover:bg-[var(--account-soft)] focus-visible:outline-offset-[-3px] sm:px-5">
            <Icon className="size-4 shrink-0 text-[var(--account-accent)]" aria-hidden="true" />
            <span className="min-w-0 flex-1">{title}</span>
            <ChevronLeft className="size-4 shrink-0 text-[var(--account-muted)]" aria-hidden="true" />
          </a>
      ))}
    </nav>
  );

  const identity = (
    <section className={`buyer-card buyer-identity ${!accountSection && fullName && central ? 'buyer-green' : ''}`} aria-label="مشخصات حساب">
      <div className="buyer-person">
        <span className="buyer-avatar">{fullName ? fullName[0] : <User size={22} />}</span>
        <div className="min-w-0">
          <h2 className="break-words text-base font-bold"><bdi>{fullName || 'مشخصات حساب'}</bdi></h2>
          <bdi dir="ltr" className="inline-block select-text text-sm font-semibold tabular-nums opacity-85">{toPersianDigits(mobile)}</bdi>
        </div>
        {fullName && !editingName && <button type="button" className="buyer-edit" onClick={() => {
          setNameDraft(fullName);
          setNameError('');
          setNameSaved(false);
          setEditingName(true);
          openSection('details');
        }}><Pencil size={15} /> ویرایش نام</button>}
      </div>
      <p className="mt-3 flex items-center gap-2 text-[13px] font-medium buyer-verified">
        <ShieldCheck className="size-4" aria-hidden="true" /> شمارهٔ موبایل تأیید شده
      </p>
      {customerUser.nationalCode && <p className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600">
        کد ملی <bdi dir="ltr" className="ms-1 select-text font-bold">{toPersianDigits(customerUser.nationalCode)}</bdi>
      </p>}
      {(editingName || !fullName) ? (
        <form onSubmit={saveName} className="mt-4 space-y-2 border-t border-[var(--account-line)] pt-4">
          <label htmlFor="account-full-name" className="block text-sm font-bold">نام و نام خانوادگی</label>
          <input id="account-full-name" name="fullName" autoComplete="name" value={nameDraft}
            onChange={event => setNameDraft(event.target.value)} required disabled={savingName}
            aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? 'account-name-error' : undefined}
            className="min-h-11 w-full rounded-xl border border-[var(--account-line)] px-3 text-base" />
          {nameError && <p id="account-name-error" role="alert" className="text-sm text-rose-800">{nameError}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={savingName} className="min-h-11 rounded-xl bg-[var(--account-accent)] px-4 text-sm font-bold text-white disabled:opacity-60">
              {savingName ? 'در حال ذخیره…' : 'ذخیرهٔ نام'}
            </button>
            {fullName && <button type="button" disabled={savingName} onClick={() => setEditingName(false)} className="min-h-11 px-3 text-sm">انصراف</button>}
          </div>
        </form>
      ) : null}
      {nameSaved && <p role="status" className="mt-2 text-sm text-[var(--account-muted)]">نام ذخیره شد.</p>}
    </section>
  );

  const wallet = !central && <div className="buyer-card buyer-green buyer-wallet">
      <span className="flex items-center gap-1.5 font-bold">
        <Wallet className="size-4" aria-hidden="true" /> کیف پول و پاداش خرید
        <HelpExplainer text="مبالغ کش‌بک و بازگشت وجه خریدهای قبلی شما به صورت خودکار در فاکتورهای بعدی اعمال می‌شود." />
      </span>
      <strong>{formatPrice(isMockMode() ? 340000 : 0)} تومان</strong>
    </div>;

  const roles = central && currentUser && isSessionReady && (!canShop || !capabilities?.includes('seller') || !capabilities?.includes('supplier')) && (
    <section aria-label="افزودن نقش" className="buyer-card buyer-stack buyer-roles">
      {!canShop && <button className="central-button" type="button" disabled={activatingCustomer} onClick={() => void activateCustomer()}>
        {activatingCustomer ? 'در حال فعال‌سازی…' : 'فعال‌سازی خرید با همین حساب'}
      </button>}
      {activationError && <p role="alert">{activationError}</p>}
      {!capabilities?.includes('seller') && <a className="central-button central-button--outline" href="/become-seller#start">افزودن نقش دراپ‌شیپر</a>}
      {!capabilities?.includes('supplier') && <a className="central-button central-button--outline" href="/become-supplier#supplier-form">افزودن نقش تأمین‌کننده</a>}
    </section>
  );
  const signOut = <button type="button" className="buyer-action buyer-danger" onClick={logout}><LogOut size={18} />خروج از حساب</button>;

  return (
    <CustomerWorkspace section={accountSection} storeTools={storeTools} central={central} fullName={fullName} canShop={canShop}
      onNavigate={openSection} onStore={onBack} onHome={backToAccountMenu} logout={logout}>
      {accountSection ? (
        <div tabIndex={-1} ref={accountContentRef} className="account-section-content" data-section={accountSection}>
          <Suspense fallback={<RouteLoading label="در حال باز کردن بخش حساب…" />}>
            {accountSection === 'orders' || accountSection === 'returns' ? (
              <AccountOrders onBack={backToAccountMenu} accountSection={accountSection} onAccountSectionChange={openSection} />
            ) : accountSection === 'wishlist' ? <AccountWishlist onBack={backToAccountMenu} embedded />
              : accountSection === 'terms' ? (
                <div className="buyer-split buyer-terms">
                  <AccountTerms onBack={backToAccountMenu} embedded />
                  <aside className="buyer-stack">
                    <section className="buyer-card">
                      <h3>مهلت مرجوعی هر خرید</h3>
                      <p>سفارش تحویل‌شده را باز کنید تا مهلت و امکان ثبت مرجوعی را ببینید.</p>
                      <button type="button" className="buyer-action" onClick={() => openSection('orders')}>سفارش‌های من</button>
                    </section>
                    <button type="button" className="buyer-action" onClick={() => openSection('returns')}>پیگیری مرجوعی‌ها</button>
                  </aside>
                </div>
              )
              : accountSection === 'menu' ? identity
              : <div className="buyer-split">
                <div className="buyer-stack">
                  {accountSection === 'details' ? identity : workspaceNavigation}
                  {accountSection === 'details' ? wallet : roles}
                </div>
                <div className="buyer-stack">
                  {accountSection === 'panels' ? identity : <div className="buyer-card">
                    <h3>ورود به حساب</h3>
                    <p>برای ورود دوباره، کد تأیید به شمارهٔ موبایل ثبت‌شده فرستاده می‌شود.</p>
                  </div>}
                  {signOut}
                </div>
              </div>}
          </Suspense>
        </div>
      ) : (
        <div className="buyer-home">
          {canShop && <div className="buyer-stack buyer-overview">
            <CustomerPurchases onOrders={() => openSection('orders')} />
            {wallet}
          </div>}
          {identity}
          {workspaceNavigation}
          {canShop && <nav ref={accountMenuRef} aria-label="امکانات حساب" className="buyer-card buyer-quick">
            <h3>دسترسی سریع</h3>
            <AccountRow title="سفارش‌های من" section="orders" icon={Package} onOpen={() => openSection('orders')}>
              {orderCount === 0 ? 'وضعیت خریدهای این فروشگاه' : `${toPersianDigits(orderCount)} سفارش در این فروشگاه`}
            </AccountRow>
            <CustomerReturnsMenuRow returnsCount={returnsCount} unavailable={returnsUnavailable} onOpen={() => openSection('returns')} />
            <AccountRow title="علاقه‌مندی‌ها" section="wishlist" icon={Heart} onOpen={() => openSection('wishlist')}>
              {wishlistIds.length === 0 ? 'کالاهای ذخیره‌شده برای خرید بعدی' : `${toPersianDigits(wishlistIds.length)} کالای ذخیره‌شده`}
            </AccountRow>
            <AccountRow title="شرایط خرید و مرجوعی" section="terms" icon={ShieldCheck} onOpen={() => openSection('terms')}>
              قوانین خرید و ضمانت کالا
            </AccountRow>
          </nav>}
          {roles}
          {signOut}
        </div>
      )}
    </CustomerWorkspace>
  );
};
