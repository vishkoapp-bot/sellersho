import React, { lazy, Suspense, useState } from 'react';
import {
  ArrowRight, Bell, ChevronLeft, Heart, House, LayoutGrid, Menu, Package, PanelsTopLeft,
  RotateCcw, ShieldCheck, ShoppingBag, Store, Truck, UserRound, type LucideIcon,
} from 'lucide-react';
import { useStore, useStoreManager } from '../../context/StoreContext';
import { PlatformLogo } from '../common/PlatformLogo';
import { toPersianDigits } from '../../utils/formatters';
import { RouteLoading } from '../common/RouteLoading';

const Notifications = lazy(() => import('../common/NotificationDrawer').then(module => ({ default: module.NotificationDrawer })));

export const accountPages = {
  orders: ['سفارش‌های من', 'وضعیت خریدها، جزئیات سفارش و رهگیری ارسال را اینجا ببینید.'],
  returns: ['مرجوعی‌های من', 'وضعیت درخواست‌ها و مشخصات هر بسته را ببینید.'],
  wishlist: ['علاقه‌مندی‌ها', 'کالاهایی که برای خرید بعدی ذخیره کرده‌اید.'],
  terms: ['شرایط خرید و مرجوعی', 'پیش از خرید یا بازگرداندن کالا، شرایط فروشگاه را مرور کنید.'],
  details: ['مشخصات حساب', 'نامی را وارد کنید که می‌خواهید در حسابتان دیده شود.'],
  panels: ['پنل‌های من', 'پنل مورد نظر را با همین حساب باز کنید.'],
  menu: ['همه بخش‌ها', 'به کدام بخش از حساب خود می‌خواهید بروید؟'],
};
export type AccountSection = keyof typeof accountPages;

type WorkspaceProps = React.PropsWithChildren<{
  central: boolean;
  section: AccountSection | null;
  fullName: string;
  canShop: boolean;
  storeTools?: React.ReactNode;
  onStore: () => void;
  onHome: () => void;
  onNavigate: (next: AccountSection) => void;
  logout: () => void;
}>;

export function CustomerWorkspace({ children, storeTools, section, fullName, canShop, central, onStore, onHome, onNavigate, logout }: WorkspaceProps) {
  const { currentStore, cartItemsCount, setIsCartOpen, setIsTrackingModalOpen } = useStore();
  const { unreadNotificationCount } = useStoreManager();
  const [notifying, setNotifying] = useState(false);
  const brand = central ? 'سلرشو' : currentStore?.name || 'فروشگاه';
  const [heading, intro] = section ? accountPages[section] : central
    ? [fullName ? fullName.split(/\s/)[0] + '، خوش آمدید' : 'خوش آمدید', 'اینجا می‌توانید خریدها و مرجوعی‌های خود را پیگیری کنید.']
    : ['حساب من در ' + brand, 'خریدها و علاقه‌مندی‌های همین فروشگاه را اینجا ببینید.'];

  const cart = () => setIsCartOpen(true);
  const notifications = () => setNotifying(true);
  const menu = () => onNavigate('menu');
  const track = () => setIsTrackingModalOpen(true);
  const logo = <button className="buyer-brand" type="button" onClick={onStore}>
    {central ? <PlatformLogo /> : currentStore?.logo ? <img src={currentStore.logo} alt="" /> : <Store />}
    <b>{brand}</b>
  </button>;
  const badge = (n: number) => n > 0 ? <span className="buyer-count">{toPersianDigits(n)}</span> : null;
  const link = (key: AccountSection | 'home' | 'cart' | 'tracking' | 'notifications', Icon: LucideIcon,
    label: string, action: () => void, count = 0) => (
    <button type="button" aria-current={(section ?? 'home') === key ? 'page' : undefined}
      onClick={action}>
      <Icon size={20} aria-hidden /><span>{label}</span>{badge(count)}
    </button>
  );
  const navigation = <>
    {link('home', House, 'خانه من', onHome)}
    {canShop && <>
      {link('orders', Package, 'سفارش‌های من', () => onNavigate('orders'))}
      {link('tracking', Truck, 'پیگیری مرسوله', track)}
      {link('returns', RotateCcw, 'مرجوعی‌های من', () => onNavigate('returns'))}
      {link('wishlist', Heart, 'علاقه‌مندی‌ها', () => onNavigate('wishlist'))}
      {link('cart', ShoppingBag, 'سبد خرید', cart, cartItemsCount)}
    </>}
    <hr />
    {link('notifications', Bell, 'اعلان‌ها', notifications, unreadNotificationCount)}
    {link('details', UserRound, 'مشخصات حساب', () => onNavigate('details'))}
    {canShop && link('terms', ShieldCheck, 'شرایط خرید و مرجوعی', () => onNavigate('terms'))}
    {central && link('panels', PanelsTopLeft, 'پنل‌های من', () => onNavigate('panels'))}
  </>;

  return <main className="buyer" id="main-content" tabIndex={-1} dir="rtl">
    <aside className="buyer-sidebar">
      {logo}
      <nav className="buyer-nav" aria-label="بخش‌های پنل مشتری">
        {navigation}
        <hr />
        {link('menu', LayoutGrid, 'همه بخش‌ها', menu)}
      </nav>
      <button className="buyer-person" type="button" onClick={() => onNavigate('details')}>
        <span className="buyer-icon"><UserRound size={19} /></span>
        <span><b>{fullName || 'حساب من'}</b><small>حساب کاربری</small></span><ChevronLeft size={16} />
      </button>
    </aside>
    <div className="buyer-body">
      <header className="buyer-head">
        <button type="button" className="buyer-mobile" aria-label="همه بخش‌ها" onClick={menu}><Menu /></button>
        {logo}
        <div className="buyer-crumb">
          <button type="button" onClick={onHome}>حساب من</button>
          <ChevronLeft size={16} /><span>{section ? heading : 'خانه من'}</span>
        </div>
        <button className="buyer-back" onClick={onStore} type="button" aria-label="بازگشت به فروشگاه">
          <Store size={18} /><span>بازگشت به فروشگاه</span><ArrowRight size={17} />
        </button>
        <button type="button" onClick={notifications} aria-label="اعلان‌ها"><Bell size={21} />{badge(unreadNotificationCount)}</button>
        {canShop && <button type="button" className="buyer-desktop" aria-label="سبد خرید" onClick={cart}><ShoppingBag size={21} />{badge(cartItemsCount)}</button>}
      </header>
      <div className="buyer-page">
        <h1 className="sr-only">پروفایل کاربری من</h1>
        <div className="buyer-heading">
          {section && <button type="button" className="buyer-icon" aria-label="بازگشت به منوی حساب" onClick={onHome}><ArrowRight size={19} /></button>}
          <h2>{heading}</h2>
          <p>{intro}</p>
        </div>
        {section === 'menu' && <div className="buyer-split">
          <nav className="buyer-card buyer-nav" aria-label="فهرست همه بخش‌ها">{navigation}</nav>
          <div className="buyer-stack">{children}
            <button type="button" className="buyer-action buyer-danger" onClick={logout}>خروج از حساب</button>
          </div>
        </div>}
        {section === 'menu' && storeTools && <details className="buyer-shop-tools">
          <summary>جست‌وجو، راهنما و ارتباط با فروشگاه</summary>
          <Suspense fallback={<RouteLoading label="در حال دریافت اطلاعات فروشگاه…" />}>
            {storeTools}
          </Suspense>
        </details>}
        {section !== 'menu' && children}
      </div>
    </div>
    <nav className="buyer-dock" aria-label="میان‌برهای حساب">
      {link('home', House, 'خانه', onHome)}
      {canShop && <>
        {link('orders', Package, 'سفارش‌ها', () => onNavigate('orders'))}
        {link('wishlist', Heart, 'علاقه‌ها', () => onNavigate('wishlist'))}
        {link('cart', ShoppingBag, 'سبد خرید', cart, cartItemsCount)}
      </>}
      {link('menu', LayoutGrid, 'بیشتر', menu)}
    </nav>
    {notifying && <Suspense fallback={<RouteLoading label="در حال دریافت اعلان‌ها…" />}>
      <Notifications isOpen onClose={() => setNotifying(false)} storefrontTheme={central ? undefined : currentStore?.templateId} />
    </Suspense>}
  </main>;
}
