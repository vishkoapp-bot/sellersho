import {
  Ellipsis, AlertTriangle, BarChart3, Boxes, CircleHelp, FileText,
  LayoutDashboard, Megaphone, Package, PackagePlus, Receipt, RotateCcw,
  ShoppingBag, TrendingUp, Truck, User, Users, Warehouse,
} from 'lucide-react';

const groups = [
  { id: 'home', label: 'پیشخوان و رشد فروش', icon: LayoutDashboard, items: [
    { id: 'overview', keywords: 'پیشخوان داشبورد شروع', label: 'خانه', icon: LayoutDashboard, permissions: ['supplier.manage'] },
    { id: 'analytics', keywords: 'تحلیل فروش', label: 'گزارش فروش', icon: BarChart3, permissions: ['supplier.manage'] },
    { id: 'demand-insight', label: 'تقاضای بازار', icon: TrendingUp, permissions: ['supplier.manage'] },
    { id: 'ads', label: 'تبلیغات', icon: Megaphone, permissions: ['marketing.manage'] },
  ] },
  { id: 'sales', label: 'سفارش و مرجوعی', icon: ShoppingBag, items: [
    { id: 'orders', keywords: 'فاکتور رهگیری سفارشات', label: 'سفارش‌ها', icon: ShoppingBag, permissions: ['orders.manage'] },
    { id: 'customer-returns', keywords: 'بازگشت کالا عودت', label: 'مرجوعی‌های مشتریان', icon: RotateCcw, permissions: ['orders.manage'] },
  ] },
  { id: 'shipping', label: 'روش ارسال', icon: Truck, items: [
    { id: 'shipping-methods', keywords: 'پست حمل و نقل تاپین ارسال مستقیم', label: 'روش ارسال', icon: Truck, permissions: ['orders.manage'] },
  ] },
  { id: 'catalog', label: 'کالاها', icon: Package, items: [
    { id: 'products', keywords: 'تنوع‌ها ثبت کالا محصول پیشنهاد کالا افزودن محصول پیشنهاد محصول بارکد واریانت بازبینی قیمت پیشنهادی شما', label: 'کالاهای من', icon: Package, permissions: ['products.manage'] },
  ] },
  { id: 'stock', label: 'انبار و محموله', icon: Warehouse, items: [
    { id: 'inventory', keywords: 'تعداد انبار موجودی کالاها محصول', label: 'موجودی', icon: Boxes, permissions: ['inventory.manage'] },
    { id: 'inbound', keywords: 'محموله کارتن چاپ لیبل برچسب بسته بندی ارسال کالا', label: 'ارسال به انبار', icon: PackagePlus, permissions: ['inventory.manage'] },
    { id: 'my-warehouses', keywords: 'انبار مبدا آدرس نشانی انبار', label: 'انبارهای من', icon: Warehouse, permissions: ['inventory.manage'] },
    { id: 'discrepancies', label: 'مغایرت‌های تحویل انبار', icon: AlertTriangle, permissions: ['inventory.manage'] },
  ] },
  { id: 'money', label: 'مالی', icon: Receipt, items: [
    { id: 'settlement', keywords: 'تسویه حساب کیف پول شبا برداشت درآمد حساب بانکی', label: 'درآمد من', icon: Receipt, permissions: ['finance.manage'] },
  ] },
  { id: 'account', label: 'حساب و پشتیبانی', icon: User, items: [
    { id: 'support', keywords: 'تیکت راهنما', label: 'پشتیبانی', icon: CircleHelp, permissions: [] },
    { id: 'profile', keywords: 'پروفایل مشخصات شرکت تنظیمات حساب', label: 'حساب و همکاران', icon: User, permissions: ['supplier.manage'] },
    { id: 'team', keywords: 'کارمند دسترسی نقش مجوز', label: 'همکاران من', icon: Users, permissions: ['supplier.manage'] },
    { id: 'contract', label: 'قرارداد من', icon: FileText, permissions: ['supplier.manage'] },
  ] },
] as const;

type SupplierNavItem = (typeof groups)[number]['items'][number];
export type SupplierSection = SupplierNavItem['id'];

export function getSupplierNavigation(permissions: readonly string[]) {
  const isManager = permissions.includes('supplier.manage');
  return groups.map(({ items, ...group }) => ({
    ...group,
    items: (items as readonly SupplierNavItem[]).filter(item => isManager ||
      (item.id === 'support' ? permissions.length > 0 : item.permissions.some(permission => permissions.includes(permission))),
    ),
  })).filter(group => group.items.length);
}

type SupplierGroups = ReturnType<typeof getSupplierNavigation>;
type Access = {
  groups: SupplierGroups;
  current?: SupplierSection;
  href: (tab: SupplierSection) => string;
  navigate: (tab: SupplierSection) => void;
};

export function supplierMobileGroups(groups: SupplierGroups) {
  // Only merge families when both are available to this team member.
  const catalog = groups.find(group => group.id === 'catalog');
  const stock = groups.find(group => group.id === 'stock');
  const account = groups.find(group => group.id === 'account');
  const money = groups.find(group => group.id === 'money');
  return groups.filter(group => !(catalog && group === stock) && !(account && group === money)).map(group => {
    if (group === catalog && stock) return { ...catalog, label: 'کالاها و انبار', items: [...catalog.items, ...stock.items] };
    if (group === account && money) return { ...account, label: 'مالی، حساب و پشتیبانی', items: [...money.items, ...account.items] };
    return group;
  });
}

// Keep the primary tasks one click away while retaining every permitted section and its search aliases.
export function supplierDesktopGroups(groups: SupplierGroups) {
  const primary: SupplierSection[] = ['overview', 'products', 'inventory', 'orders', 'shipping-methods', 'settlement', 'analytics', 'support', 'profile'];
  const entries = groups.flatMap(group => group.items.map(item => ({
    ...item, keywords: group.label + ' ' + ('keywords' in item ? item.keywords : ''),
  })));
  return [...primary, ...entries.map(row => row.id).filter(id => !primary.includes(id))].flatMap(id => {
    const item = entries.find(entry => entry.id === id);
    return item ? [{ ...item, items: [item] }] : [];
  });
}

const destinations: readonly [SupplierSection, string, SupplierSection[]][] = [
  ['overview', 'خانه', ['overview', 'analytics', 'demand-insight']],
  ['products', 'کالاها', ['products']],
  ['orders', 'سفارش‌ها', ['orders', 'customer-returns']],
  ['settlement', 'درآمد', ['settlement']],
  ['shipping-methods', 'روش ارسال', ['shipping-methods']],
  ['inventory', 'انبار', ['inventory', 'inbound', 'discrepancies', 'my-warehouses']],
  ['ads', 'تبلیغات', ['ads']],
  ['support', 'پشتیبانی', ['support']],
];

export function SupplierDock({ groups, current, navigate, href, openMenu }: Access & { openMenu: () => void }) {
  const allowed = groups.flatMap(group => group.items);
  const links = destinations.flatMap(([id, label, family]) => {
    const item = allowed.find(link => link.id === id);
    return item ? [{ ...item, family, label }] : [];
  }).slice(0, 4);
  if (!links.length) return null;
  return <nav aria-label="دسترسی سریع پنل" className="merchant-dock supply-dock lg:hidden">
    {links.map(({ id, label, icon: Icon, family }) =>
      <a key={id} href={href(id)} aria-current={current === id ? 'page' : undefined}
        data-active={current && family.includes(current) || undefined}
        onClick={event => {
          if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          event.preventDefault();
          navigate(id);
        }}>
        <Icon size={20} strokeWidth={1.5} aria-hidden />{label}
      </a>)}
    <button type="button" aria-haspopup="dialog" onClick={openMenu}
      data-active={current && !links.some(link => link.family.includes(current)) || undefined}>
      <Ellipsis size={20} aria-hidden />بیشتر
    </button>
  </nav>;
}

const related: readonly (readonly (readonly [SupplierSection, string])[])[] = [
  [['orders', 'سفارش‌ها'], ['customer-returns', 'مرجوعی‌ها']],
  [['inventory', 'موجودی'], ['inbound', 'محموله'], ['my-warehouses', 'انبارها'], ['discrepancies', 'مغایرت‌ها']],
  [['analytics', 'فروش'], ['demand-insight', 'تقاضا'], ['ads', 'تبلیغات']],
  [['profile', 'مشخصات'], ['team', 'همکاران'], ['contract', 'قرارداد']],
];

export function supplierRelatedSections(groups: SupplierGroups, current?: SupplierSection) {
  const allowed = groups.flatMap(group => group.items);
  return related.find(list => list.some(([id]) => id === current))
    ?.filter(([id]) => allowed.some(item => item.id === id)) ?? [];
}
