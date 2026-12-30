import { Home, Package, ShoppingBag, Ellipsis, Wallet } from 'lucide-react';
import type { SellerDashboardTab } from '../../utils/routing';
import { sellerMobileGroups, sellerNavigation } from './SellerNavigation';

const groups = sellerMobileGroups(sellerNavigation);
const destinations = [
  { tab: 'overview', group: 'home', label: 'خانه', Icon: Home },
  { tab: 'catalog', group: 'catalogue', label: 'کالاها', Icon: Package },
  { tab: 'orders', group: 'sales', label: 'سفارش‌ها', Icon: ShoppingBag },
  { tab: 'wallet', group: 'money', label: 'درآمد', Icon: Wallet },
] as const;

export function SellerMobileNav({ current, href, onNavigate, onOpenMore, orderFollowUp, formatCount }: {
  current: SellerDashboardTab;
  href: (tab: SellerDashboardTab) => string;
  onNavigate: (tab: SellerDashboardTab) => void;
  onOpenMore: () => void;
  orderFollowUp?: number;
  formatCount: (count: number) => string;
}) {
  const active = groups.find(group => group.items.some(item => item.id === current))?.id;
  return (
    <nav aria-label="ناوبری اصلی فروشنده" className="merchant-dock lg:hidden">
      {destinations.map(({ tab, group, label, Icon }) => (
        <a key={tab} href={href(tab)} data-active={active === group || undefined}
          aria-current={current === tab ? 'page' : undefined}
          aria-label={tab === 'orders' && orderFollowUp
            ? `${label}، ${formatCount(orderFollowUp)} سفارش نیازمند پیگیری` : undefined}
          onClick={event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onNavigate(tab);
          }}>
          <Icon aria-hidden="true" size={20} />
          {label}
          {tab === 'orders' && !!orderFollowUp && <span aria-hidden="true" className="merchant-count">{formatCount(orderFollowUp)}</span>}
        </a>
      ))}
      <button type="button" data-active={active === 'store' || undefined}
        onClick={onOpenMore} aria-haspopup="dialog" aria-label="بیشتر" aria-labelledby="seller-shop-destination">
        <Ellipsis size={22} aria-hidden="true" />
        <span id="seller-shop-destination">بیشتر</span>
      </button>
    </nav>
  );
}
