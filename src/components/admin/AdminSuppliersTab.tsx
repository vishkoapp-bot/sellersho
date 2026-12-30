import { OfficeFacts, OfficeList } from './OfficeList';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Building2, ChevronDown, FileText, Package, RefreshCw, Search, Star, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { apiRequest } from '../../services/apiClient';
import { formatPrice } from '../../utils/formatters';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { AdminOrdersTab, orderStatusLabel, type SupplierOrdersScope } from './AdminOrdersTab';
import { AdminRegistrationStats } from './AdminRegistrationStats';

export interface AdminSupplierRow {
  id: string;
  name: string;
  logoUrl?: string;
  rating: number;
  totalProducts: number;
  deliveryScore: number;
  warehouseCity: string;
  warehouseCityConfirmed?: boolean;
  warehouseCitySource?: string | null;
  approvalStatus?: string;
  signedContractVersion?: number;
  platformContractVersion?: number | null;
  platformContractAvailable?: boolean | null;
  defaultMarkupType?: string | null;
  defaultMarkupValue?: number | null;
  rejectionReason?: string | null;
  tapinShopId?: string | null;
  tapinConnected?: boolean;
  suspendedAt?: string | null;
  suspendedBy?: string | null;
  suspensionReason?: string | null;
  description?: string | null;
  badge?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  createdAt?: string | null;
  supportsDirectShipping?: boolean;
  pendingShippingMethods?: string[];
  owner?: SupplierDetailOwner | null;
}

export interface SupplierDetailOwner {
  userId: string;
  fullName: string;
  mobile: string;
  email: string;
  isActive: boolean;
}

export interface SupplierDetailCounts {
  products: number;
  activeProducts: number;
  variants: number;
  proposals: { pending: number; approved: number; rejected: number };
  orders: { total?: number; paid: number; directShipmentsByStatus: { [status: string]: number } };
}

export interface SupplierDetailWarehouse {
  id: string;
  name: string;
  provinceName: string;
  cityName: string;
  address?: string;
  isActive: boolean;
}

export interface SupplierDetailMember {
  id: string;
  fullName: string;
  username: string;
  mobile: string;
  roleKey: string;
  isActive: boolean;
}

export interface SupplierDetailShippingMethod {
  supplierId: string;
  method: string;
  status: string;
}

export interface SupplierDetailFinance {
  currencyUnit: string;
  balance: {
    earned: number;
    reserved: number;
    paid: number;
    returnCharges: number;
    returnClawbacks: number;
    adjustments: number;
    storageFees: number;
    available: number;
  } | null;
  settlements: { id: string; amount: number; status: string; created_at: string }[];
}

export interface SupplierDetailHistoryRow {
  id: string;
  timestamp: string;
  operator: string;
  action: string;
  details: string;
}

export interface SupplierDetail {
  supplier: AdminSupplierRow;
  counts: SupplierDetailCounts;
  warehouses: SupplierDetailWarehouse[];
  members: SupplierDetailMember[];
  shippingMethods: SupplierDetailShippingMethod[];
  tapin: { shopId: string; connected: boolean };
  finance: SupplierDetailFinance;
  history: SupplierDetailHistoryRow[];
  gaps: string[];
}

type StatusFilter = 'all' | 'pending_approval' | 'approved' | 'rejected' | 'suspended';

const statusLabel = (status?: string): string => {
  switch (status) {
    case 'pending_approval':
      return 'در انتظار تأیید';
    case 'approved':
      return 'تأییدشده';
    case 'rejected':
      return 'ردشده';
    case 'suspended':
      return 'تعلیق‌شده';
    default:
      return status || 'نامشخص';
  }
};

// The stored default-markup pair has no verified value vocabulary in
// this tree (type is a free string, value a number). Render the
// percent and fixed-amount shapes explicitly; anything else is shown
// raw instead of guessed.
export const formatMarkup = (
  type: string | null | undefined,
  value: number | null | undefined,
  toPersianDigits: (v: string | number) => string,
): string | null => {
  if (value == null) return null;
  if (type === 'percent' || type === 'percentage') return `٪${toPersianDigits(value)}`;
  if (type === 'fixed' || type === 'amount' || type === 'toman') return `${formatPrice(value)} تومان`;
  return type ? `${toPersianDigits(value)} (${type})` : toPersianDigits(value);
};

// Audit details are a JSON string ({"supplier_id": ..., "reason": ...}).
// Pull the human reason out when it parses; otherwise show nothing
// rather than raw JSON.
export const auditHistoryReason = (details: string): string | null => {
  try {
    const parsed = JSON.parse(details) as { reason?: unknown };
    return typeof parsed.reason === 'string' && parsed.reason.trim() !== '' ? parsed.reason : null;
  } catch {
    return null;
  }
};

const datePart = (iso: string | null | undefined, toPersianDigits: (v: string | number) => string): string =>
  iso ? toPersianDigits(iso.slice(0, 10)) : '—';

const statusFilters: StatusFilter[] = ['all', 'pending_approval', 'approved', 'rejected', 'suspended'];

const buttonClass = 'inline-flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50';
const plainButton = buttonClass + ' justify-center border border-slate-200 bg-white hover:bg-brand-bg';
const secondaryButton = plainButton + ' text-slate-700';
const primaryButton = buttonClass + ' justify-center bg-brand-deep text-white hover:bg-brand';
const dangerButton = buttonClass + ' justify-center bg-rose-700 text-white hover:bg-rose-800';
const inputClass = 'min-h-11 min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-brand';
const surfaceClass = 'rounded-2xl border border-slate-200 bg-white';

const statusTones = new Map([
  ['pending_approval', 'bg-amber-100 text-amber-900'],
  ['approved', 'bg-emerald-50 text-emerald-800'],
  ['rejected', 'bg-rose-50 text-rose-800'],
]);

function SupplierStatus({ status }: { status?: string }) {
  const tone = statusTones.get(status ?? '') ?? 'bg-slate-100 text-slate-700';
  return <span className={tone + ' inline-flex w-fit rounded-lg px-2 py-1 text-xs font-bold'}>{statusLabel(status)}</span>;
}

export interface AdminSupplierCardViewProps {
  supplier: AdminSupplierRow;
  toPersianDigits: (v: string | number) => string;
  onOpenDetail: (supplier: AdminSupplierRow) => void;
}

export function AdminSupplierCardView({ supplier, toPersianDigits, onOpenDetail }: AdminSupplierCardViewProps) {
  return (
    <article data-office-row={supplier.id} className={surfaceClass + ' admin-partner flex min-w-0 flex-col justify-between gap-4 p-4'}>
      <div className="flex min-w-0 items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-brand-soft text-brand-deep">
          {supplier.logoUrl ? <img src={supplier.logoUrl} alt="" className="size-full object-contain" /> : <Building2 aria-hidden="true" className="size-5" />}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-extrabold leading-6 text-slate-900">{supplier.name}</h3>
          {supplier.warehouseCity && <p className="break-words text-sm text-slate-600">{supplier.warehouseCity}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <SupplierStatus status={supplier.approvalStatus} />
            {supplier.pendingShippingMethods?.map(method => <span key={method} className="rounded-lg bg-brand-soft px-2 py-1 text-sm text-brand-deep">
              بررسی ارسال {method === 'direct' ? 'مستقیم' : 'از انبار مرکزی'}
            </span>)}
            {supplier.badge && <span className="break-words rounded-lg bg-brand-bg px-2 py-1 text-xs font-bold text-brand-deep">{supplier.badge}</span>}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        <span>تعداد کالا در کاتالوگ <strong className="text-slate-900">{toPersianDigits(supplier.totalProducts)}</strong></span>
        <span className="inline-flex items-center gap-1"><Star aria-hidden="true" className="size-3.5 text-amber-700" /> امتیاز <strong className="text-slate-900">{toPersianDigits(supplier.rating)}</strong></span>
      </div>

      <button
        type="button" aria-haspopup="dialog" aria-label={'مشاهده جزئیات ' + supplier.name}
        onClick={() => onOpenDetail(supplier)}
        className={buttonClass + ' w-full justify-between border border-brand-border bg-brand-bg text-brand-deep hover:bg-brand-soft'}
      >
        {supplier.approvalStatus === 'pending_approval' ? 'بررسی درخواست' : 'مشاهده پرونده'}
        <ArrowLeft aria-hidden="true" className="size-4" />
      </button>
    </article>
  );
}

function Facts({ entries }: { entries: ReadonlyArray<readonly [string, React.ReactNode]> }) {
  return (
    <dl className="grid sm:grid-cols-2 sm:gap-x-5">
      {entries.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 border-b border-slate-100 py-1.5 last:border-b-0 sm:last:border-b">
          <dt className="min-w-0 break-words text-slate-600">{label}</dt>
          <dd className="min-w-0 text-end font-semibold text-slate-900 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DetailSection({ title, children, ref }: { title: string; children: React.ReactNode; ref?: React.Ref<HTMLDetailsElement> }) {
  return (
    <details ref={ref} className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm font-bold hover:bg-brand-bg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand group-open:bg-brand-bg group-open:text-brand-deep [&::-webkit-details-marker]:hidden">
        {title}<ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-600 group-open:rotate-180" />
      </summary>
      <div className="space-y-2 border-t border-slate-100 px-3 py-2 text-sm text-slate-700">{children}</div>
    </details>
  );
}

type CatalogStatus = 'all' | 'active' | 'inactive';
const catalogFilters = { all: 'همهٔ کالاها', active: 'فعال', inactive: 'غیرفعال' } satisfies Record<CatalogStatus, string>;

interface SupplierCatalogRow {
  id: string;
  title: string;
  category: string;
  image?: string;
  spn?: number;
  active: boolean;
  variants: number;
}

function SupplierCatalog({ supplierId, status, onStatus, onClose, digits }: {
  supplierId: string;
  status: CatalogStatus;
  onStatus: (status: CatalogStatus) => void;
  onClose: () => void;
  digits: AdminSupplierCardViewProps['toPersianDigits'];
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const request = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SupplierCatalogRow[]>([]);
  const [nextCursor, setNextCursor] = useState('');
  const [pending, setPending] = useState(true);
  const [failure, setFailure] = useState<{ cursor: string } | null>(null);

  const load = useCallback(async (cursor = '') => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setFailure(null);
    if (!cursor) {
      setItems([]);
      setNextCursor('');
    }
    const params = new URLSearchParams({ status, limit: '20' });
    if (query) params.set('q', query);
    if (cursor) params.set('cursor', cursor);
    try {
      const page = await apiRequest<{ items: SupplierCatalogRow[]; nextCursor?: string }>(
        '/admin/suppliers/' + encodeURIComponent(supplierId) + '/products?' + params,
        { auth: true, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setItems(current => cursor ? [...current, ...page.items] : page.items);
      setNextCursor(page.nextCursor && page.nextCursor !== cursor ? page.nextCursor : '');
    } catch {
      if (!controller.signal.aborted) setFailure({ cursor });
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }, [supplierId, status, query]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);
  useEffect(() => { heading.current?.focus(); }, []);

  return (
    <section aria-labelledby={titleId} className="space-y-3 rounded-xl border border-brand-border bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 ref={heading} id={titleId} tabIndex={-1} className="scroll-mt-4 text-sm font-extrabold text-brand-deep">فهرست کالاهای تأمین‌کننده</h3>
        <button type="button" className={secondaryButton} onClick={onClose}>بستن فهرست</button>
      </div>
      <div role="group" aria-label="وضعیت کالا" className="flex flex-wrap gap-2">
        {(Object.keys(catalogFilters) as CatalogStatus[]).map(value => (
          <button key={value} type="button" className={value === status ? primaryButton : secondaryButton}
            aria-pressed={status === value} onClick={() => onStatus(value)}>{catalogFilters[value]}</button>
        ))}
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={event => {
        event.preventDefault();
        const term = draft.trim();
        if (term === query) void load();
        else setQuery(term);
      }}>
        <input aria-label="جست‌وجوی کالای تأمین‌کننده" type="search" value={draft} maxLength={100}
          onChange={event => setDraft(event.target.value)} placeholder="نام کالا، شناسه یا شمارهٔ SPN" className={inputClass + ' flex-1'} />
        <button type="submit" className={secondaryButton}>جست‌وجو</button>
        {query && <button type="button" className={secondaryButton} onClick={() => { setDraft(''); setQuery(''); }}>پاک‌کردن جست‌وجو</button>}
      </form>
      {pending && <p role="status" className="text-sm text-slate-600">در حال دریافت کالاها…</p>}
      {failure && <div className="space-y-2">
        <ErrorMessage message="دریافت فهرست کالاها ناموفق بود." />
        <button type="button" className={secondaryButton} onClick={() => void load(failure.cursor)}>تلاش دوباره</button>
      </div>}
      {!pending && !failure && items.length === 0 && <p role="status" className="rounded-lg bg-brand-bg p-3 text-sm text-slate-700">{query ? 'کالایی مطابق جست‌وجو پیدا نشد.' : 'کالایی با این وضعیت ثبت نشده است.'}</p>}
      {items.length > 0 && <ul aria-label="نتایج کالا" className="divide-y divide-slate-100 border-y border-slate-100">
        {items.map(item => <li key={item.id} className="flex min-w-0 items-start gap-3 py-3">
          {item.image ? <img src={item.image} alt="" loading="lazy" className="size-12 shrink-0 rounded-lg bg-brand-bg object-cover" />
            : <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-brand-bg text-brand-deep"><Package aria-hidden="true" className="size-5" /></span>}
          <div className="min-w-0 flex-1 break-words">
            <p className="text-sm font-bold text-slate-900">{item.title}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
              <span className={item.active ? 'font-bold text-emerald-800' : 'font-bold text-slate-700'}>{item.active ? 'فعال' : 'غیرفعال'}</span>
              {item.category && <span>{item.category}</span>}
              <span>{digits(item.variants)} تنوع</span>
            </div>
            <bdi dir="ltr" className="mt-1 block w-fit text-xs text-slate-600 [overflow-wrap:anywhere]">{item.spn ? `SPN ${item.spn}` : item.id}</bdi>
            <a href={'/product/' + encodeURIComponent(item.id)} target="_blank" rel="noopener" aria-label={'مشاهدهٔ ' + item.title + ' در زبانهٔ جدید'}
              className="inline-flex min-h-11 items-center gap-1 text-xs font-bold text-brand-deep hover:underline focus-visible:outline-2 focus-visible:outline-brand">مشاهدهٔ کالا <ArrowLeft aria-hidden="true" className="size-3" /></a>
          </div>
        </li>)}
      </ul>}
      {nextCursor && !failure && <button disabled={pending} type="button" onClick={() => void load(nextCursor)} className={secondaryButton + ' w-full sm:w-auto'}>نمایش کالاهای بیشتر</button>}
    </section>
  );
}

function ErrorMessage({ message }: { message: string }) {
  return <p role="alert" className="break-words rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm leading-6 text-rose-800">{message}</p>;
}

export interface AdminSupplierDetailViewProps {
  supplier: AdminSupplierRow;
  detail: SupplierDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  hasDirectShip: boolean;
  busyId: string | null;
  actionError?: string | null;
  actionMessage?: string | null;
  toPersianDigits: (v: string | number) => string;
  onClose: () => void;
  onRetryDetail: () => void;
  onContract: (supplier: AdminSupplierRow) => void;
  onApprove: (id: string) => void;
  onReject: (supplier: AdminSupplierRow) => void;
  onSuspend: (supplier: AdminSupplierRow) => void;
  onReactivate: (id: string) => void;
  onToggleDirectShip: (id: string) => void;
  onShippingDecision?: (id: string, method: string, status: 'enabled' | 'disabled') => void;
}

export function AdminSupplierDetailView({
  supplier, detail, detailLoading, detailError, hasDirectShip, busyId, actionError, actionMessage,
  toPersianDigits, onClose, onRetryDetail, onContract, onApprove, onReject, onSuspend, onReactivate, onToggleDirectShip, onShippingDecision,
}: AdminSupplierDetailViewProps) {
  const id = useId();
  const [catalogStatus, setCatalogStatus] = useState<CatalogStatus | null>(null);
  const [ordersScope, setOrdersScope] = useState<Omit<SupplierOrdersScope, 'id'> | null>(null);
  const shippingSection = useRef<HTMLDetailsElement>(null);
  const shippingPending = detail?.shippingMethods.some(method => method.status === 'requested');
  useEffect(() => {
    if (shippingPending && shippingSection.current) shippingSection.current.open = true;
  }, [shippingPending, supplier.id]);
  const ordersSection = useRef<HTMLDetailsElement>(null);
  const orderActions = useRef<HTMLDivElement>(null);
  const orderOpener = useRef<HTMLButtonElement>(null);
  const openOrders = (scope: Omit<SupplierOrdersScope, 'id'>, button: HTMLButtonElement) => {
    orderOpener.current = button;
    if (ordersSection.current) ordersSection.current.open = true;
    setOrdersScope(scope);
    requestAnimationFrame(() => orderActions.current?.focus());
  };
  const catalogOpener = useRef<HTMLButtonElement | null>(null);
  const openCatalog = (status: CatalogStatus, button: HTMLButtonElement) => {
    catalogOpener.current = button;
    setCatalogStatus(status);
  };
  const busy = busyId === supplier.id;
  const owner = detail?.supplier.owner;
  const counts = detail?.gaps.includes('counts') ? undefined : detail?.counts;
  const count = (value: number | undefined) => value == null ? '—' : toPersianDigits(value);
  const directShipCount = Object.values(counts?.orders.directShipmentsByStatus ?? {}).reduce((a, b) => a + b, 0);
  const markup = formatMarkup(supplier.defaultMarkupType, supplier.defaultMarkupValue, toPersianDigits);
  const status = supplier.approvalStatus;
  const decisionReason = status === 'rejected' ? supplier.rejectionReason : status === 'suspended' ? supplier.suspensionReason : null;
  const summaryButton = 'grid min-h-16 content-between gap-0.5 rounded-lg border px-2 py-1.5 text-start text-xs leading-5 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:px-3 sm:text-sm';

  return (
    <SupplierDialog titleId={id} onDismiss={onClose} wide header={
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-3 py-2.5 sm:px-4">
        <div className="min-w-0">
          <h3 id={id} title={supplier.name} className="line-clamp-2 text-base font-extrabold leading-6 text-[color:var(--panel-dialog-heading,#261b41)] [overflow-wrap:anywhere]">{supplier.name}</h3>
          <div className="mt-1 flex min-w-0 items-center gap-2">
            <SupplierStatus status={status} />
            {supplier.warehouseCity && <span className="truncate border-s border-slate-200 ps-2 text-xs text-slate-600">{supplier.warehouseCity}</span>}
          </div>
        </div>
        <button type="button" aria-label={`بستن ${supplier.name}`} disabled={busy} onClick={onClose}
          className={secondaryButton + ' size-11 shrink-0'}><X aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} /></button>
      </header>
    }>
      <div className="space-y-3">
        {decisionReason && <p className="break-words rounded-xl bg-slate-100 p-3 text-sm text-slate-700">{status === 'rejected' ? 'دلیل رد' : 'دلیل تعلیق'} — {decisionReason}</p>}
        {(!detail || detailError) && supplier.description && <p className="break-words text-sm leading-6 text-slate-700">{supplier.description}</p>}
        {actionMessage && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-800">{actionMessage}</p>}
        {actionError && <ErrorMessage message={actionError} />}
        {detailLoading && !detail && <p role="status" className="text-sm text-slate-600">در حال دریافت جزئیات تأمین‌کننده…</p>}
        {detailError && (
          <div className="space-y-2">
            <ErrorMessage message={detailError} />
            <button type="button" onClick={onRetryDetail} className={secondaryButton}>تلاش دوباره</button>
          </div>
        )}

        {detail && !detailError && (
          <>
            <section aria-label="خلاصه عملکرد" className="space-y-2">
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <button type="button" className={summaryButton + ' border-brand-border bg-brand-bg text-brand-deep hover:bg-brand-soft'}
                  onClick={event => openCatalog('active', event.currentTarget)}>
                  <span>کالای فعال</span>{' '}<span className="flex items-center justify-between gap-1"><strong className="text-base">{count(counts?.activeProducts)}</strong><ArrowLeft aria-hidden="true" className="size-3.5 shrink-0" /></span>
                </button>
                <button type="button" className={summaryButton + ' border-slate-200 text-slate-700 hover:bg-brand-bg'} onClick={event => openCatalog('all', event.currentTarget)}>
                  <span>کل کالاها</span>{' '}<span className="flex items-center justify-between gap-1"><strong className="text-base">{count(counts?.products)}</strong><ArrowLeft aria-hidden="true" className="size-3.5 shrink-0" /></span>
                </button>
                <button type="button" className={summaryButton + ' border-slate-200 text-slate-700 hover:bg-brand-bg'} onClick={event => openOrders({}, event.currentTarget)}>
                  <span>همهٔ سفارش‌ها</span>{' '}<span className="flex items-center justify-between gap-1"><strong className="text-base">{count(counts?.orders.total)}</strong><ArrowLeft aria-hidden="true" className="size-3.5 shrink-0" /></span>
                </button>
              </div>
              {catalogStatus && <SupplierCatalog supplierId={supplier.id} status={catalogStatus} onStatus={setCatalogStatus} digits={toPersianDigits}
                onClose={() => { setCatalogStatus(null); catalogOpener.current?.focus(); }} />}
            </section>
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
              <DetailSection title="مشخصات و تماس">
                {supplier.description && <p className="break-words border-b border-slate-100 pb-2 leading-6">{supplier.description}</p>}
                <Facts entries={[
                  ['شناسهٔ تأمین‌کننده', <bdi dir="ltr">{supplier.id}</bdi>],
                  ['شهر انبار', supplier.warehouseCity?.trim() || 'ثبت نشده'],
                  ['امتیاز تأمین‌کننده', toPersianDigits(supplier.rating)],
                  ['تاریخ ثبت', <bdi>{datePart(supplier.createdAt, toPersianDigits)}</bdi>],
                  ...(owner ? [
                    ['نام مالک', owner.fullName?.trim() || 'ثبت نشده'],
                    ['حساب مالک', owner.isActive ? 'فعال' : 'غیرفعال'],
                    ['موبایل', <bdi dir="ltr">{owner.mobile || '—'}</bdi>],
                    ['ایمیل', <bdi dir="ltr">{owner.email?.trim() || 'ثبت نشده'}</bdi>],
                  ] as const : []),
                ]} />
                {!owner && <p className="text-slate-600">{detail.gaps.includes('owner') ? 'اطلاعات مالک در دسترس نیست.' : 'مالکی برای این رکورد ثبت نشده است (رکورد مرکزی پلتفرم).'}</p>}
              </DetailSection>

              <DetailSection title="کالا و سفارش" ref={ordersSection}>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={secondaryButton} onClick={event => openOrders({ subset: 'paid' }, event.currentTarget)}>
                    سفارش پرداخت‌شده <strong>{count(counts?.orders.paid)}</strong>
                  </button>
                  <button type="button" className={secondaryButton} onClick={event => openOrders({ subset: 'direct' }, event.currentTarget)}>
                    مرسولهٔ ارسال مستقیم <strong>{count(counts ? directShipCount : undefined)}</strong>
                  </button>
                </div>
                {counts && directShipCount > 0 && <div role="group" aria-label="وضعیت مرسوله‌های ارسال مستقیم" className="flex flex-wrap gap-2">
                  {Object.entries(counts.orders.directShipmentsByStatus).map(([status, total]) => (
                    <button key={status} type="button" className={secondaryButton}
                      onClick={event => openOrders({ subset: 'direct', shipmentStatus: status }, event.currentTarget)}>
                      <bdi>{orderStatusLabel(status)}</bdi> <strong>{count(total)}</strong>
                    </button>
                  ))}
                </div>}
                {ordersScope && <section aria-label="فهرست سفارش‌های تأمین‌کننده" className="space-y-3 rounded-xl border border-brand-border bg-brand-bg p-2 sm:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div ref={orderActions} tabIndex={-1} className="scroll-mt-4 font-extrabold text-brand-deep">
                      {ordersScope.subset === 'paid' ? 'سفارش‌های پرداخت‌شده' : ordersScope.subset === 'direct'
                        ? <>سفارش‌های دارای ارسال مستقیم{ordersScope.shipmentStatus && <> · <bdi>{orderStatusLabel(ordersScope.shipmentStatus)}</bdi></>}</>
                        : 'همهٔ سفارش‌های تأمین‌کننده'}
                    </div>
                    <button type="button" onClick={() => { setOrdersScope(null); orderOpener.current?.focus(); }} className={secondaryButton}>بستن فهرست سفارش‌ها</button>
                  </div>
                  {ordersScope.subset === 'direct' && <p className="text-xs leading-5 text-slate-600">شمارنده تعداد مرسوله‌ها را نشان می‌دهد. هر سفارش یک‌بار در فهرست می‌آید و مرسوله‌هایش در جزئیات دیده می‌شوند.</p>}
                  <AdminOrdersTab key={JSON.stringify([supplier.id, ordersScope])} supplier={{ id: supplier.id, ...ordersScope }} />
                </section>}
                <div className="space-y-1 border-t border-slate-100 pt-2">
                  {counts ? <Facts entries={[
                    ['تنوع کالا', toPersianDigits(counts.variants)],
                    ['پیشنهاد در انتظار', toPersianDigits(counts.proposals.pending)],
                    ['پیشنهاد تأییدشده', toPersianDigits(counts.proposals.approved)],
                    ['پیشنهاد ردشده', toPersianDigits(counts.proposals.rejected)],
                    ['امتیاز تحویل به‌موقع', '٪' + toPersianDigits(supplier.deliveryScore)],
                  ]} /> : <p role="status">آمار کالا و سفارش در دسترس نیست.</p>}
                  <p className="text-xs leading-5 text-slate-600">امتیاز و امتیاز تحویل، مقادیر ثبت‌شده در پرونده‌اند. تعدادها از داده‌های عملیاتی خوانده می‌شوند.</p>
                </div>
              </DetailSection>

              <DetailSection title="انبارها و تیم">
                <Facts entries={[['شهر انبار تأییدشده', supplier.warehouseCityConfirmed ? 'بله' : 'خیر']]} />
                {detail.warehouses.length ? (
                  <ul className="space-y-2">
                    {detail.warehouses.map(w => (
                      <li key={w.id} className="break-words border-b border-slate-100 pb-2">
                        <strong>{w.name}</strong><p>{w.cityName}، {w.provinceName}{w.isActive ? '' : ' (غیرفعال)'}</p>
                        {w.address && <p className="text-xs text-slate-600">{w.address}</p>}
                      </li>
                    ))}
                  </ul>
                ) : <p>{detail.gaps.includes('warehouses') ? 'فهرست انبارها در دسترس نیست.' : 'انباری ثبت نشده است.'}</p>}
                {detail.members.length ? (
                  <ul className="space-y-2">
                    {detail.members.map(m => (
                      <li key={m.id} className="break-words border-b border-slate-100 pb-2">
                        <strong>{m.fullName}</strong> <bdi>({m.roleKey})</bdi>
                        <p><bdi dir="ltr">{m.mobile}</bdi>{m.isActive ? '' : ' · غیرفعال'}</p>
                      </li>
                    ))}
                  </ul>
                ) : <p>{detail.gaps.includes('members') ? 'فهرست اعضا در دسترس نیست.' : 'عضو دیگری ثبت نشده است.'}</p>}
              </DetailSection>

              <DetailSection title={shippingPending ? 'تاپین و ارسال · درخواست در انتظار بررسی' : 'تاپین و ارسال'} ref={shippingSection}>
                <Facts entries={[
                  ['فروشگاه تاپین', <bdi dir="ltr">{detail.tapin.shopId || '—'}</bdi>],
                  ['اتصال تاپین', detail.gaps.includes('tapin') ? 'نامشخص' : detail.tapin.connected ? 'متصل' : 'متصل نیست'],
                ]} />
                {detail.shippingMethods.map(({ method, status }) => {
                  const title = method === 'direct' ? 'ارسال مستقیم' : 'ارسال از انبار مرکزی';
                  return <div key={method} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <strong>{title} · {status === 'requested' ? 'در انتظار بررسی' : status === 'enabled' ? 'فعال' : 'غیرفعال'}</strong>
                    {onShippingDecision && <div className="flex flex-wrap gap-2">
                      {status === 'requested' && <button type="button"
                        className={detail.shippingMethods.find(row => row.status === 'requested')?.method === method ? primaryButton : secondaryButton}
                        disabled={busy} title={busy ? 'در حال ثبت تصمیم…' : undefined}
                        onClick={() => onShippingDecision(supplier.id, method, 'enabled')}>تأیید {title}</button>}
                      {(status === 'requested' || (method === 'warehouse' && status === 'enabled')) &&
                        <button type="button" className={secondaryButton} disabled={busy}
                          onClick={() => onShippingDecision(supplier.id, method, 'disabled')}>{status === 'requested' ? 'رد درخواست' : 'لغو مجوز'} {title}</button>}
                    </div>}
                  </div>;
                })}
                {detail.shippingMethods.length === 0 && <p>{detail.gaps.includes('shippingMethods') ? 'فهرست روش‌های ارسال در دسترس نیست.' : 'روش ارسالی ثبت نشده است.'}</p>}
              </DetailSection>

              <DetailSection title="مالی (تومان)">
                {detail.finance.balance ? (
                  <Facts entries={[
                    ['درآمد', formatPrice(detail.finance.balance.earned) + ' تومان'],
                    ['رزرو شده', formatPrice(detail.finance.balance.reserved) + ' تومان'],
                    ['پرداخت‌شده', formatPrice(detail.finance.balance.paid) + ' تومان'],
                    ['هزینهٔ مرجوعی', formatPrice(detail.finance.balance.returnCharges) + ' تومان'],
                    ['بازگشت مبلغ مرجوعی', formatPrice(detail.finance.balance.returnClawbacks) + ' تومان'],
                    ['تعدیلات', formatPrice(detail.finance.balance.adjustments) + ' تومان'],
                    ['هزینهٔ انبارداری', formatPrice(detail.finance.balance.storageFees) + ' تومان'],
                    ['قابل برداشت', formatPrice(detail.finance.balance.available) + ' تومان'],
                  ]} />
                ) : <p>موجودی در دسترس نیست.</p>}
                {detail.finance.settlements.length ? (
                  <ul className="divide-y divide-slate-100">
                    {detail.finance.settlements.map(s => (
                      <li key={s.id} className="break-words py-2">
                        <bdi>{s.status}</bdi> · <bdi>{datePart(s.created_at, toPersianDigits)}</bdi> · <strong>{formatPrice(s.amount)} تومان</strong>
                      </li>
                    ))}
                  </ul>
                ) : <p>{detail.gaps.includes('settlements') ? 'سوابق تسویه در دسترس نیست.' : 'تسویه‌ای ثبت نشده است.'}</p>}
              </DetailSection>

              <DetailSection title="قرارداد و سوابق تأمین‌کننده">
                <Facts entries={[
                  ['نسخهٔ امضاشده', supplier.signedContractVersion ? toPersianDigits(supplier.signedContractVersion) : 'ثبت نشده'],
                  ['نسخهٔ جاری پلتفرم', supplier.platformContractVersion != null ? toPersianDigits(supplier.platformContractVersion) : 'نامشخص'],
                  ['وضعیت انتشار قرارداد', contractPublicationLabel(supplier.platformContractAvailable)],
                  ...(markup ? [['سود پیش‌فرض توافق', markup] as const] : []),
                  ...(supplier.approvedBy ? [['تأییدکننده', <bdi>{supplier.approvedBy}</bdi>] as const] : []),
                  ...(supplier.approvedAt ? [['تاریخ تأیید', <bdi>{datePart(supplier.approvedAt, toPersianDigits)}</bdi>] as const] : []),
                ]} />
                {detail.history.length ? (
                  <ul className="divide-y divide-slate-100">
                    {detail.history.map(row => {
                      const reason = auditHistoryReason(row.details);
                      return (
                        <li key={row.id} className="break-words py-2">
                          <bdi>{row.action === 'inventory_shortage' ? 'گزارش مغایرت موجودی' : row.action}</bdi> · <bdi>{row.operator}</bdi> · <bdi>{datePart(row.timestamp, toPersianDigits)}</bdi>
                          {reason && <p>دلیل — {reason}</p>}
                        </li>
                      );
                    })}
                  </ul>
                ) : <p>{detail.gaps.includes('history') ? 'تاریخچهٔ مدیریت در دسترس نیست.' : 'رویداد مدیریتی ثبت‌شده‌ای برای این تأمین‌کننده وجود ندارد.'}</p>}
                {detail.gaps.filter(gap => gap.includes('تأیید/رد')).map(gap => (
                  <p key={gap} className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">{gap}</p>
                ))}
              </DetailSection>
            </div>
            <section className="space-y-2 rounded-xl border border-brand-border bg-brand-bg p-3">
              <h3 className="text-sm font-extrabold text-brand-deep">عملیات مدیریتی</h3>
              <div className="grid gap-2 min-[360px]:grid-cols-2 sm:flex sm:flex-wrap">
                {status === 'pending_approval' && <>
                  <button type="button" disabled={busy} onClick={() => onApprove(supplier.id)} className={primaryButton}>تأیید تأمین‌کننده</button>
                  <button type="button" aria-haspopup="dialog" disabled={busy} onClick={() => onReject(supplier)} className={plainButton + ' text-rose-800'}>رد درخواست</button>
                </>}
                {status === 'approved' && (
                  <button type="button" aria-haspopup="dialog" disabled={busy} onClick={() => onSuspend(supplier)} className={plainButton + ' text-amber-900'}>تعلیق تأمین‌کننده</button>
                )}
                {status === 'suspended' && (
                  <button type="button" disabled={busy} onClick={() => onReactivate(supplier.id)} className={primaryButton}>فعال‌سازی مجدد</button>
                )}
                <button type="button" aria-haspopup="dialog" disabled={busy} onClick={() => onContract(supplier)} className={secondaryButton}>
                  <FileText aria-hidden="true" className="size-4" /> خلاصه قرارداد
                </button>
                {detail?.shippingMethods.some(row => row.method === 'direct' && row.status !== 'requested') && <button type="button" disabled={busy} onClick={() => onToggleDirectShip(supplier.id)} className={secondaryButton}>
                  {hasDirectShip ? 'لغو مجوز ارسال مستقیم' : 'فعال‌کردن ارسال مستقیم'}
                </button>}
              </div>
            </section>
          </>
        )}
      </div>
    </SupplierDialog>
  );
}

type ReasonAction = 'reject' | 'suspend';

const reviewActions = {
  approve: { status: 'approved', success: 'تأمین‌کننده تأیید شد.', error: 'تأیید تأمین‌کننده ناموفق بود.' },
  reject: { status: 'rejected', success: 'درخواست تأمین‌کننده رد شد.', error: 'رد تأمین‌کننده ناموفق بود.' },
  suspend: { status: 'suspended', success: 'تأمین‌کننده تعلیق شد.', error: 'تعلیق تأمین‌کننده ناموفق بود.' },
  reactivate: { status: 'approved', success: 'تأمین‌کننده دوباره فعال شد.', error: 'فعال‌سازی مجدد تأمین‌کننده ناموفق بود.' },
} as const;

function SupplierReasonDialog({ action, supplier, busy, error, onConfirm, onClose }: {
  action: ReasonAction;
  supplier: AdminSupplierRow;
  busy: boolean;
  error: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState('');
  const suspend = action === 'suspend';
  return (
    <SupplierDialog titleId={id} descriptionId={suspend ? id + '-description' : undefined} onDismiss={onClose}>
      <SupplierDialogHeading id={id} title={suspend ? 'تعلیق تأمین‌کننده' : 'رد درخواست تأمین‌کننده'} detail={supplier.name} onClose={onClose} busy={busy} />
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); onConfirm(reason); }}>
        {suspend && <p id={id + '-description'} className="rounded-xl bg-amber-50 p-3 text-sm leading-6 text-amber-900">تعلیق، دسترسی تأمین‌کننده و تیمش به پنل را می‌بندد. فروش کالاها، سفارش‌های مستقیمِ در جریان و درخواست تسویهٔ جدید متوقف می‌شوند. سفارش‌های انباری طبق روال ادامه دارند.</p>}
        <label className="block text-sm font-bold text-slate-800" htmlFor={id + '-reason'}>{suspend ? 'دلیل تعلیق (اختیاری)' : 'دلیل رد (اختیاری)'}</label>
        <textarea id={id + '-reason'} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} rows={3} className={inputClass + ' block w-full resize-y'} />
        {error && <ErrorMessage message={error} />}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>انصراف</button>
          <button type="submit" disabled={busy} className={dangerButton}>{busy ? 'در حال ثبت…' : suspend ? 'تأیید تعلیق' : 'تأیید رد'}</button>
        </div>
      </form>
    </SupplierDialog>
  );
}

function contractPublicationLabel(available: boolean | null | undefined) {
  if (available == null) return 'نامشخص';
  return available ? 'آمادهٔ پذیرش' : 'در انتظار انتشار قرارداد';
}

function SupplierContractDialog({ supplier, toPersianDigits, onClose }: {
  supplier: AdminSupplierRow;
  toPersianDigits: AdminSupplierCardViewProps['toPersianDigits'];
  onClose: () => void;
}) {
  const id = useId();
  return (
    <SupplierDialog titleId={id} onDismiss={onClose}>
      <SupplierDialogHeading id={id} title="خلاصه قرارداد تجاری" detail={supplier.name} onClose={onClose} />
      <Facts entries={[
        ['نسخهٔ جاری پلتفرم', supplier.platformContractVersion != null ? toPersianDigits(supplier.platformContractVersion) : 'نامشخص'],
        ['وضعیت انتشار قرارداد', contractPublicationLabel(supplier.platformContractAvailable)],
        ['وضعیت تأیید', statusLabel(supplier.approvalStatus)],
        ['نسخه قرارداد امضاشده', supplier.signedContractVersion ? toPersianDigits(supplier.signedContractVersion) : 'ثبت نشده'],
        ['اتصال تاپین', supplier.tapinConnected ? 'متصل' : 'متصل نیست'],
        ['امتیاز SLA تحویل', '٪' + toPersianDigits(supplier.deliveryScore)],
      ]} />
      {supplier.rejectionReason && <p className="mt-3 break-words rounded-xl bg-rose-50 p-3 text-sm text-rose-800">دلیل رد — {supplier.rejectionReason}</p>}
    </SupplierDialog>
  );
}

interface SupplierPage {
  suppliers: AdminSupplierRow[];
  hasMore: boolean;
  nextCursor: string;
}

interface SupplierListState {
  filter: StatusFilter;
  items: AdminSupplierRow[];
  nextCursor: string;
  pending: 'first' | 'more' | null;
  error: string | null;
}

function normalizeSearch(value: string) {
  return value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک').replace(/[\s\u200c\u200d]+/g, ' ').trim();
}

const matchesStatus = (supplier: AdminSupplierRow, filter: StatusFilter) => filter === 'all' || supplier.approvalStatus === filter;
const messageFrom = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : fallback;

export function AdminSuppliersTab() {
  const { toPersianDigits } = useStore();
  const listTitle = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRequest = useRef<{ controller: AbortController; filter: StatusFilter; cursor: string } | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [list, setList] = useState<SupplierListState>({ filter: 'all', items: [], nextCursor: '', pending: 'first', error: null });
  const [detailSupplier, setDetailSupplier] = useState<AdminSupplierRow | null>(null);
  const [detail, setDetail] = useState<SupplierDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reasonAction, setReasonAction] = useState<ReasonAction | null>(null);
  const [contractOpen, setContractOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const loadSuppliers = useCallback(async (filter: StatusFilter, cursor = '') => {
    listRequest.current?.controller.abort();
    const controller = new AbortController();
    const request = { controller, filter, cursor };
    listRequest.current = request;
    setList(current => ({
      filter,
      items: current.filter === filter ? current.items : [],
      nextCursor: cursor,
      pending: cursor ? 'more' : 'first',
      error: null,
    }));
    const params = new URLSearchParams();
    if (filter !== 'all') params.set('status', filter);
    if (cursor) params.set('cursor', cursor);
    const query = params.toString();
    try {
      const result = await apiRequest<SupplierPage | AdminSupplierRow[]>(
        '/admin/suppliers/records' + (query ? '?' + query : ''),
        { auth: true, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const page = Array.isArray(result) ? null : result;
      const rows = Array.isArray(result) ? result : page?.suppliers;
      setList(current => {
        const items = new Map((cursor ? current.items : []).map(supplier => [supplier.id, supplier]));
        if (Array.isArray(rows)) {
          rows.filter(supplier => matchesStatus(supplier, filter)).forEach(supplier => items.set(supplier.id, supplier));
        }
        return {
          filter,
          items: [...items.values()],
          nextCursor: page?.hasMore && page.nextCursor && page.nextCursor !== cursor ? page.nextCursor : '',
          pending: null,
          error: null,
        };
      });
    } catch (cause) {
      if (!controller.signal.aborted) {
        setList(current => ({ ...current, pending: null, error: messageFrom(cause, 'خطا در دریافت فهرست تأمین‌کنندگان') }));
      }
    } finally {
      if (listRequest.current === request) listRequest.current = null;
    }
  }, []);

  useEffect(() => {
    void loadSuppliers(statusFilter);
    return () => listRequest.current?.controller.abort();
  }, [loadSuppliers, statusFilter]);

  const loadDetail = useCallback(async (supplierId: string) => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setDetailLoading(true);
    setDetailError(null);
    try {
      const result = await apiRequest<SupplierDetail>('/admin/suppliers/' + encodeURIComponent(supplierId), { auth: true, signal: controller.signal });
      if (result?.supplier?.id !== supplierId) throw new Error('پرونده با درخواست انتخاب‌شده تطابق ندارد.');
      if (!controller.signal.aborted) setDetail(result);
    } catch (cause) {
      if (!controller.signal.aborted) setDetailError(messageFrom(cause, 'خطا در دریافت جزئیات تأمین‌کننده'));
    } finally {
      if (!controller.signal.aborted) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('supplier');
    if (id) void loadDetail(id);
    return () => detailRequest.current?.abort();
  }, [loadDetail]);

  const openDetail = (supplier: AdminSupplierRow) => {
    setDetailSupplier(supplier);
    setDetail(null);
    setActionError(null);
    setActionMessage(null);
    void loadDetail(supplier.id);
  };

  const closeDetail = () => {
    if (busyId) return;
    detailRequest.current?.abort();
    setDetailSupplier(null);
    setDetail(null);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) searchRef.current?.focus({ preventScroll: true });
    });
  };

  const closeReason = () => {
    if (busyId) return;
    setReasonAction(null);
    setActionError(null);
  };

  const runAction = async (action: {
    supplierId: string;
    endpoint: string;
    body: Record<string, string>;
    patch: Partial<AdminSupplierRow>;
    success: string;
    error: string;
  }) => {
    if (busyId) return;
    const { supplierId, patch } = action;
    const updateRow = (row: AdminSupplierRow) => ({
      ...row, ...patch,
      pendingShippingMethods: row.pendingShippingMethods?.filter(method => method !== action.body.method),
    });
    setBusyId(supplierId);
    setActionError(null);
    setActionMessage(null);
    try {
      const receipt = await apiRequest<{ success: boolean; supplierId: string; status: string; method?: string }>(
        action.endpoint, { method: 'POST', auth: true, body: JSON.stringify(action.body) },
      );
      if (receipt?.success !== true || receipt.supplierId !== supplierId
        || receipt.status !== (patch.approvalStatus ?? action.body.status)
        || (action.body.method && receipt.method !== action.body.method)) {
        throw new Error('ثبت تغییرات این تأمین‌کننده تأیید نشد. وضعیت را دوباره بررسی کنید.');
      }
      // Keep already loaded pages and the current search position after a decision.
      setList(current => ({
        ...current,
        items: current.items
          .map(supplier => supplier.id === supplierId ? updateRow(supplier) : supplier)
          .filter(supplier => matchesStatus(supplier, current.filter)),
      }));
      setDetailSupplier(current => current?.id === supplierId ? updateRow(current) : current);
      setDetail(current => current?.supplier.id === supplierId ? {
        ...current,
        supplier: updateRow(current.supplier),
        shippingMethods: current.shippingMethods.map(method => method.method === action.body.method
          ? { ...method, status: action.body.status }
          : method),
      } : current);
      setReasonAction(null);
      setActionMessage(action.success);
      const pendingList = listRequest.current;
      if (pendingList && !pendingList.controller.signal.aborted) {
        // A response started before the decision can contain the old status.
        void loadSuppliers(pendingList.filter, pendingList.cursor);
      }
      await loadDetail(supplierId);
    } catch (cause) {
      setActionError(messageFrom(cause, action.error));
    } finally {
      setBusyId(null);
    }
  };

  const review = (supplierId: string, action: keyof typeof reviewActions, reason = '') => {
    const labels = reviewActions[action];
    const patch: Partial<AdminSupplierRow> = { approvalStatus: labels.status };
    if (action === 'reject') patch.rejectionReason = reason.trim();
    if (action === 'suspend') patch.suspensionReason = reason.trim();
    return runAction({
      supplierId,
      endpoint: '/admin/suppliers/' + encodeURIComponent(supplierId) + '/' + action,
      body: action === 'reject' || action === 'suspend' ? { reason } : {},
      patch,
      success: labels.success,
      error: labels.error,
    });
  };

  const selectedSupplier = detail?.supplier ?? detailSupplier;
  const directMethod = detail?.shippingMethods.find(method => method.method === 'direct');
  const hasDirectShip = directMethod ? directMethod.status === 'enabled' : detailSupplier?.supportsDirectShipping ?? false;
  const decideShipping = (supplierId: string, method: string, status: 'enabled' | 'disabled') => runAction({
    supplierId,
    endpoint: '/admin/suppliers/shipping-methods',
    body: { supplierId, method, status },
    patch: method === 'direct' ? { supportsDirectShipping: status === 'enabled' } : {},
    success: 'وضعیت مجوز ارسال به‌روزرسانی شد.',
    error: 'به‌روزرسانی مجوز ارسال ناموفق بود.',
  });

  const searchTerm = normalizeSearch(search);
  const visibleSuppliers = list.filter === statusFilter
    ? list.items.filter(supplier => !searchTerm || [supplier.name, supplier.warehouseCity, supplier.id].some(value => normalizeSearch(value || '').includes(searchTerm)))
    : [];
  const pending = list.filter === statusFilter ? list.pending : 'first';
  const canLoadMore = list.filter === statusFilter && Boolean(list.nextCursor);

  return (
    <section aria-labelledby={listTitle} dir="rtl" className="space-y-4 pb-6">
      <OfficeList rows={visibleSuppliers} open={openDetail} action="مشاهدهٔ پرونده"
        render={supplier => <OfficeFacts title={supplier.name} image={supplier.logoUrl || undefined} rows={[
          ['وضعیت همکاری', <SupplierStatus status={supplier.approvalStatus} />],
          ['شهر انبار', supplier.warehouseCity || '—'], ['تعداد کالا', toPersianDigits(supplier.totalProducts)],
          ['امتیاز', toPersianDigits(supplier.rating)],
        ]} />}>
      <AdminRegistrationStats />
      <div className={surfaceClass + ' space-y-4 p-4 sm:p-5'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={listTitle} className="text-base font-extrabold text-slate-900">فهرست تأمین‌کنندگان</h2>
          <button type="button" onClick={() => void loadSuppliers(statusFilter)} disabled={pending !== null} className={secondaryButton}>
            <RefreshCw aria-hidden="true" className="size-4" /> به‌روزرسانی
          </button>
        </div>

        <label className="block space-y-1">
          <span className="block text-sm font-bold text-slate-800">جست‌وجوی تأمین‌کننده</span>
          <span className="relative block">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-3.5 size-4 text-slate-500" />
            <input ref={searchRef} type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="نام، شهر انبار یا شناسه" className={inputClass + ' w-full ps-9'} />
          </span>
        </label>

        <div role="group" aria-label="وضعیت تأمین‌کننده" className="flex flex-wrap gap-2">
          {statusFilters.map(value => (
            <button
              key={value} type="button" onClick={() => setStatusFilter(value)} aria-pressed={statusFilter === value}
              className={buttonClass + (statusFilter === value ? ' bg-brand-deep text-white hover:bg-brand' : ' bg-slate-100 text-slate-700 hover:bg-brand-bg')}
            >
              {value === 'all' ? 'همه' : statusLabel(value)}
            </button>
          ))}
        </div>
      </div>

      {pending === 'first' && <p role="status" className={surfaceClass + ' p-4 text-sm text-slate-700'}>در حال دریافت فهرست تأمین‌کنندگان…</p>}
      {list.filter === statusFilter && list.error && (
        <div className="space-y-2">
          <ErrorMessage message={list.error} />
          {!canLoadMore && <button type="button" onClick={() => void loadSuppliers(statusFilter)} className={secondaryButton}>تلاش دوباره</button>}
        </div>
      )}
      {pending === null && !list.error && visibleSuppliers.length === 0 && (
        <p role="status" className={surfaceClass + ' p-4 text-sm leading-6 text-slate-700'}>
          {searchTerm
            ? canLoadMore ? 'در موارد بارگیری‌شده نتیجه‌ای یافت نشد. برای ادامهٔ جست‌وجو موارد بیشتری نمایش دهید.' : 'تأمین‌کننده‌ای مطابق جست‌وجو یافت نشد.'
            : statusFilter === 'all' ? 'تأمین‌کننده‌ای ثبت نشده است.' : 'تأمین‌کننده‌ای با این وضعیت یافت نشد.'}
        </p>
      )}

      {visibleSuppliers.length > 0 && (
        <>
          <p role="status" className="text-sm text-slate-600">{toPersianDigits(visibleSuppliers.length)} تأمین‌کننده نمایش داده شده</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {visibleSuppliers.map(supplier => (
              <AdminSupplierCardView key={supplier.id} supplier={supplier} toPersianDigits={toPersianDigits} onOpenDetail={openDetail} />
            ))}
          </div>
        </>
      )}

      {canLoadMore && (
        <button type="button" onClick={() => void loadSuppliers(statusFilter, list.nextCursor)} disabled={pending !== null} className={secondaryButton + ' w-full sm:w-auto'}>
          {pending === 'more' ? 'در حال دریافت…' : 'نمایش تأمین‌کنندگان بیشتر'}
        </button>
      )}

      </OfficeList>
      {selectedSupplier && (
        <AdminSupplierDetailView
          supplier={selectedSupplier} detail={detail} detailLoading={detailLoading} detailError={detailError}
          hasDirectShip={hasDirectShip} busyId={busyId} actionError={reasonAction ? null : actionError} actionMessage={actionMessage}
          toPersianDigits={toPersianDigits} onClose={closeDetail} onRetryDetail={() => void loadDetail(selectedSupplier.id)}
          onContract={() => setContractOpen(true)} onApprove={id => void review(id, 'approve')}
          onReject={() => { setActionError(null); setReasonAction('reject'); }}
          onSuspend={() => { setActionError(null); setReasonAction('suspend'); }}
          onReactivate={id => void review(id, 'reactivate')} onToggleDirectShip={id => void decideShipping(id, 'direct', hasDirectShip ? 'disabled' : 'enabled')}
          onShippingDecision={decideShipping}
        />
      )}

      {selectedSupplier && reasonAction && (
        <SupplierReasonDialog
          action={reasonAction} supplier={selectedSupplier} busy={busyId !== null} error={actionError}
          onConfirm={reason => void review(selectedSupplier.id, reasonAction, reason)} onClose={closeReason}
        />
      )}

      {selectedSupplier && contractOpen && (
        <SupplierContractDialog supplier={selectedSupplier} toPersianDigits={toPersianDigits} onClose={() => setContractOpen(false)} />
      )}
    </section>
  );
}
