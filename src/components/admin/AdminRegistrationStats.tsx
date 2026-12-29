import { SupervisorSection } from './AdminWorkspace';
import React, { useEffect, useState } from 'react';
import { ArrowLeft, Building2, Store, Users } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { toPersianDigits } from '../../utils/formatters';
import { adminSectionHref, type AdminSection } from './AdminNavigation';

export interface RegistrationStatsEntity {
  total: number;
  today: number;
  yesterday: number;
}

export interface RegistrationStatsResponse {
  users: RegistrationStatsEntity;
  stores: RegistrationStatsEntity;
  suppliers: RegistrationStatsEntity;
  generatedAt?: string;
}

const emptyEntity: RegistrationStatsEntity = { total: 0, today: 0, yesterday: 0 };

const number = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;

export const normalizeRegistrationStats = (value: Partial<RegistrationStatsResponse> | null | undefined): RegistrationStatsResponse => ({
  users: {
    total: number(value?.users?.total),
    today: number(value?.users?.today),
    yesterday: number(value?.users?.yesterday),
  },
  stores: {
    total: number(value?.stores?.total),
    today: number(value?.stores?.today),
    yesterday: number(value?.stores?.yesterday),
  },
  suppliers: {
    total: number(value?.suppliers?.total),
    today: number(value?.suppliers?.today),
    yesterday: number(value?.suppliers?.yesterday),
  },
  generatedAt: value?.generatedAt,
});

type Row = {
  key: keyof Pick<RegistrationStatsResponse, 'users' | 'stores' | 'suppliers'>;
  label: string;
  actionLabel: string;
  target: AdminSection;
  Icon: typeof Users;
};

const rows: Row[] = [
  { key: 'users', label: 'حساب‌های ثبت‌شده', actionLabel: 'مشاهدهٔ کاربران', target: 'users', Icon: Users },
  { key: 'stores', label: 'ویترین‌های ثبت‌شده', actionLabel: 'مشاهدهٔ ویترین‌ها', target: 'stores', Icon: Store },
  { key: 'suppliers', label: 'تأمین‌کنندگان ثبت‌شده', actionLabel: 'مشاهدهٔ تأمین‌کنندگان', target: 'suppliers', Icon: Building2 },
];

function Count({ value }: { value: number }) {
  return <bdi dir="ltr" className="tabular-nums">{toPersianDigits(value)}</bdi>;
}

export function RegistrationStatsTable({ stats, onNavigateTab }: { stats: RegistrationStatsResponse; onNavigateTab?: (tab: AdminSection) => void }) {
  const todayTotal = stats.users.today + stats.stores.today + stats.suppliers.today;
  return (
    <section aria-labelledby="admin-registration-stats-title" className="panel-surface overflow-hidden">
      <div className="border-b border-[var(--ui-line)] bg-gradient-to-l from-brand-bg to-white px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="admin-registration-stats-title" className="text-base font-extrabold text-slate-900">نمای کلی ثبت‌نام کمپین</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--ui-muted)]">تعداد واقعی ثبت‌نام‌ها و موجودیت‌های ایجادشده در پنل</p>
          </div>
          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-brand-deep ring-1 ring-brand-border">ورودی امروز: <Count value={todayTotal} /> مورد</span>
        </div>
      </div>
      <div className="grid divide-y divide-[var(--ui-line)] sm:grid-cols-3 sm:divide-x sm:divide-y-0 sm:divide-x-reverse">
        {rows.map(({ key, label, actionLabel, target, Icon }) => {
          const item = stats[key] ?? emptyEntity;
          return (
            <a
              key={key}
              href={adminSectionHref(target)}
              aria-label={`${actionLabel}؛ ${label}`}
              onClick={event => {
                if (!onNavigateTab || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                onNavigateTab(target);
              }}
              className="group block min-w-0 p-4 transition-colors hover:bg-brand-bg/50 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand sm:p-5"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-deep"><Icon aria-hidden="true" className="size-4" strokeWidth={1.8} /></span>
                <span>{label}</span>
              </div>
              <p className="mt-3 text-2xl font-extrabold leading-none text-slate-900"><Count value={item.total} /></p>
              <p className="mt-1 text-xs text-[var(--ui-muted)]">جمع کل</p>
              <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-emerald-50 px-2.5 py-2 text-emerald-900"><dt>امروز</dt><dd className="mt-0.5 text-sm font-extrabold"><Count value={item.today} /></dd></div>
                <div className="rounded-lg bg-slate-50 px-2.5 py-2 text-slate-700"><dt>دیروز</dt><dd className="mt-0.5 text-sm font-extrabold"><Count value={item.yesterday} /></dd></div>
              </dl>
              <span className="mt-4 inline-flex min-h-9 items-center gap-1 text-xs font-extrabold text-brand-deep group-hover:underline group-focus-visible:underline">
                {actionLabel}<ArrowLeft aria-hidden="true" className="size-3.5" />
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

export function AdminRegistrationStats({ onNavigateTab }: { onNavigateTab?: (tab: AdminSection) => void } = {}) {
  const screen = React.useContext(SupervisorSection);
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [stats, setStats] = useState<RegistrationStatsResponse | null>(null);

  useEffect(() => {
    let active = true;
    void apiRequest<RegistrationStatsResponse>('/admin/registration-stats', { method: 'GET', auth: true })
      .then(result => { if (active) setStats(normalizeRegistrationStats(result)); })
      // The card is intentionally quiet for non-super-admin sessions or a
      // temporarily unavailable insight endpoint; the directory remains usable.
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);

  if (screen) {
    if (failed) return <div role="alert" className="admin-stats">آمار ثبت‌نام دریافت نشد.{' '}
      <button type="button" onClick={() => { setFailed(false); retry(n => n + 1); }}>تلاش دوباره</button></div>;
    if (!stats) return <div role="status" className="admin-stats">در حال دریافت آمار ثبت‌نام…</div>;
    const names = { users: 'کاربران', stores: 'فروشگاه‌ها', suppliers: 'تأمین‌کنندگان' };
    const table = <table aria-label="آمار ثبت‌نام">
      <thead><tr><th scope="col">گروه</th><th scope="col">امروز</th><th scope="col">دیروز</th><th scope="col">کل</th></tr></thead>
      <tbody>{rows.map(({ key, target }) => <tr key={key}>
        <th scope="row"><a href={adminSectionHref(target)} onClick={event => {
          if (!onNavigateTab || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          onNavigateTab(target);
        }}>{names[key]}<ArrowLeft size={16} strokeWidth={1.5} aria-hidden /></a></th>
        {(['today', 'yesterday', 'total'] as const).map(period =>
          <td key={period}><Count value={stats[key][period]} /></td>)}
      </tr>)}</tbody>
    </table>;
    return screen === 'overview'
      ? <section className="admin-stats"><h2>آمار ثبت‌نام</h2>{table}</section>
      : <details className="admin-stats"><summary>آمار ثبت‌نام</summary>{table}</details>;
  }

  return stats ? <RegistrationStatsTable stats={stats} onNavigateTab={onNavigateTab} /> : null;
}

