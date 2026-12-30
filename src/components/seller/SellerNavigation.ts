import {
  BarChart3, Crown, DollarSign, Gauge, Headphones, LayoutDashboard, LayoutTemplate, Link2,
  Megaphone, MessageSquareText, Package, Percent, RotateCcw, Search, ShoppingBag, Store, Tag, Target, Users, Wallet,
} from 'lucide-react';
import type { PanelNavigationGroup } from '../common/PanelNavigation';
import { pathForView, type SellerDashboardTab } from '../../utils/routing';
import { showPaidSellerPlans } from '../../utils/sellerPlanVisibility';

export type SellerWorkFilter = 'attention' | 'follow-up';
// Every destination has one definition. Only the grouping changes with space.
export const sellerNavigation: readonly PanelNavigationGroup<SellerDashboardTab>[] = [
  { id: 'home', label: 'خانه و گزارش‌ها', icon: LayoutDashboard, items: [
    { id: 'overview', keywords: 'خانه داشبورد شروع پیشخوان', label: 'خانه', icon: LayoutDashboard },
    { id: 'goals', keywords: 'هدف قدم بعدی راه‌اندازی نقشه راه', label: 'هدف‌های من', icon: Target },
    { id: 'analytics', label: 'تحلیل فروش', icon: BarChart3 },
    { id: 'search-insight', label: 'جست‌وجوی مشتریان', icon: Search },
  ] },
  { id: 'catalogue', label: 'کالا و قیمت', icon: Package, items: [
    { id: 'catalog', keywords: 'محصول افزودن محصول کاتالوگ انتخاب محصول نیچ کالای جدید محصولات تنوع موجودی', label: 'انتخاب کالا', icon: Package },
    { id: 'pricing', keywords: 'قیمت قیمت گذاری حاشیه سود', label: 'تنظیم سود', icon: DollarSign },
  ] },
  { id: 'sales', label: 'سفارش‌ها و مرجوعی‌ها', icon: ShoppingBag, items: [
    { id: 'orders', keywords: 'فاکتور کد پیگیری کد رهگیری وضعیت ارسال شماره مرسوله سفارشات', label: 'سفارش‌ها', icon: ShoppingBag },
    { id: 'returns', keywords: 'بازگشت کالا پول عودت استرداد', label: 'مرجوعی‌ها', icon: RotateCcw },
    { id: 'reviews', keywords: 'دیدگاه امتیاز خریداران تجربه خرید تأیید نظر', label: 'نظرات مشتریان', icon: MessageSquareText },
  ] },
  { id: 'money', label: 'درآمد و تسویه', icon: Wallet, items: [
    { id: 'wallet', keywords: 'برداشت درآمد شبا حساب بانکی', label: 'کیف پول و تسویه', icon: Wallet },
  ] },
  { id: 'store', label: 'فروشگاه من', icon: Store, items: [
    { id: 'store-setup', keywords: 'نام نشانی سایت نامک دامنه تغییر آدرس', label: 'مشخصات و نشانی', icon: Store },
    { id: 'template', keywords: 'فروشگاه بنر طراحی لوگو رنگ پوسته', label: 'قالب و ظاهر فروشگاه', icon: LayoutTemplate },
    { id: 'links', keywords: 'اشتراک گذاری آدرس فروشگاه بارکد کیو آر', label: 'لینک و کد QR', icon: Link2 },
    { id: 'subscription', keywords: 'ظرفیت کالا نیچ دامنه اشتراک', label: showPaidSellerPlans ? 'اشتراک حساب' : 'ظرفیت حساب', icon: showPaidSellerPlans ? Crown : Gauge },
    { id: 'support', keywords: 'تیکت راهنما', label: 'پشتیبانی', icon: Headphones },
  ] },
  { id: 'growth', label: 'بازاریابی', icon: Megaphone, items: [
    { id: 'discount-campaigns', label: 'کمپین‌های تخفیف', icon: Percent },
    { id: 'discount-codes', label: 'کدهای تخفیف', icon: Tag },
    { id: 'ads', label: 'تبلیغات', icon: Megaphone },
    { id: 'referral', keywords: 'معرفی همکار', label: 'دعوت و پاداش', icon: Users },
  ] },
];

// Keep secondary links searchable and keyboard accessible in the full menu.
const primarySections: SellerDashboardTab[] = [
  'overview', 'catalog', 'pricing', 'orders', 'wallet', 'store-setup', 'analytics', 'discount-campaigns', 'support',
];
const desktopLabels: Partial<Record<SellerDashboardTab, string>> = {
  catalog: 'کالاهای من', wallet: 'درآمد من', 'store-setup': 'فروشگاه من', analytics: 'گزارش‌ها', 'discount-campaigns': 'بازاریابی',
};

export function sellerMenu(groups: typeof sellerNavigation, desktop = false): typeof sellerNavigation {
  const links = groups.flatMap(group => group.items.map(item => ({
    ...item,
    keywords: [group.label, item.label, item.keywords].join(' '),
    label: desktop && desktopLabels[item.id] || item.label,
  })));
  const rank = (id: SellerDashboardTab) => primarySections.includes(id) ? primarySections.indexOf(id) : primarySections.length;
  if (desktop) links.sort((a, b) => rank(a.id) - rank(b.id));
  return links.map(item => ({ ...item, items: [item] }));
}

export function sellerMobileGroups(groups: typeof sellerNavigation) {
  const [home, products, sales, money, store, growth] = groups;
  const discounts = (item: typeof growth.items[number]) => item.id === 'discount-campaigns' || item.id === 'discount-codes';
  return [
    { ...store, label: 'فروشگاه من', items: [...store.items, ...growth.items.filter(item => !discounts(item))] },
    { ...products, label: 'کالاها و تخفیف‌ها', items: [...products.items, ...growth.items.filter(discounts)] },
    sales, money, home,
  ];
}

export function readSellerWork(tab: string | null, work: string | null): SellerWorkFilter | undefined {
  if ((tab === 'orders' && work === 'follow-up') || (tab === 'catalog' && work === 'attention')) return work;
}

export function sellerSectionHref(tab: SellerDashboardTab, work?: SellerWorkFilter, shop?: string): string {
  const [path, search] = pathForView('seller_dashboard', { sellerTab: tab }).split('?');
  const params = new URLSearchParams(search);
  const filter = readSellerWork(tab, work ?? null);
  if (filter) params.set('work', filter);
  if (shop) params.set('shop', shop);
  return params.size ? `${path}?${params}` : path;
}
