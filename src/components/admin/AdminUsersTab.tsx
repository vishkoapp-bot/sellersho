import { OfficeFacts, OfficeList } from './OfficeList';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpLeft, ChevronLeft, Search, Users } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { toPersianDigits } from '../../utils/formatters';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { SupplierEmptyState, SupplierResourceState } from '../supplier/SupplierResourceState';
import { AdminRegistrationStats } from './AdminRegistrationStats';

interface DirectoryUser {
  id: string;
  fullName: string;
  mobile: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  capabilities: string[];
}

interface DirectoryPage {
  items: DirectoryUser[];
  total?: number;
  nextCursor?: string;
}

interface Registration {
  name: string;
  status: string;
  createdAt: string;
  contractVersion: number;
}

interface DirectoryProfile extends DirectoryUser {
  email: string;
  username: string;
  memberships: { capability: string; status: string; source: string; grantedAt: string }[];
  stores: (Registration & { id: string; slug: string; ownerName: string; ownerPhone: string; description: string; plan: string; productCount: number })[];
  suppliers: (Registration & { id: string; city: string; description: string; productCount: number; directShipping: boolean })[];
}

const path = '/admin/user-directory';
const roles: Record<string, string> = {
  customer: 'مشتری', seller: 'دراپ‌شیپر', supplier: 'تأمین‌کننده', super_admin: 'سوپرادمین',
  admin: 'مدیر', warehouse_staff: 'کارمند انبار', finance_specialist: 'کارشناس مالی', finance: 'مالی',
  support_specialist: 'کارشناس پشتیبانی', logistics_specialist: 'کارشناس لجستیک',
};
const statuses: Record<string, string> = {
  active: 'فعال', pending: 'در انتظار', revoked: 'لغوشده', pending_approval: 'در انتظار تأیید',
  approved: 'تأییدشده', suspended: 'تعلیق‌شده', rejected: 'ردشده', inactive: 'غیرفعال',
};
const plans: Record<string, string> = { trial: 'آزمایشی', base: 'پایه', bronze: 'برنز', silver: 'نقره‌ای', gold: 'طلایی', platinum: 'پلاتینیوم', standard: 'استاندارد', pro: 'حرفه‌ای', vip: 'ویژه' };
const sources: Record<string, string> = {
  legacy_role: 'نقش قبلی حساب', legacy_role_alias: 'نقش قبلی حساب', store_ownership: 'ثبت ویترین',
  supplier_ownership: 'مالکیت پروندهٔ تأمین', supplier_registration: 'ثبت‌نام تأمین‌کننده',
  manual: 'تخصیص دسترسی', supplier_membership: 'عضویت در تیم تأمین',
  otp_customer_login: 'ورود مشتری با کد پیامکی', otp_verified_super_admin: 'ورود مدیر با کد پیامکی',
};
const button = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-brand-border bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50';
const field = 'mt-1 min-h-11 w-full rounded-xl border border-brand-border bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-brand';
const date = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium' });
const roleLabel = (role: string) => roles[role] ?? 'نقش دیگر';
const displayName = (name: string) => name.trim() && name.trim() !== 'کاربر جدید' ? name.trim() : 'نام ثبت نشده';
const ltr = (value: string) => value ? <bdi dir="ltr">{value}</bdi> : undefined;
const errorText = (error: unknown) => error instanceof Error ? error.message : 'دریافت اطلاعات انجام نشد.';

function AccountStatus({ active }: { active: boolean }) {
  return <span className={`shrink-0 rounded-md px-2 py-1 text-xs font-bold ${active ? 'bg-brand-soft text-brand-deep' : 'bg-slate-100 text-slate-700'}`}>{active ? 'فعال' : 'غیرفعال'}</span>;
}

function Definition({ label, children }: { label: string; children?: ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs text-slate-600">{label}</dt><dd className="mt-0.5 min-w-0 break-words text-sm font-bold [overflow-wrap:anywhere]">{children || 'ثبت نشده'}</dd></div>;
}

function RegistrationSummary({ registration }: { registration: Registration }) {
  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <strong className="min-w-0 break-words">{registration.name}</strong>
      <span className="text-xs text-slate-600">{statuses[registration.status] ?? 'وضعیت ثبت‌شده'}</span>
    </div>
    <dl className="mt-2 grid grid-cols-2 gap-3">
      <Definition label="تاریخ ثبت">{date.format(new Date(registration.createdAt))}</Definition>
      <Definition label="نسخهٔ ثبت‌شدهٔ قرارداد">{registration.contractVersion > 0 ? toPersianDigits(registration.contractVersion) : undefined}</Definition>
    </dl>
  </>;
}

function ProfileDialog({ user, onClose }: { user: DirectoryUser; onClose: () => void }) {
  const [profile, setProfile] = useState<DirectoryProfile | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setError('');
    void apiRequest<DirectoryProfile>(`${path}/${encodeURIComponent(user.id)}`, { auth: true, signal: request.signal })
      .then(result => { if (!request.signal.aborted) setProfile(result); })
      .catch(cause => { if (!request.signal.aborted) setError(errorText(cause)); });
    return () => request.abort();
  }, [user.id, attempt]);

  return <SupplierDialog wide titleId="admin-user-profile-title" onDismiss={onClose} header={
    <div className="shrink-0 px-3 pt-3 sm:px-4">
      <SupplierDialogHeading id="admin-user-profile-title" title="پروندهٔ کاربر" detail={displayName(profile?.fullName ?? user.fullName)} onClose={onClose} />
    </div>
  }>
    <SupplierResourceState loading={!profile && !error} error={error} retry={() => setAttempt(value => value + 1)} />
    {profile && <div className="space-y-4 pb-2">
      <section aria-label="اطلاعات حساب" className="panel-surface p-3">
        <div className="mb-3 flex items-center justify-between gap-2"><h4 className="text-sm font-extrabold">اطلاعات حساب</h4><AccountStatus active={profile.isActive} /></div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Definition label="شمارهٔ موبایل">{ltr(toPersianDigits(profile.mobile))}</Definition>
          <Definition label="تاریخ ایجاد حساب">{date.format(new Date(profile.createdAt))}</Definition>
          <Definition label="ایمیل">{ltr(profile.email)}</Definition>
          <Definition label="نام کاربری">{ltr(profile.username)}</Definition>
          <Definition label="نقش اصلی حساب">{roleLabel(profile.role)}</Definition>
          <Definition label="شناسهٔ کاربر">{ltr(profile.id)}</Definition>
        </dl>
      </section>
      <section aria-labelledby="admin-user-memberships-title">
        <h4 id="admin-user-memberships-title" className="mb-2 text-sm font-extrabold">دسترسی‌های ثبت‌شده</h4>
        {profile.memberships.length ? <ul className="panel-surface divide-y divide-brand-border">
          {profile.memberships.map(item => <li key={item.capability} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2">
            <div className="min-w-0"><strong className="text-sm">{roleLabel(item.capability)}</strong><p className="text-xs leading-5 text-slate-600">{sources[item.source] ?? 'دسترسی ثبت‌شده'} · {date.format(new Date(item.grantedAt))}</p></div>
            <span className="text-xs font-bold text-brand-deep">{statuses[item.status] ?? 'وضعیت ثبت‌شده'}</span>
          </li>)}
        </ul> : <p className="text-sm text-slate-600">دسترسی جداگانه‌ای برای این حساب ثبت نشده است.</p>}
      </section>
      <section aria-labelledby="admin-user-registrations-title" className="space-y-2">
        <h4 id="admin-user-registrations-title" className="text-sm font-extrabold">اطلاعات نقش‌ها</h4>
        {!profile.stores.length && !profile.suppliers.length && <p className="text-sm text-slate-600">هنوز پروندهٔ ویترین یا تأمین‌کننده‌ای برای این حساب ثبت نشده است.</p>}
        {profile.stores.map(store => <details key={store.id || store.slug} className="panel-surface group p-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-bold focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 break-words">ویترین دراپ‌شیپر · {store.name}</span><span className="shrink-0 text-xs text-brand-deep">{statuses[store.status] ?? 'وضعیت ثبت‌شده'} · <span className="group-open:hidden">نمایش جزئیات</span><span className="hidden group-open:inline">بستن جزئیات</span></span>
          </summary>
          <div className="space-y-3 border-t border-brand-border pt-3">
            <RegistrationSummary registration={store} />
            <dl className="grid grid-cols-2 gap-3">
              <Definition label="نامک ویترین">{ltr(store.slug)}</Definition><Definition label="نام مالک در ویترین">{store.ownerName.trim() || undefined}</Definition>
              <Definition label="شمارهٔ تماس ویترین">{ltr(toPersianDigits(store.ownerPhone || ''))}</Definition><Definition label="طرح ویترین">{plans[store.plan] ?? store.plan}</Definition>
              <Definition label="کالاهای ویترین">{store.productCount === undefined ? undefined : toPersianDigits(store.productCount)}</Definition>
              <Definition label="شناسهٔ ویترین">{ltr(store.id)}</Definition>
            </dl>
            {store.description && <p className="break-words text-sm leading-6 text-slate-700">{store.description}</p>}
            {store.status === 'active' && <a className={button} href={`/store/${encodeURIComponent(store.slug)}`} target="_blank" rel="noopener noreferrer">نمایش ویترین <ArrowUpLeft aria-hidden="true" className="size-4" /></a>}
          </div>
        </details>)}
        {profile.suppliers.map(supplier => <details key={supplier.id || supplier.name} className="panel-surface group p-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-bold focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 break-words">تأمین‌کننده · {supplier.name}</span><span className="shrink-0 text-xs text-brand-deep">{statuses[supplier.status] ?? 'وضعیت ثبت‌شده'} · <span className="group-open:hidden">نمایش جزئیات</span><span className="hidden group-open:inline">بستن جزئیات</span></span>
          </summary>
          <div className="space-y-3 border-t border-brand-border pt-3">
            <RegistrationSummary registration={supplier} />
            <dl className="grid grid-cols-2 gap-3"><Definition label="شهر انبار">{supplier.city.trim() || undefined}</Definition>
              <Definition label="کالاهای ثبت‌شده">{supplier.productCount === undefined ? undefined : toPersianDigits(supplier.productCount)}</Definition>
              <Definition label="ارسال مستقیم">{supplier.directShipping === undefined ? undefined : supplier.directShipping ? 'فعال' : 'غیرفعال'}</Definition>
              <Definition label="شناسهٔ تأمین‌کننده">{ltr(supplier.id)}</Definition>
            </dl>
            {supplier.description && <p className="break-words text-sm leading-6 text-slate-700">{supplier.description}</p>}
          </div>
        </details>)}
      </section>
    </div>}
  </SupplierDialog>;
}

export function AdminUsersTab() {
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState<DirectoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState<DirectoryUser | null>(null);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (cursor?: string) => {
    request.current?.abort();
    const current = new AbortController();
    request.current = current;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '25' });
      if (cursor) params.set('cursor', cursor);
      const result = await apiRequest<DirectoryPage>(`${path}?${params}`, {
        method: 'POST', auth: true, body: JSON.stringify({ search, role, status }), signal: current.signal,
      });
      if (current.signal.aborted) return;
      setPage(previous => cursor && previous ? { ...result, total: previous.total, items: [...previous.items, ...result.items] } : result);
    } catch (cause) {
      if (!current.signal.aborted) setError(errorText(cause));
    } finally {
      if (!current.signal.aborted) setLoading(false);
    }
  }, [search, role, status]);

  useEffect(() => {
    setPage(null);
    setError('');
    setLoading(true);
    const timer = window.setTimeout(() => { void load(); }, search ? 220 : 0);
    return () => { window.clearTimeout(timer); request.current?.abort(); };
  }, [load, search]);

  return <section aria-labelledby="admin-users-title" className="min-w-0 space-y-3">
    <OfficeList rows={page?.items ?? []} action="مشاهدهٔ حساب" open={setOpened}
      render={user => <OfficeFacts title={displayName(user.fullName)} rows={[
        ['نقش', roleLabel(user.role)], ['عضویت', date.format(new Date(user.createdAt))],
        ['شماره همراه', <bdi dir="ltr">{toPersianDigits(user.mobile)}</bdi>],
        ['وضعیت', <AccountStatus active={user.isActive} />],
      ]} />}>
    <AdminRegistrationStats />
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 id="admin-users-title" className="text-base font-extrabold text-slate-900">فهرست حساب‌های کاربری</h2>
      {page?.total !== undefined && <p role="status" className="text-sm text-slate-700">{toPersianDigits(page.total)} حساب{page.items.length < page.total && ` · ${toPersianDigits(page.items.length)} مورد نمایش داده شده`}</p>}
    </div>
    <div className="panel-surface grid min-w-0 grid-cols-2 gap-2 p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <label className="col-span-2 min-w-0 text-xs font-bold md:col-span-1">
        جست‌وجوی کاربر یا کسب‌وکار
        <span className="relative block"><Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 mt-0.5 size-4 -translate-y-1/2 text-brand-deep" />
          <input type="search" dir="auto" maxLength={160} value={search} onChange={event => setSearch(event.target.value)} placeholder="نام، موبایل، ایمیل، نام ویترین یا شرکت" className={`${field} pr-9 font-normal`} />
        </span>
      </label>
      <label className="min-w-0 text-xs font-bold">نقش حساب<select className={field} value={role} onChange={event => setRole(event.target.value)}><option value="">همهٔ نقش‌ها</option>{Object.entries(roles).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="min-w-0 text-xs font-bold">وضعیت<select className={field} value={status} onChange={event => setStatus(event.target.value)}><option value="">همهٔ وضعیت‌ها</option><option value="active">فعال</option><option value="inactive">غیرفعال</option></select></label>
    </div>
    {page?.items.length ? <ul aria-label="حساب‌های کاربری" className="panel-surface min-w-0 divide-y divide-brand-border overflow-hidden">
      {page.items.map(user => <li key={user.id} data-office-row={user.id}>
        <button type="button" className="flex w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-start hover:bg-brand-soft/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:gap-4 sm:px-4" onClick={() => setOpened(user)}>
          <span className="office-icon"><Users size={20} aria-hidden /></span>
          <span className="min-w-0 flex-1"><span className="block break-words text-sm font-extrabold [overflow-wrap:anywhere]">{displayName(user.fullName)}</span>
            <span className="mt-1 block text-xs text-slate-600"><bdi dir="ltr">{toPersianDigits(user.mobile)}</bdi><span className="hidden sm:inline"> · {date.format(new Date(user.createdAt))}</span></span>
            <span className="mt-1 block break-words text-xs font-medium leading-5 text-brand-deep">{[...new Set([user.role, ...user.capabilities].map(roleLabel))].join('، ')}</span>
          </span>
          <AccountStatus active={user.isActive} />
          <ChevronLeft aria-hidden="true" className="size-4 shrink-0 text-brand-deep" />
        </button>
      </li>)}
    </ul> : null}
    <SupplierResourceState loading={loading} error={error} retry={() => void load(page?.nextCursor)} />
    {!loading && !error && page && !page.items.length && <SupplierEmptyState icon={<Users />} title={search || role || status ? 'حسابی با این جست‌وجو پیدا نشد.' : 'هنوز حسابی ثبت نشده است.'} action={
      (search || role || status) ? <button className={button} type="button" onClick={() => { setSearch(''); setRole(''); setStatus(''); }}>پاک کردن فیلترها</button> : undefined
    } />}
    {page?.nextCursor && !loading && !error && <button className={button} type="button" onClick={() => void load(page.nextCursor)}>نمایش بیشتر</button>}
      </OfficeList>
    {opened && <ProfileDialog user={opened} onClose={() => setOpened(null)} />}
  </section>;
}
