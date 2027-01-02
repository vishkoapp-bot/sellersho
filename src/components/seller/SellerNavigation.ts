import {
  BarChart3, Crown, DollarSign, Gauge, Headphones, LayoutDashboard, LayoutTemplate, Link2,
  Megaphone, MessageSquareText, Package, Percent, RotateCcw, Search, ShoppingBag, Store, Tag, Target, Users, Wallet,
} from 'lucide-react';
import type { PanelNavigationGroup } from '../common/PanelNavigation';
import { pathForView, type SellerDashboardTab } from '../../utils/routing';
import { showPaidSellerPlans } from '../../utils/sellerPlanVisibility';

export type SellerWorkFilter = 'attention' | 'follow-up';
export const sellerNavigation: readonly PanelNavigationGroup<SellerDashboardTab>[] = [
  { id: 'home', label: 'خانه', icon: LayoutDashboard, items: [
    { id: 'overview', keywords: 'خانه داشبورد شروع پیشخوان', label: 'خانه', icon: LayoutDashboard },
  ] },
  { id: 'catalogue', label: 'کالا و قیمت', icon: Package, items: [
    { id: 'catalog', keywords: 'کالاهای من محصول افزودن محصول کاتالوگ انتخاب محصول نیچ کالای جدید محصولات تنوع موجودی', label: 'انتخاب کالا', icon: Package },
    { id: 'pricing', keywords: 'قیمت قیمت گذاری حاشیه سود', label: 'تنظیم سود', icon: DollarSign },
  ] },
  { id: 'sales', label: 'سفارش و مشتریان', icon: ShoppingBag, items: [
    { id: 'orders', keywords: 'فاکتور کد پیگیری کد رهگیری وضعیت ارسال شماره مرسوله سفارشات', label: 'سفارش‌ها', icon: ShoppingBag },
    { id: 'returns', keywords: 'بازگشت کالا پول عودت استرداد', label: 'مرجوعی‌ها', icon: RotateCcw },
    { id: 'reviews', keywords: 'دیدگاه امتیاز خریداران تجربه خرید تأیید نظر', label: 'نظرات مشتریان', icon: MessageSquareText },
  ] },
  { id: 'money', label: 'درآمد و تسویه', icon: Wallet, items: [
    { id: 'wallet', keywords: 'برداشت درآمد من شبا حساب بانکی', label: 'کیف پول و تسویه', icon: Wallet },
  ] },
  { id: 'store', label: 'فروشگاه من', icon: Store, items: [
    { id: 'store-setup', keywords: 'نام نشانی سایت نامک دامنه تغییر آدرس', label: 'مشخصات و نشانی فروشگاه', icon: Store },
    { id: 'template', keywords: 'فروشگاه بنر طراحی لوگو رنگ پوسته', label: 'قالب و ظاهر فروشگاه', icon: LayoutTemplate },
    { id: 'links', keywords: 'اشتراک گذاری آدرس فروشگاه بارکد کیو آر', label: 'لینک و کد QR', icon: Link2 },
    { id: 'subscription', keywords: 'ظرفیت کالا نیچ دامنه اشتراک', label: showPaidSellerPlans ? 'اشتراک حساب' : 'ظرفیت حساب', icon: showPaidSellerPlans ? Crown : Gauge },
  ] },
  { id: 'growth', label: 'بازاریابی', icon: Megaphone, items: [
    { id: 'discount-campaigns', label: 'کمپین‌های تخفیف', icon: Percent },
    { id: 'discount-codes', label: 'کدهای تخفیف', icon: Tag },
    { id: 'ads', label: 'تبلیغات', icon: Megaphone },
    { id: 'referral', keywords: 'معرفی همکار', label: 'دعوت و پاداش', icon: Users },
  ] },
  { id: 'reports', label: 'گزارش‌ها و هدف‌ها', icon: BarChart3, items: [
    { id: 'analytics', keywords: 'گزارش فروش آمار', label: 'تحلیل فروش', icon: BarChart3 },
    { id: 'search-insight', label: 'جست‌وجوی مشتریان', icon: Search },
    { id: 'goals', keywords: 'هدف قدم بعدی راه‌اندازی نقشه راه', label: 'هدف‌های من', icon: Target },
  ] },
  { id: 'help', label: 'پشتیبانی', icon: Headphones, items: [
    { id: 'support', keywords: 'تیکت راهنما', label: 'پشتیبانی', icon: Headphones },
  ] },
];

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
