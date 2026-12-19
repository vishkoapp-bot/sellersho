import { StoreTrustManager } from '../common/StoreTrustManager';
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { formatPrice, toPersianDigits } from '../../utils/formatters';
import { useCursorList } from '../common/useCursorList';
import { SupplierDialog } from '../supplier/SupplierDialog';
import { orderStatusLabel, paymentStatusLabel } from './AdminOrdersTab';

export type StoreDirectoryRow = { id: string; name: string; slug: string; ownerName: string; status?: string; ownerType: string; createdAt?: string };
type StoreProfile = StoreDirectoryRow & {
  accountName: string; accountMobile: string; accountEmail: string; accountActive: boolean | null;
  ownerPhone: string; description: string; customDomain: string; plan: string; planExpiresAt: string | null;
  contractVersion: number; margin: number; marginOverride: number | null; marginLocked: boolean;
  rejectionReason: string; productCount: number; orderCount: number; domains: { name: string; status: string }[];
};
type Activity = { id: string; title: string; status: string; paymentStatus?: string; amount: number; createdAt: string };

const sections = { overview: 'مشخصات', products: 'کالاها', orders: 'سفارش‌ها' } as const;
const statusNames: Record<string, string> = { active: 'فعال', pending: 'در انتظار تأیید', suspended: 'تعلیق‌شده', rejected: 'ردشده' };
const planNames: Record<string, string> = { base: 'پایه', bronze: 'برنز', silver: 'نقره‌ای', gold: 'طلایی', platinum: 'پلاتینیوم', trial: 'آزمایشی', standard: 'استاندارد', pro: 'حرفه‌ای', vip: 'ویژه' };
const domainNames: Record<string, string> = { active: 'فعال', pending_dns: 'در انتظار تأیید دامنه', disabled: 'غیرفعال' };
const dates = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeZone: 'Asia/Tehran' });
const formatDate = (date?: string | null) => {
  const timestamp = date ? Date.parse(date) : NaN;
  return Number.isFinite(timestamp) ? dates.format(timestamp) : 'ثبت نشده';
};
const button = 'inline-flex min-h-11 items-center rounded-lg border border-brand-border bg-white px-2.5 text-xs font-bold text-brand-deep hover:bg-brand-soft disabled:opacity-50';

function ProfileBlock({ title, items }: { title: string; items: [string, ReactNode][] }) {
  return <section className="min-w-0 overflow-hidden rounded-lg border border-brand-border bg-white">
    <h4 className="border-b border-brand-border bg-brand-soft px-3 py-2 text-sm font-bold">{title}</h4>
    <dl className="divide-y divide-brand-border px-3 text-xs">
      {items.map(([label, value]) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-baseline gap-2 py-2 leading-5">
        <dt className="text-slate-600 [overflow-wrap:anywhere]"><bdi>{label}</bdi></dt><dd className="text-end font-semibold [overflow-wrap:anywhere]">{value || 'ثبت نشده'}</dd>
      </div>)}
    </dl>
  </section>;
}

function StoreActivity({ endpoint, section }: { endpoint: string; section: 'products' | 'orders' }) {
  const fetchPage = useCallback(async (cursor: string, signal: AbortSignal) => {
    const query = new URLSearchParams({ section, limit: '15' });
    if (cursor) query.set('cursor', cursor);
    const result = await apiRequest<{ items: Activity[]; nextCursor?: string }>(`${endpoint}?${query}`, { auth: true, signal });
    if (!Array.isArray(result?.items)) throw new Error('پاسخ فهرست کامل نیست.');
    return { items: result.items, nextCursor: result.nextCursor ?? '' };
  }, [endpoint, section]);
  const list = useCursorList(fetchPage, 'دریافت فهرست انجام نشد.');
  const orders = section === 'orders';
  return <div className="space-y-2">
    {list.loading && <p role="status" className="text-sm text-slate-600">در حال دریافت فهرست…</p>}
    {list.error && <div role="alert" className="space-y-2 text-sm text-rose-800"><p>{list.error}</p><button type="button" className={button} onClick={list.retry}>تلاش دوباره</button></div>}
    {list.items.length > 0 && <ul className="divide-y divide-brand-border rounded-lg border border-brand-border bg-white">
      {list.items.map(item => <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
        <strong className="[overflow-wrap:anywhere]">{orders ? <bdi>{item.title}</bdi> : item.title}</strong>
        <span className="flex flex-wrap gap-x-2 text-xs leading-5 text-slate-600">
          {orders ? <>{orderStatusLabel(item.status)} · {paymentStatusLabel(item.paymentStatus ?? '')} · {formatPrice(item.amount)} تومان · {formatDate(item.createdAt)}</> : item.status === 'active' ? 'فعال در کاتالوگ' : 'غیرفعال در کاتالوگ'}
        </span>
      </li>)}
    </ul>}
    {!list.loading && !list.error && list.items.length === 0 && <p className="text-sm text-slate-600">{orders ? 'این ویترین هنوز سفارشی ندارد.' : 'کالایی به این ویترین اضافه نشده است.'}</p>}
    {list.loadMore && !list.error && <button type="button" className={button} disabled={list.pending} onClick={list.loadMore}>نمایش بیشتر</button>}
  </div>;
}

export function AdminStoreProfileDialog({ store, onClose }: { store: StoreDirectoryRow; onClose: () => void }) {
  const titleId = useId();
  const [section, setSection] = useState<keyof typeof sections>('overview');
  const [profile, setProfile] = useState<StoreProfile>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const endpoint = `/admin/stores/${encodeURIComponent(store.id)}/profile`;
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<StoreProfile>(endpoint, { auth: true, signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setProfile(data);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [endpoint, attempt]);
  return <SupplierDialog wide surface="brand" titleId={titleId} onDismiss={onClose} header={<div className="shrink-0 border-b border-brand-border bg-white px-3 pt-1.5 sm:px-4">
    <div className="flex items-center justify-between gap-2">
      <h3 id={titleId} className="min-w-0 py-2 font-extrabold [overflow-wrap:anywhere]"><span className="me-2 text-xs font-medium text-slate-600">پروندهٔ دراپ‌شیپر</span>{store.name}</h3>
      <button type="button" aria-label="بستن پروندهٔ دراپ‌شیپر" className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-700 hover:bg-brand-soft" onClick={onClose}><X size={19} aria-hidden="true" /></button>
    </div>
    {profile && <nav aria-label="بخش‌های پروندهٔ دراپ‌شیپر" className="flex gap-1">
      {(Object.keys(sections) as (keyof typeof sections)[]).map(key => <button key={key} type="button" aria-pressed={section === key} onClick={() => setSection(key)}
        className={`min-h-11 flex-1 border-b-2 px-1 text-xs font-bold focus-visible:-outline-offset-2 sm:flex-none sm:px-3 ${key === section ? 'border-brand text-brand-deep' : 'border-transparent text-slate-600 hover:bg-brand-bg'}`}>
        {sections[key]}{key !== 'overview' && <span className="ms-1 font-normal">{toPersianDigits(key === 'products' ? profile.productCount : profile.orderCount)}</span>}
      </button>)}
    </nav>}
  </div>}>
    {error ? <div role="alert" className="space-y-2 text-sm text-rose-800"><p>پرونده دریافت نشد.</p><button type="button" className={button} onClick={() => { setError(false); setAttempt(value => value + 1); }}>تلاش دوباره</button></div>
      : !profile ? <p role="status" className="text-sm text-slate-600">در حال دریافت پرونده…</p>
      : section !== 'overview' ? <StoreActivity key={section} endpoint={endpoint} section={section} />
      : <div className="grid gap-2 sm:grid-cols-2">
        <ProfileBlock title="مالک و حساب کاربری" items={[
          ['نام مالک ثبت‌شده', profile.ownerName], ['نام حساب', profile.accountName],
          ['موبایل ورود', profile.accountMobile && <bdi>{toPersianDigits(profile.accountMobile)}</bdi>],
          ['شمارهٔ تماس ویترین', profile.ownerPhone && <bdi>{toPersianDigits(profile.ownerPhone)}</bdi>],
          ['ایمیل حساب', profile.accountEmail && <bdi>{profile.accountEmail}</bdi>],
          ['وضعیت حساب', profile.accountActive === null ? 'بدون حساب متصل' : profile.accountActive ? 'فعال' : 'غیرفعال'],
        ]} />
        <ProfileBlock title="ویترین و قرارداد" items={[
          ['وضعیت ویترین', statusNames[profile.status ?? ''] ?? 'نامشخص'], ['شناسهٔ ویترین', <bdi>{profile.id}</bdi>],
          ['نامک', <bdi>{profile.slug}</bdi>], ['تاریخ ثبت', formatDate(profile.createdAt)],
          ['طرح', planNames[profile.plan] ?? 'نامشخص'], ['پایان طرح', formatDate(profile.planExpiresAt)],
          ['نسخهٔ قرارداد ثبت‌شده', profile.contractVersion ? toPersianDigits(profile.contractVersion) : 'ثبت نشده'],
          ['حاشیه سود پایه', `${toPersianDigits(profile.margin)}٪`],
          ...(profile.marginOverride !== null ? [['حاشیه سود تعیین‌شده', `${toPersianDigits(profile.marginOverride)}٪`] as [string, string]] : []),
          ['قفل حاشیه سود', profile.marginLocked ? 'فعال' : 'غیرفعال'],
        ]} />
        <ProfileBlock title="دامنه‌ها" items={[
          ...(profile.customDomain ? [['دامنهٔ اصلی ویترین', <bdi>{profile.customDomain}</bdi>] as [string, ReactNode]] : []),
          ...(!profile.domains.length && !profile.customDomain ? [['دامنهٔ اختصاصی', 'ثبت نشده'] as [string, string]] : []),
          ...profile.domains.filter(({ name }) => name !== profile.customDomain)
            .map(({ name, status }): [string, string] => [name, domainNames[status] ?? 'نامشخص']),
        ]} />
        {(profile.description || profile.rejectionReason) && <ProfileBlock title="توضیحات" items={[
          ...(profile.description ? [['توضیح ویترین', profile.description] as [string, string]] : []),
          ...(profile.rejectionReason ? [['دلیل رد', profile.rejectionReason] as [string, string]] : []),
        ]} />}
        <div className="min-w-0 sm:col-span-2"><StoreTrustManager key={profile.id} role="admin" storeId={profile.id} /></div>
      </div>}
  </SupplierDialog>;
}
