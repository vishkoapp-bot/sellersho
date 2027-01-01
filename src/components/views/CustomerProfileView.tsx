import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useOrders } from '../../context/OrderContext';
import { customerOrderStage } from '../../utils/orderPresentation';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { workspaceLinks } from '../common/WorkspaceMenu';
import { ApiError, isMockMode } from '../../services/apiClient';
import { authApi } from '../../services/authApi';
import { ArrowRight, User, Package, Heart, ShieldCheck, LogOut, ChevronLeft, Wallet, RotateCcw } from 'lucide-react';
import { orderApi } from '../../services/orderApi';
import { toPersianDigits } from '../../utils/formatters';
import { HelpExplainer } from '../common/HelpExplainer';
import { followStoreLink } from '../../utils/followStoreLink';
import { RouteLoading } from '../common/RouteLoading';

const AccountOrders = lazy(() => import('./CustomerOrdersView').then(module => ({ default: module.CustomerOrdersView })));
const AccountWishlist = lazy(() => import('./CustomerWishlistView').then(module => ({ default: module.CustomerWishlistView })));
const AccountTerms = lazy(() => import('./StaticPageView').then(module => ({ default: module.StaticPageView })));

type AccountSection = 'orders' | 'returns' | 'wishlist' | 'terms';

function readAccountSection(): AccountSection | null {
  const section = new URLSearchParams(window.location.search).get('section');
  return section === 'orders' || section === 'returns' || section === 'wishlist' || section === 'terms' ? section : null;
}

type AccountLayoutProps = React.PropsWithChildren<{
  title: string;
  onBack: () => void;
  extra?: React.ReactNode;
  central: boolean;
  embedded?: boolean;
  backLabel?: string;
}>;

export const CustomerAccountLayout: React.FC<AccountLayoutProps> = ({
  title, onBack, extra, central, embedded = false, backLabel = 'بازگشت به فروشگاه', children,
}) => {
  const Container = central ? 'main' : 'div';
  const tone = {
    '--account-accent': central ? 'var(--shop-forest, #164638)' : 'var(--color-brand-deep)',
    '--account-soft': central ? 'var(--shop-soft, #edf2e9)' : 'var(--color-brand-soft)',
    '--account-bg': central ? 'var(--shop-bg, #f8f6ef)' : 'var(--color-slate-50)',
    '--account-ink': central ? 'var(--shop-ink, #172d26)' : 'var(--color-slate-900)',
    '--account-line': central ? 'var(--shop-line, #dde2d7)' : 'var(--color-slate-200)',
    '--account-muted': central ? 'var(--shop-muted, #4f6359)' : 'var(--color-slate-600)',
    '--account-radius': central ? 'var(--shop-radius, 16px)' : '1rem',
  } as React.CSSProperties;
  if (embedded) {
    return (
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold sm:text-lg">{title}</h2>
          {extra}
        </div>
        {children}
      </div>
    );
  }
  return (
    <Container data-account-layout="" id={central ? 'main-content' : undefined} tabIndex={central ? -1 : undefined} style={tone}
      className="flex-1 bg-[var(--account-bg)] text-[var(--account-ink)]">
      <div className={central ? 'central-wrap pb-12 pt-5 sm:pt-8' : 'mx-auto w-full max-w-6xl px-4 pb-12 pt-5 sm:px-6 sm:pt-9 lg:px-8'}>
        <header className={`mb-5 flex flex-wrap items-center justify-between gap-3 sm:mb-7 ${central ? 'border-b border-[var(--account-line)] pb-4 sm:pb-5' : ''}`}>
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={onBack} aria-label={backLabel}
              className="grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--account-line)] bg-white text-[var(--account-accent)] hover:bg-[var(--account-soft)]">
              <ArrowRight className="size-5" aria-hidden="true" />
            </button>
            <h1 className={central ? 'central-page-title' : 'min-w-0 break-words text-xl font-black sm:text-3xl'}>{title}</h1>
          </div>
          {extra}
        </header>
        {children}
      </div>
    </Container>
  );
};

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

export const CustomerProfileView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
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
  const [section, setSection] = useState(readAccountSection);
  const accountContentRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLElement>(null);
  const menuOrigin = useRef<AccountSection | null>(null);
  useEffect(() => {
    const restoreSection = () => setSection(readAccountSection());
    window.addEventListener('popstate', restoreSection);
    return () => window.removeEventListener('popstate', restoreSection);
  }, []);
  const openSection = (next: AccountSection) => {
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
  const modern = !central && (currentStore?.templateId || 'tpl-modern-1') === 'tpl-modern-1';
  const savedName = (currentUser?.fullName ?? customerUser.fullName).trim();
  const fullName = savedName === 'کاربر جدید' ? '' : savedName;
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState('');
  const [nameSaved, setNameSaved] = useState(false);
  const capabilities = currentUser?.capabilities;
  const canShop = !!capabilities?.includes('customer') || (isMockMode() && customerUser.isLoggedIn);
  const accountSection = canShop ? section : null;
  useEffect(() => {
    if (accountSection) {
      const content = accountContentRef.current;
      content?.focus({ preventScroll: true });
      content?.scrollIntoView({ block: 'start', behavior: 'instant' });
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
  const { fetchMyOrdersPage } = useOrders();
  const [recent, setRecent] = useState<{storeId:string; mobile:string; id:string}>();
  useEffect(() => {
    if (!modern || !storeId || !canShop || accountSection) return;
    const request = new AbortController();
    fetchMyOrdersPage(storeId,'all','',request.signal).then(page => {
      const last = page.items[0];
      if (!request.signal.aborted && last) setRecent({storeId,mobile,id:last.id});
    }).catch(() => {});
    return () => request.abort();
  },[modern,storeId,canShop,accountSection,mobile,fetchMyOrdersPage]);
  const last = recent && recent.storeId === storeId && recent.mobile === mobile
    ? orders.find(o => o.storeId === storeId && o.id === recent.id) : undefined;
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
    <nav aria-labelledby="account-panels-title" className={`overflow-hidden rounded-[var(--account-radius)] border border-[var(--account-line)] bg-white ${central ? 'central-account-workspaces' : ''}`}>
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

  return (
    <CustomerAccountLayout title={modern && fullName ? 'سلام، ' + fullName : 'پروفایل کاربری من'} onBack={accountSection ? backToAccountMenu : onBack} central={central}
      backLabel={accountSection ? 'بازگشت به منوی حساب' : undefined}
      extra={<button type="button" onClick={logout} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-rose-200 bg-white px-3 text-sm font-bold text-rose-800 hover:bg-rose-50">
        <LogOut className="size-4" aria-hidden="true" /> خروج
      </button>}>
      <div className={central ? 'central-account-grid' : modern ? 'nava-account' : 'grid items-start gap-4'}>
        <div className={central ? 'central-account-profile min-w-0' : 'space-y-4'}>
          <section className="rounded-[var(--account-radius)] border border-[var(--account-line)] bg-white p-4 sm:p-5" aria-label="مشخصات حساب">
            <div className="flex flex-wrap items-center gap-3">
              <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-[var(--account-soft)] text-[var(--account-accent)]">
                <User className="size-6" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="break-words text-base font-bold"><bdi>{fullName || 'مشخصات حساب'}</bdi></h2>
                <bdi dir="ltr" className="inline-block select-text text-sm font-semibold tabular-nums text-[var(--account-muted)]">{toPersianDigits(mobile)}</bdi>
              </div>
            </div>
            <p className="mt-3 flex items-center gap-2 text-[13px] font-medium text-[var(--account-muted)]">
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
            ) : (
              <button type="button" onClick={() => {
                setNameDraft(fullName);
                setNameError('');
                setNameSaved(false);
                setEditingName(true);
              }} className="min-h-11 text-sm font-bold text-[var(--account-accent)] underline underline-offset-4">ویرایش نام</button>
            )}
            {nameSaved && <p role="status" className="mt-2 text-sm text-[var(--account-muted)]">نام ذخیره شد.</p>}
          </section>
          {!central && <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs">
            <span className="flex items-center gap-1.5 font-bold">
              <Wallet className="size-4 text-[var(--account-accent)]" aria-hidden="true" /> کیف پول و پاداش خرید
              <HelpExplainer text="مبالغ کش‌بک و بازگشت وجه خریدهای قبلی شما به صورت خودکار در فاکتورهای بعدی اعمال می‌شود." />
            </span>
            <strong>{formatPrice(isMockMode() ? 340000 : 0)} تومان</strong>
          </div>}
        </div>

        {workspaceNavigation}
        {central && currentUser && isSessionReady && (!canShop || !capabilities?.includes('seller') || !capabilities?.includes('supplier')) && (
          <section aria-label="افزودن نقش" className="mb-4 grid gap-2 rounded-[var(--account-radius)] border border-[var(--account-line)] bg-white p-4 text-sm">
            {!canShop && <button className="central-button" type="button" disabled={activatingCustomer} onClick={() => void activateCustomer()}>
              {activatingCustomer ? 'در حال فعال‌سازی…' : 'فعال‌سازی خرید با همین حساب'}
            </button>}
            {activationError && <p role="alert">{activationError}</p>}
            {!capabilities?.includes('seller') && <a className="central-button central-button--outline" href="/become-seller#start">افزودن نقش دراپ‌شیپر</a>}
            {!capabilities?.includes('supplier') && <a className="central-button central-button--outline" href="/become-supplier#supplier-form">افزودن نقش تأمین‌کننده</a>}
          </section>
        )}
        {canShop && (section ? (
          <div tabIndex={-1} ref={accountContentRef} className={`account-section-content order-first min-w-0 lg:order-none ${central ? 'central-account-shopping' : ''}`}>
            <Suspense fallback={<RouteLoading label="در حال باز کردن بخش حساب…" />}>
              {section === 'orders' || section === 'returns'
                ? <AccountOrders onBack={backToAccountMenu} accountSection={section} onAccountSectionChange={openSection} />
                : section === 'wishlist' ? <AccountWishlist onBack={backToAccountMenu} embedded />
                : <AccountTerms onBack={backToAccountMenu} embedded />}
            </Suspense>
          </div>
        ) : (
        <nav ref={accountMenuRef} aria-label="امکانات حساب" className={`divide-y divide-[var(--account-line)] overflow-hidden rounded-[var(--account-radius)] border border-[var(--account-line)] bg-white ${central ? 'central-account-shopping' : ''}`}>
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
        </nav>
        ))}
        {modern && canShop && !accountSection && <div className="nava-history">
          {last && <section><h2>آخرین سفارش</h2><button type="button" onClick={() => openSection('orders')}>
            <strong>سفارش {toPersianDigits(last.orderNumber)}</strong>
            {last.items.slice(0,2).map(({product},i) => product.image && <img key={i} src={product.image} alt={product.title}/>)}
            <span>{formatPrice(last.payableAmount)} تومان</span>
            <span>{({pending:'در انتظار پرداخت',processing:'در حال آماده‌سازی',shipped:'ارسال شد',delivered:'تحویل شد',cancelled:'لغوشده'} as Record<string,string>)[customerOrderStage(last)] || 'مشاهده سفارش'}</span>
          </button></section>}
          {wishlistIds.length > 0 && <Suspense fallback={null}><AccountWishlist onBack={backToAccountMenu} embedded/></Suspense>}
        </div>}
      </div>
    </CustomerAccountLayout>
  );
};
