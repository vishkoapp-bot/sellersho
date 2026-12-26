import { Ellipsis, Home, Package, ShoppingBag, Wallet } from 'lucide-react';
import type { SellerDashboardTab } from '../../utils/routing';

/**
 * Fixed five-button mobile navigation for the dropshipper panel:
 * home / products / orders / income / more. Geometry follows the customer
 * BottomNav (fixed, five columns, 64px + safe-area); colors come only from
 * the existing panel tokens. Desktop keeps the sidebar (lg:hidden).
 */
export function SellerMobileNav({ current, href, onNavigate, onOpenMore, orderFollowUp, formatCount }: {
  current: SellerDashboardTab;
  href: (tab: SellerDashboardTab) => string;
  onNavigate: (tab: SellerDashboardTab) => void;
  onOpenMore: () => void;
  orderFollowUp?: number;
  formatCount: (count: number) => string;
}) {
  const items = [
    { tab: 'overview' as const, label: 'خانه', Icon: Home },
    { tab: 'catalog' as const, label: 'محصول‌ها', Icon: Package },
    { tab: 'orders' as const, label: 'سفارش‌ها', Icon: ShoppingBag },
    { tab: 'wallet' as const, label: 'درآمد', Icon: Wallet },
  ];
  const itemClass = (active: boolean) =>
    `relative flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-xs focus-visible:outline-2 focus-visible:outline-brand ${
      active ? 'font-extrabold text-brand-deep' : 'font-semibold text-slate-600'}`;
  return (
    <nav aria-label="ناوبری اصلی فروشنده"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-brand-border bg-white px-1 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:hidden">
      {items.map(({ tab, label, Icon }) => (
        <a key={tab} href={href(tab)} aria-current={current === tab ? 'page' : undefined}
          aria-label={tab === 'orders' && orderFollowUp
            ? `${label}، ${formatCount(orderFollowUp)} سفارش نیازمند پیگیری` : undefined}
          onClick={event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onNavigate(tab);
          }}
          className={itemClass(current === tab)}>
          <Icon aria-hidden="true" className="size-5 shrink-0" />
          <span className="max-w-full truncate">{label}</span>
          {tab === 'orders' && !!orderFollowUp && (
            <span aria-hidden="true"
              className="absolute end-1 top-0 grid min-h-5 min-w-5 place-items-center rounded-full border border-brand-border bg-brand-soft px-1 text-[10px] font-bold tabular-nums text-brand-deep ring-2 ring-white">
              {formatCount(orderFollowUp)}
            </span>
          )}
        </a>
      ))}
      <button type="button" onClick={onOpenMore} aria-haspopup="dialog" aria-label="بیشتر"
        className={itemClass(false)}>
        <Ellipsis aria-hidden="true" className="size-5 shrink-0" />
        <span className="max-w-full truncate">بیشتر</span>
      </button>
    </nav>
  );
}
