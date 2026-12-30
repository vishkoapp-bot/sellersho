import { OfficeFacts, OfficeList } from './OfficeList';
import { useAdminListSearch } from './useAdminListSearch';
import React, { useState, useEffect, useCallback } from 'react';
import {
  adminApi,
  AdminReviewRow,
  AdminStaffDto,
  CallbackRetryDto,
} from '../../services/adminApi';
import { apiRequest } from '../../services/apiClient';
import { useCursorList } from '../common/useCursorList';
import { toPersianDigits } from '../../utils/formatters';
import { Store as StoreIcon, ArrowUpLeft, Search, RefreshCw, Users } from 'lucide-react';
import { ReviewModeration } from '../reviews/ReviewModeration';
import { AdminStoreProfileDialog, type StoreDirectoryRow } from './AdminStoreProfileDialog';
import { AdminRegistrationStats } from './AdminRegistrationStats';
export { AdminHomepageSectionsListView, AdminHomepageTab } from './AdminHomepageTab';
export { AdminSupportReturnsTab } from './AdminReturnsTab';

// FIX 17: admin tabs added to reach live's 30-item structure.
// The review queue has its own moderation actions. The legacy list helpers
// remain available to read-only consumers of earlier response shapes.

export const AdminPlaceholderTab: React.FC<{ title: string; description?: string }> = ({ title, description }) => (
  <div className="space-y-3">
    <div className="bg-white rounded-2xl border border-slate-200 p-4">
      <h3 className="text-xs font-bold text-slate-800">{title}</h3>
      <p className="text-[11px] text-slate-500 mt-1">
        {description || 'این بخش هنوز پیاده‌سازی نشده است.'}
      </p>
    </div>
  </div>
);

const pick = (item: any, keys: string[]): string => {
  for (const k of keys) {
    const v = item?.[k];
    if (v !== undefined && v !== null && v !== '') return String(v);
  }
  return '—';
};

const formatDate = (value: any): string => {
  if (value === undefined || value === null || value === '') return '—';
  const d = new Date(String(value));
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('fa-IR');
};

// Shared read-only list shell: header + loading / error states.
// The list view passed as children owns its own empty state.
const AdminListShell: React.FC<{
  title: string;
  icon: React.ReactNode;
  loading?: boolean;
  loadError?: string | null;
  onRetry?: () => void;
  children: React.ReactNode;
}> = ({ title, icon, loading = false, loadError = null, onRetry, children }) => (
  <div className="space-y-3">
    <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center gap-2">
      {icon}
      <h3 className="text-sm font-bold text-slate-800">{title}</h3>
    </div>
    {loading && <p role="status" className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">در حال بارگذاری…</p>}
    {loadError && (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
        <p role="alert" className="[overflow-wrap:anywhere]">{loadError}</p>
        {onRetry && <button type="button" onClick={onRetry} className="mt-2 min-h-11 rounded-lg border border-rose-300 px-3 font-bold focus-visible:outline-2 focus-visible:outline-rose-700">تلاش دوباره</button>}
      </div>
    )}
    {!loading && !loadError && children}
  </div>
);

function useAdminRead<T>(fetcher: () => Promise<T>, errorText: string) {
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let mounted = true;
    void fetcher()
      .then(result => { if (mounted) setData(result); })
      .catch((err: unknown) => { if (mounted) setLoadError(err instanceof Error ? err.message : errorText); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [attempt, errorText, fetcher]);
  return {
    data,
    loading,
    loadError,
    onRetry: () => {
      setLoadError(null);
      setLoading(true);
      setAttempt(value => value + 1);
    },
  };
}

function useAdminList<T>(fetcher: () => Promise<T[]>, errorText: string) {
  const { data, ...state } = useAdminRead(fetcher, errorText);
  return { items: Array.isArray(data) ? data : [], ...state };
}

const iconCls = 'w-4 h-4 text-slate-500';
const rowCls = 'space-y-1 rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-600 [overflow-wrap:anywhere]';
const rowHeaderCls = 'flex flex-wrap items-start justify-between gap-x-3 gap-y-1';
const rowTitleCls = 'min-w-0 font-bold text-slate-900';
const badgeCls = 'max-w-full rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold leading-5 text-slate-700';
const emptyCls = 'rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600';

const storeStatuses: Record<string, { label: string; color: string }> = {
  active: { label: 'فعال', color: 'bg-emerald-50 text-emerald-800' },
  pending: { label: 'در انتظار تأیید', color: 'bg-amber-50 text-amber-900' },
  suspended: { label: 'تعلیق‌شده', color: 'bg-rose-50 text-rose-800' },
  rejected: { label: 'ردشده', color: 'bg-rose-50 text-rose-800' },
};
export const AdminStoresListView: React.FC<{ stores: StoreDirectoryRow[]; onProfile?: (store: StoreDirectoryRow) => void }> = ({ stores, onProfile }) => (
  <>
    {stores.length === 0 && <div className={emptyCls}>فروشگاهی ثبت نشده است.</div>}
    {stores.length > 0 && <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
      {stores.map(store => {
        const status = storeStatuses[store.status ?? ''];
        return <li key={store.id} data-office-row={store.id} className="admin-store-row grid min-w-0 gap-2 px-3 py-3 text-sm leading-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="font-bold text-slate-900 [overflow-wrap:anywhere]">{store.name}</h4>
              <span className={'rounded-md px-2 py-0.5 text-xs font-bold leading-5 ' + (status?.color ?? 'bg-slate-100 text-slate-700')}>{status?.label ?? 'نامشخص'}</span>
            </div>
            <p className="text-xs text-slate-600 [overflow-wrap:anywhere]">{store.ownerType === 'central' && <span>فروشگاه پلتفرم · </span>}<bdi dir="ltr">{store.slug}</bdi></p>
          </div>
          <dl className="flex min-w-0 flex-wrap gap-x-4 text-xs text-slate-600 [overflow-wrap:anywhere]">
            <div><dt className="inline">مالک </dt><dd className="inline font-semibold text-slate-800">{store.ownerName || 'ثبت نشده'}</dd></div>
            {store.createdAt && <div><dt className="inline">تاریخ ثبت </dt><dd className="inline font-semibold text-slate-800">{formatDate(store.createdAt)}</dd></div>}
          </dl>
          <div className="flex flex-wrap items-center gap-1.5">
            {store.ownerType === 'dropshipper' && onProfile && <button type="button" onClick={() => onProfile(store)}
              aria-label={`مشاهده پرونده ${store.name}`} className="min-h-11 rounded-lg bg-brand-soft px-2.5 text-xs font-bold text-brand-deep hover:bg-brand-border">
              مشاهده پرونده
            </button>}
            {store.status === 'active' && <a href={store.ownerType === 'central' ? '/' : `/store/${encodeURIComponent(store.slug)}`}
              target="_blank" rel="noopener noreferrer" aria-label={`مشاهده ویترین ${store.name} در تب جدید`}
              className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold text-brand-deep hover:bg-brand-bg">
              مشاهده ویترین <ArrowUpLeft size={15} aria-hidden="true" />
            </a>}
          </div>
        </li>;
      })}
    </ul>}
  </>
);

export function AdminStoreDirectory({ dropshippersOnly = false, enabled = true }: { dropshippersOnly?: boolean; enabled?: boolean }) {
  const [target, setTarget] = useState(() => typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('store'));
  const [input, setInput] = useState(target ?? '');
  const [search, setSearch] = useState(target ?? '');
  const [status, setStatus] = useState('');
  const [selectedStore, setSelectedStore] = useState<StoreDirectoryRow>();
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 250);
    return () => clearTimeout(timer);
  }, [input]);
  const fetchPage = useCallback(async (cursor: string, signal: AbortSignal) => {
    if (!enabled) return { items: [], nextCursor: '' };
    const query = new URLSearchParams({ limit: '30' });
    if (dropshippersOnly) query.set('ownerType', 'dropshipper');
    if (search) query.set('q', search);
    if (status) query.set('status', status);
    if (cursor) query.set('cursor', cursor);
    const page = await apiRequest<{ items: StoreDirectoryRow[]; nextCursor?: string }>(`/admin/stores?${query}`, { auth: true, signal });
    if (!Array.isArray(page?.items)) throw new Error('پاسخ فهرست فروشگاه‌ها کامل نیست.');
    return { items: page.items, nextCursor: page.nextCursor ?? '' };
  }, [dropshippersOnly, enabled, search, status]);
  const list = useCursorList(fetchPage, 'فهرست ویترین‌ها دریافت نشد.');
  useEffect(() => {
    const row = target && list.items.find(item => item.slug === target);
    if (row) { setSelectedStore(row); setTarget(null); }
  }, [target, list.items]);
  const control = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-base text-slate-900 sm:text-sm';
  const button = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg disabled:opacity-50';
  if (!enabled) return null;
  return <section aria-labelledby="store-management-heading" className="space-y-2.5">
    <OfficeList rows={list.items} render={store => <>
      <OfficeFacts title={store.name} rows={[
        ['مالک', store.ownerName || '—'], ['نشانی', <bdi dir="ltr">{store.slug}</bdi>],
        ['وضعیت', storeStatuses[store.status ?? '']?.label ?? 'نامشخص'],
        ['تاریخ ثبت', store.createdAt ? formatDate(store.createdAt) : '—'],
      ]} />
      {store.ownerType === 'dropshipper' && <button type="button" className="office-cta" onClick={() => setSelectedStore(store)}>مشاهدهٔ پرونده</button>}
    </>}>
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h3 id="store-management-heading" className="flex items-center gap-2 text-sm font-extrabold text-slate-900"><StoreIcon size={17} aria-hidden="true" />ویترین‌های ثبت‌شده</h3>
        <button type="button" className={button} disabled={list.pending} onClick={list.refresh}><RefreshCw size={14} aria-hidden="true" /> به‌روزرسانی</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,12rem)]">
        <label className="block min-w-0 space-y-1 text-xs font-bold text-slate-700">جست‌وجو
          <span className="relative block">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2" />
            <input type="search" aria-label="جست‌وجوی نام، نامک یا مالک ویترین" placeholder="نام، نامک یا مالک" value={input} maxLength={100}
              onChange={event => setInput(event.target.value)} className={control + ' ps-8'} />
          </span>
        </label>
        <label className="block space-y-1 text-xs font-bold text-slate-700">وضعیت
          <select value={status} onChange={event => setStatus(event.target.value)} className={control}>
            <option value="">همهٔ وضعیت‌ها</option>
            {Object.entries(storeStatuses).map(([value, meta]) => <option key={value} value={value}>{meta.label}</option>)}
          </select>
        </label>
      </div>
    </div>
    {list.loading && <p role="status" className={emptyCls}>در حال دریافت ویترین‌ها…</p>}
    {list.error && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-900">
      <p role="alert" className="[overflow-wrap:anywhere]">{list.error}</p><button type="button" className={button} onClick={list.retry}>تلاش دوباره</button>
    </div>}
    {list.items.length > 0 && <>
      <p role="status" className="px-1 text-xs text-slate-600">{toPersianDigits(list.items.length)} ویترین در فهرست</p>
      <AdminStoresListView stores={list.items} onProfile={setSelectedStore} />
      {list.loadMore && !list.error && <button type="button" className={button} onClick={list.loadMore} disabled={list.pending}>{list.pending ? 'در حال دریافت…' : 'نمایش ویترین‌های بیشتر'}</button>}
    </>}
    {!list.loading && !list.error && list.items.length === 0 && <p className={emptyCls}>{search || status ? 'ویترینی با این فیلترها پیدا نشد.' : 'فروشگاهی ثبت نشده است.'}</p>}
    </OfficeList>
    <AdminRegistrationStats />
    {selectedStore && <AdminStoreProfileDialog key={selectedStore.id} store={selectedStore} onClose={() => setSelectedStore(undefined)} />}
  </section>;
}

export { AdminBannersTab, AdminBannersListView } from './AdminBannersTab';

export { AdminSiteContentTab, AdminSiteContentListView, flattenSiteContent } from './AdminSiteContentTab';

// --- finance-callback-retries: GET /admin/callback-retries -> {retries}
// Read-only on purpose: no manual "retry now" button — replaying a
// gateway callback can double-post a payment outcome.
export const AdminCallbackRetriesListView: React.FC<{ retries: CallbackRetryDto[] }> = ({ retries }) => (
  <>
    {retries.length === 0 && <div className={emptyCls}>پرداخت ناموفقی ثبت نشده است.</div>}
    {retries.map((r) => (
      <div key={r.id} className={rowCls}>
        <div className={rowHeaderCls}>
          <bdi className={rowTitleCls}>{r.orderNumber || r.pspReference}</bdi>
          <span className={badgeCls}>{r.status}</span>
        </div>
        <p>تلاش‌ها: {r.attemptCount} از {r.maxAttempts} • رویداد: {r.eventStatus || '—'}</p>
        <p>آخرین خطا: <bdi>{r.lastError || '—'}</bdi></p>
        <p>تاریخ: {formatDate(r.createdAt)}</p>
      </div>
    ))}
  </>
);

export const AdminCallbackRetriesTab: React.FC = () => {
  const { items, ...state } = useAdminList<CallbackRetryDto>(
    adminApi.getAdminCallbackRetries, 'خطا در دریافت پرداخت‌های ناموفق');
  const { results, search } = useAdminListSearch(items, 'شماره سفارش یا شناسهٔ پرداخت',
    item => item.orderNumber || item.pspReference || '');
  return (
    <AdminListShell title="پرداخت‌های ناموفق" icon={<RefreshCw className={iconCls} strokeWidth={1.5} />} {...state}>
      <OfficeList rows={results} render={row => <OfficeFacts title={row.orderNumber || row.pspReference} rows={[
        ['شناسهٔ پرداخت', <bdi>{row.pspReference}</bdi>], ['وضعیت', row.status],
        ['تلاش‌ها', toPersianDigits(row.attemptCount) + ' از ' + toPersianDigits(row.maxAttempts)],
        ['آخرین خطا', row.lastError || '—'], ['تاریخ', formatDate(row.createdAt)],
      ]} />}>
        {search}
        {(!items.length || results.length > 0) && <AdminCallbackRetriesListView retries={results} />}
      </OfficeList>
    </AdminListShell>
  );
};
// Compatibility view for the original snake_case review records.
export const AdminReviewsListView: React.FC<{ reviews: AdminReviewRow[] }> = ({ reviews }) => (
  <>
    {reviews.length === 0 && <div className={emptyCls}>نظری ثبت نشده است.</div>}
    {reviews.map((r: any, i: number) => (
      <div key={pick(r, ['id']) + '-' + i} className={rowCls}>
        <div className={rowHeaderCls}>
          <span className={rowTitleCls}>{pick(r, ['displayName', 'customer_display_name', 'customer_name'])}</span>
          <span className={badgeCls}>{pick(r, ['status'])}</span>
        </div>
        <p>کالا: {pick(r, ['product_id', 'productId', 'product_title'])} • امتیاز: {pick(r, ['rating'])} از ۵</p>
        {r.title && <p className="font-bold text-slate-700">{r.title}</p>}
        {r.body && <p>{r.body}</p>}
        <p>تاریخ: {formatDate(pick(r, ['created_at', 'createdAt']))}</p>
      </div>
    ))}
  </>
);

export const AdminReviewsTab: React.FC = () => <ReviewModeration role="admin" />;

// --- staff: GET /admin/staff -> {success, staff}. The staff query
// scopes to staff roles and does NOT include super_admin itself
// (super_admin is not "staff") — kept as-is by design.
export const AdminStaffListView: React.FC<{ staff: AdminStaffDto[] }> = ({ staff }) => (
  <>
    {staff.length === 0 && <div className={emptyCls}>کارکنی ثبت نشده است.</div>}
    {staff.map((u) => (
      <div key={u.id} className={rowCls}>
        <div className={rowHeaderCls}>
          <span className={rowTitleCls}>{u.fullName}</span>
          <span className={badgeCls}>{u.isActive ? 'فعال' : 'غیرفعال'}</span>
        </div>
        <p><bdi dir="ltr">{u.mobile}</bdi></p>
        <p>نقش: {u.role} • تاریخ ثبت: {formatDate(u.createdAt)}</p>
      </div>
    ))}
  </>
);

export const AdminStaffTab: React.FC = () => {
  const { items, ...state } = useAdminList<AdminStaffDto>(
    adminApi.getAdminStaff, 'خطا در دریافت کارکنان');
  const { results, search } = useAdminListSearch(items, 'نام، شماره همراه یا نقش',
    item => [item.fullName, item.mobile, item.role].join(' '));
  return (
    <AdminListShell title="کارکنان انبار" icon={<Users className={iconCls} strokeWidth={1.5} />} {...state}>
      <OfficeList rows={results} render={row => <OfficeFacts title={row.fullName} rows={[
        ['نقش', row.role], ['وضعیت', row.isActive ? 'فعال' : 'غیرفعال'],
        ['شماره همراه', <bdi dir="ltr">{row.mobile}</bdi>], ['ثبت حساب', formatDate(row.createdAt)],
      ]} />}>
        {search}
        {(!items.length || results.length > 0) && <AdminStaffListView staff={results} />}
      </OfficeList>
    </AdminListShell>
  );
};
