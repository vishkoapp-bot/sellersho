import { OfficeFacts, OfficeList } from './OfficeList';
import { AmendmentComparison, warehouseDisplay } from './AmendmentComparison';
import { ProductFieldReview, reviewLabel } from './ProductFieldReview';
import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { PendingApprovalItem, ApprovalEntityType } from '../../types';
import { adminApi, PendingApprovalDto } from '../../services/adminApi';
import { isMockMode } from '../../services/apiClient';
import { adminSectionHref, approvalFilters, type ApprovalFilter } from './AdminNavigation';
import { AlertTriangle, ArrowLeft, Check, Clock, DollarSign, Eye, Globe, Inbox, Link2, Package, RefreshCw, Search, ShieldCheck, Store, X } from 'lucide-react';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';

const detailLabels: Record<string, string> = {
  remove: 'حذف تنوع', selection: 'ترکیب ویژگی‌ها', expectedStock: 'موجودی مبنا', price: 'قیمت عمده (تومان)', clear: 'بازگشت به قیمت کالا',
  active: 'فعال', isDefault: 'مدل پیش‌فرض', name: 'نام مدل', taxClass: 'کلاس مالیاتی', shippingClass: 'کلاس حمل‌ونقل',
  new_supplier_base_cost: 'قیمت عمده (تومان)', new_stock: 'موجودی درخواستی', expected_stock: 'موجودی مبنا',
  reason: 'دلیل تغییر', variantId: 'شناسهٔ مدل', isActive: 'فروش فعال', orderedIds: 'ترتیب تصاویر',
  supplierWarehouseId: 'مبدأ ارسال', warehouseId: 'انبار مبدأ', supply_option: 'زمان آماده‌سازی',
  action: 'درخواست', productId: 'شناسهٔ کالا', productIds: 'کالاها', operation: 'مسیر تغییر',
  previous: 'پیش از تغییر', changes: 'مقادیر پیشنهادی', supplyOption: 'زمان آماده‌سازی', models: 'مدل‌ها',
  value: 'مقدار درخواستی', previousValue: 'هنگام ثبت درخواست', currentValue: 'مقدار فعلی', storeName: 'فروشگاه', storeId: 'شناسه فروشگاه',
  kind: 'نوع', priceMode: 'نوع قیمت', priceValue: 'مبلغ یا درصد', capToman: 'سقف (تومان)', linkedProductId: 'شناسه کالای مرتبط', sortOrder: 'ترتیب',
};
const detailLabel = (key: string) => detailLabels[key] ?? reviewLabel('/' + key);
const canDecide = (type: ApprovalEntityType) => isMockMode()
  || ['store_name', 'store_slug', 'custom_domain', 'product_amendment', 'product_addon', 'brand_request', 'warranty_property'].includes(type);

const formatDetailValue = (v: unknown): string => {
  if (v === null || v === undefined) return 'ثبت نشده';
  if (typeof v === 'boolean') return v ? 'بله' : 'خیر';
  if (typeof v === 'number') return v.toLocaleString('fa-IR');
  if (Array.isArray(v)) return v.map(formatDetailValue).join('، ');
  if (typeof v === 'object') return JSON.stringify(v, null, 2);
  return String(v);
};

const isStoreRequest = (type: ApprovalEntityType) => ['store_name', 'store_slug', 'custom_domain'].includes(type);
const matchesFilter = (type: ApprovalEntityType, filter: ApprovalFilter) =>
  filter === 'all' || (filter === 'stores' ? isStoreRequest(type) : type === filter);

const hasChanged = ({ entityType, requestedData: { currentValue, previousValue } }: PendingApprovalItem) =>
  (entityType === 'store_name' || entityType === 'store_slug') && Boolean(currentValue && previousValue && currentValue !== previousValue);

const approveClass = 'inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-brand-deep px-1 text-[13px] font-bold text-white hover:opacity-90 disabled:opacity-50';
const rejectClass = 'inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl border border-rose-200 bg-white px-1 text-[13px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50';

function BrandReview({ item }: { item: PendingApprovalItem }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const data = item.requestedData;
  const download = async () => {
    setBusy(true);
    setError(false);
    try {
      const file = await adminApi.brandDocument(item.id);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = 'brand-document.' + (file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg');
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <section className="supply-form">
    <p>{data.origin === 'iran' ? 'ایرانی' : 'خارجی'} · {data.relation === 'agent' ? 'نمایندگی' : data.relation === 'owner' ? 'مالک' : 'برند عمومی'}</p>
    <p>متقاضی · <bdi>{item.requestedBy}</bdi></p>
    <strong>{data.shared ? 'قابل استفاده برای همهٔ تأمین‌کنندگان' : 'اختصاصی برای همین تأمین‌کننده'}</strong>
    {Boolean(data.website) && <bdi className="break-all">{String(data.website)}</bdi>}
    <p className="whitespace-pre-wrap break-words">{String(data.description || '')}</p>
    {Boolean(data.documentType) && <button className="merchant-button merchant-secondary" type="button" disabled={busy} onClick={download}>
      {busy ? 'در حال دریافت…' : error ? 'تلاش دوباره برای دریافت مدرک' : 'دریافت مدرک'}
    </button>}
    {error && <p role="alert">دریافت مدرک انجام نشد.</p>}
  </section>;
}

const typeLabels: Record<ApprovalEntityType, string> = {
  store_name: 'تغییر نام فروشگاه', store_slug: 'تغییر نشانی فروشگاه', custom_domain: 'اتصال دامنه',
  product_amendment: 'ویرایش کالا', proposed_product: 'پیشنهاد کالا', product_addon: 'محصول مکمل', brand_request: 'ثبت برند', warranty_property: 'ضمانت', payout: 'تسویه',
};
const requestIcons = {
  store_name: Store, store_slug: Link2, custom_domain: Globe, product_amendment: Package, proposed_product: Package,
  product_addon: Package, brand_request: ShieldCheck, warranty_property: ShieldCheck, payout: DollarSign,
};

function StoreComparison({ item }: { item: PendingApprovalItem }) {
  const { currentValue, previousValue, value } = item.requestedData;
  const domain = item.entityType === 'custom_domain';
  const display = (text: unknown) => (
    <bdi dir={item.entityType === 'store_name' ? 'auto' : 'ltr'} className="block text-sm font-bold leading-6 [overflow-wrap:anywhere]">
      {formatDetailValue(text)}
    </bdi>
  );
  return (
    <dl className={domain ? '' : 'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch'}>
      {!domain && <>
        <div className="min-w-0 rounded-xl bg-slate-50 p-2.5 sm:p-3">
          <dt className="mb-1 text-xs font-medium text-slate-600">{currentValue ? 'مقدار فعلی' : 'هنگام ثبت درخواست'}</dt>
          <dd className="text-slate-800">{display(currentValue || previousValue)}</dd>
        </div>
        <ArrowLeft aria-hidden="true" className="mx-1 size-4 self-center text-slate-500 sm:mx-2" />
      </>}
      <div className="min-w-0 rounded-xl border border-brand-border bg-brand-soft p-2.5 sm:p-3">
        <dt className="mb-1 text-xs font-medium text-brand-deep">{domain ? 'دامنهٔ درخواستی' : 'مقدار درخواستی'}</dt>
        <dd className="text-brand-deep">{display(value)}</dd>
      </div>
    </dl>
  );
}

interface InboxProps {
  onDecision?: () => void;
  requestId?: string | null;
  refreshKey?: string;
  filter?: ApprovalFilter;
  defaultFilter?: ApprovalFilter;
  onFilterChange?: (filter: ApprovalFilter) => void;
}

export const AdminApprovalInbox: React.FC<InboxProps> = ({ onDecision, requestId, refreshKey, filter, defaultFilter = 'all', onFilterChange }) => {
  const { unifiedPendingApprovals, approveUnifiedItem, rejectUnifiedItem, toPersianDigits } = useStore();
  const { success, warning, error } = useToast();
  const [localFilter, setLocalFilter] = useState<ApprovalFilter>(defaultFilter);
  const selectedType = filter ?? localFilter;
  const [searchQuery, setSearchQuery] = useState('');
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [inspectingItem, setInspectingItem] = useState<PendingApprovalItem | null>(null);
  const [serverApprovals, setServerApprovals] = useState<PendingApprovalDto[]>([]);
  const [loadError, setLoadError] = useState('');

  const [loading, setLoading] = useState(!isMockMode());
  const reviewing = useRef(false);
  const [decisionError, setDecisionError] = useState('');
  const [deciding, setDeciding] = useState('');
  const generation = useRef(0);

  const fetchApprovals = async () => {
    if (isMockMode()) return;
    const id = ++generation.current;
    setLoading(true);
    try {
      const data = await adminApi.getApprovals('pending');
      if (generation.current !== id) return;
      if (!Array.isArray(data)) throw new Error('پاسخ صندوق معتبر نیست.');
      setServerApprovals(data);
      setLoadError('');
    } catch (err) {
      if (generation.current === id) setLoadError(err instanceof Error ? err.message : 'بارگذاری درخواست‌ها ناموفق بود');
    } finally {
      if (generation.current === id) setLoading(false);
    }
  };

  useEffect(() => {
    if (isMockMode()) return;
    void fetchApprovals();
    const refresh = () => { if (!document.hidden) void fetchApprovals(); };
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      ++generation.current;
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, [refreshKey]);

  const combinedApprovals: PendingApprovalItem[] = [
    ...serverApprovals.map((a): PendingApprovalItem => ({
      id: a.id,
      entityType: a.entityType as ApprovalEntityType,
      targetId: a.targetId,
      title: a.title,
      warehouseNames: a.warehouseNames,
      requestedData: {
        ...a.requestedData,
        ...(a.storeName && { storeName: a.storeName }),
        ...(a.currentValue && { currentValue: a.currentValue }),
      },
      requestedBy: a.requestedBy,
      status: a.status,
      createdAt: a.createdAt ? new Date(a.createdAt).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' }) : 'زمان نامشخص',
    })),
    ...(isMockMode() ? unifiedPendingApprovals : []),
  ];

  const pending = combinedApprovals.filter(item => item.status === 'pending');
  const related = new Map<string, number>();
  for (const item of pending) {
    if (item.entityType !== 'store_name' && item.entityType !== 'store_slug') continue;
    const key = item.entityType + '/' + item.targetId;
    related.set(key, (related.get(key) ?? 0) + 1);
  }
  const filtered = pending.filter((item) => {
    if (requestId) return item.id === requestId;
    if (!matchesFilter(item.entityType, selectedType)) return false;
    if (searchQuery) {
      const q = searchQuery.trim().toLowerCase();
      return [item.title, item.requestedBy, item.targetId, item.id, item.requestedData.storeName, item.requestedData.value, item.requestedData.previousValue, item.requestedData.currentValue]
        .some(value => typeof value === 'string' && value.toLowerCase().includes(q));
    }
    return true;
  });
  const countByType = (type: ApprovalFilter) => pending.filter(item => matchesFilter(item.entityType, type)).length;

  const review = async (item: PendingApprovalItem, status: 'approved' | 'rejected') => {
    if (reviewing.current || !canDecide(item.entityType)) return;
    reviewing.current = true;
    setDecisionError('');
    setDeciding(item.id);
    try {
      let pendingDNS = false;
      if (isMockMode()) {
        if (status === 'approved') approveUnifiedItem(item);
        else rejectUnifiedItem(item, reason.trim());
      } else {
        const result = await adminApi.reviewApproval(item.id, {
          status, ...(status === 'rejected' && { rejectionReason: reason.trim() }),
        });
        pendingDNS = item.entityType === 'custom_domain' && result.dnsVerified !== true;
        setServerApprovals(rows => rows.filter(row => row.id !== item.id));
        onDecision?.();
        void fetchApprovals();
      }
      if (status === 'rejected') warning(`درخواست «${item.title}» رد شد.`);
      else if (pendingDNS) warning('درخواست تأیید شد. فعال‌سازی دامنه هنوز به تأیید تنظیمات DNS نیاز دارد.');
      else success(`درخواست «${item.title}» تأیید و در سیستم اعمال شد.`);
      setInspectingItem(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'ثبت تصمیم تأیید نشد.';
      setDecisionError(message);
      error(message);
      void fetchApprovals();
    } finally {
      reviewing.current = false;
      setDeciding('');
    }
  };

  const selectFilter = onFilterChange ?? setLocalFilter;
  const storeFilter = selectedType === 'stores' || (selectedType !== 'all' && isStoreRequest(selectedType));
  const countLabel = (type: ApprovalFilter) =>
    loadError || (loading && !serverApprovals.length) ? '' : toPersianDigits(countByType(type));
  const openDetails = (item: PendingApprovalItem, reject = false) => {
    setReason('');
    setDecisionError('');
    setRejecting(reject);
    setInspectingItem(item);
  };
  const closeDetails = () => setInspectingItem(null);

  return (
    <div className="space-y-4 pb-6">
      <OfficeList rows={filtered} action="بررسی درخواست" open={item => openDetails(item)}
        render={item => <>
          <OfficeFacts title={item.title} rows={[
            ['نوع درخواست', typeLabels[item.entityType] ?? item.entityType], ['زمان ثبت', item.createdAt],
          ]} />
          {isStoreRequest(item.entityType) && <StoreComparison item={item} />}
          {hasChanged(item) && <p className="text-amber-900">مقدار فعلی پس از ثبت این درخواست تغییر کرده است.</p>}
        </>}>
      <div className="panel-surface space-y-3 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Inbox className="size-5 text-brand-deep" aria-hidden="true" /> صندوق تأیید درخواست‌ها
          </h2>
          {!isMockMode() && (
            <button type="button" onClick={fetchApprovals} disabled={loading || !!deciding} aria-label="به‌روزرسانی"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-border px-2 text-xs font-bold text-brand-deep hover:bg-brand-soft disabled:opacity-60 sm:px-3">
              <RefreshCw className={loading ? 'size-4 motion-safe:animate-spin' : 'size-4'} aria-hidden="true" />
              <span className="hidden sm:inline">به‌روزرسانی</span>
            </button>
          )}
        </div>
        {requestId ? <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>درخواست انتخاب‌شده از اعلان</span>
          <button type="button" onClick={() => selectFilter('all')} className="min-h-11 rounded-xl bg-brand-soft px-3 font-bold text-brand-deep">مشاهدهٔ کل صندوق</button>
        </div> : <div className="flex min-w-0 flex-col gap-2 xl:flex-row xl:items-center">
          <div className="flex shrink-0 items-center gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="نوع درخواست">
            {(['all', 'stores'] as const).map(type => {
              const active = type === 'stores' ? storeFilter : !storeFilter;
              const count = countLabel(type);
              return (
                <button type="button" key={type} aria-pressed={active} onClick={() => selectFilter(type)}
                  className={`inline-flex min-h-10 grow items-center justify-center gap-1.5 rounded-lg px-1.5 text-xs font-bold sm:px-3 ${active ? 'bg-brand-deep text-white' : 'text-slate-700 hover:bg-white'}`}>
                  {approvalFilters[type]}
                  {count !== '' && <span className={`min-w-5 rounded-md px-1 text-center tabular-nums leading-5 ${active ? 'bg-white/15' : 'bg-white'}`}>{count}</span>}
                </button>
              );
            })}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2 min-[390px]:flex-row">
            <label className="relative flex min-w-0 flex-1 items-center">
              <Search aria-hidden="true" className="pointer-events-none absolute start-3 size-4 text-slate-500" />
              <input type="search" placeholder="نام فروشگاه، نشانی یا شناسه" value={searchQuery}
                onChange={event => setSearchQuery(event.target.value)} aria-label="جستجوی درخواست‌ها"
                className="min-h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white pe-2 ps-9 text-[13px] text-slate-900 placeholder:text-slate-500 focus-visible:outline-brand" />
            </label>
            <select aria-label="فیلتر نوع درخواست" className="min-h-11 max-w-full rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 min-[390px]:w-36 sm:w-44"
              value={selectedType} onChange={e => selectFilter(e.target.value as ApprovalFilter)}>
              {(Object.keys(approvalFilters) as ApprovalFilter[]).map(type => {
                const count = countLabel(type);
                return <option key={type} value={type}>{type === 'all' ? 'همهٔ انواع' : approvalFilters[type]}{count !== '' ? ` (${count})` : ''}</option>;
              })}
            </select>
          </div>
        </div>}
      </div>
      {loadError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm leading-7 text-rose-800">
        <p>دریافت درخواست‌ها ناموفق بود. {loadError}</p>
        <button type="button" onClick={fetchApprovals} className="min-h-11 rounded-lg bg-rose-700 px-4 text-xs font-bold text-white">تلاش مجدد</button>
      </div>}
      {filtered.length === 0 && loading ? <p role="status">در حال دریافت درخواست‌ها…</p> : filtered.length === 0 && loadError ? null : filtered.length === 0 ? (
        <div className="panel-surface p-6 text-center text-sm text-slate-600" role="status">
          <Inbox className="mx-auto mb-3 size-7 text-brand-deep" aria-hidden="true" />
          {requestId ? 'این درخواست دیگر در صف بررسی نیست.' : searchQuery.trim() ? 'درخواستی با این جست‌وجو پیدا نشد.' : 'درخواستی در این صف وجود ندارد.'}
          {(searchQuery.trim() || selectedType !== 'all') && <button type="button" className="mx-auto block min-h-11 font-bold text-brand-deep" onClick={() => {
            setSearchQuery('');
            selectFilter('all');
          }}>نمایش همهٔ درخواست‌ها</button>}
        </div>
      ) : (
        <div className="admin-requests grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {filtered.map(item => {
            const sameField = related.get(item.entityType + '/' + item.targetId) ?? 0;
            const Icon = requestIcons[item.entityType] ?? Inbox;
            const store = isStoreRequest(item.entityType);
            const label = typeLabels[item.entityType] ?? item.entityType;
            const storeName = store && item.requestedData.storeName;
            const outdated = hasChanged(item);
            return (
              <article key={item.id} data-office-row={item.id} aria-label={item.title} className="panel-surface flex min-w-0 flex-col gap-3 p-3.5 sm:p-4">
                <header className="flex items-center gap-2.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep">
                    <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-extrabold leading-6 text-slate-900 [overflow-wrap:anywhere]">{typeof storeName === 'string' && storeName ? storeName : item.title}</h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-slate-600">
                      <span>{label}</span>
                      <span className="inline-flex items-center gap-1 tabular-nums"><Clock className="size-3" aria-hidden="true" />{item.createdAt}</span>
                    </div>
                  </div>
                  <button type="button" onClick={() => openDetails(item)} aria-label={`مشاهده جزئیات ${item.title}`}
                    className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-lg text-xs font-bold text-brand-deep hover:bg-brand-soft">
                    <Eye className="size-4" aria-hidden="true"/><span className="hidden sm:inline">جزئیات</span>
                  </button>
                </header>
                {item.entityType === 'brand_request' ? <p>مدارک و اجازهٔ استفاده از برند را بررسی کنید.</p> :
                item.entityType === 'product_amendment' ? <p>تغییر پیشنهادی هنوز منتشر نشده است.</p> :
                  store ? <StoreComparison item={item} /> : item.entityType === 'proposed_product' ? (
                  <p className="text-sm leading-7 text-slate-600">برای تأیید نهایی، ابتدا فیلدهای کالا را بازبینی کنید.</p>
                ) : (
                  <dl className="space-y-1 rounded-xl bg-slate-50 p-3 text-xs leading-6">
                    {Object.entries(item.requestedData).slice(0, 3).map(([key, value]) => <div key={key} className="flex flex-wrap justify-between gap-x-3">
                      <dt className="text-slate-600">{detailLabel(key)}</dt>
                      <dd className="min-w-0 font-bold text-slate-800 [overflow-wrap:anywhere]">{typeof value === 'object' && value !== null ? 'مشاهده در جزئیات' : formatDetailValue(warehouseDisplay(item, key, value))}</dd>
                    </div>)}
                  </dl>
                )}
                {(sameField > 1 || outdated) && <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-2.5 py-2 text-xs leading-6 text-amber-900">
                  <AlertTriangle aria-hidden="true" className="mt-1 size-4 shrink-0" />
                  <p>{outdated ? 'مقدار فعلی پس از ثبت این درخواست تغییر کرده است.' : `${toPersianDigits(sameField)} درخواست برای همین تغییر باز است. زمان ثبت را بررسی کنید.`}</p>
                </div>}
                <div className="mt-auto flex items-center gap-2">
                  {item.entityType === 'product_amendment' ? (
                    <button type="button" onClick={() => openDetails(item)} className={approveClass}>مقایسه و بررسی تغییر</button>
                  ) : item.entityType === 'proposed_product' ? (
                    <button type="button" onClick={() => openDetails(item)} className={approveClass}>بازبینی فیلدها</button>
                  ) : item.entityType === 'brand_request' ? (
                    <button type="button" onClick={() => openDetails(item)} className={approveClass}>بررسی برند</button>
                  ) : !canDecide(item.entityType) ? (
                    item.entityType === 'payout'
                      ? <a className="min-h-11 flex-1 py-2 text-sm font-bold text-brand-deep underline" href={adminSectionHref('finance-payouts')}>بررسی در بخش تسویه شبا</a>
                      : <span className="text-sm text-slate-600">این درخواست از این صندوق قابل بررسی نیست.</span>
                  ) : <>
                    <button type="button" disabled={!!deciding || outdated} onClick={() => review(item, 'approved')} className={approveClass}>
                      <Check className="size-4" aria-hidden="true" /> {deciding === item.id ? 'در حال ثبت…' : 'تأیید و اعمال'}
                    </button>
                    <button type="button" disabled={!!deciding} onClick={() => openDetails(item, true)} className={rejectClass}>
                      <X className="size-4" aria-hidden="true" /> رد درخواست
                    </button>
                  </>}
                </div>
              </article>
            );
          })}
        </div>
      )}
      </OfficeList>
      {inspectingItem?.entityType === 'proposed_product' && <ProductFieldReview id={inspectingItem.id} onClose={closeDetails} onUpdated={async () => {onDecision?.(); await fetchApprovals();}} />}
      {inspectingItem && inspectingItem.entityType !== 'proposed_product' && (
        <SupplierDialog wide={inspectingItem.entityType === 'product_amendment'} titleId="approval-details-title"  onDismiss={deciding ? undefined : closeDetails}>
          <SupplierDialogHeading id="approval-details-title" title={rejecting ? 'رد درخواست' : inspectingItem.entityType === 'product_amendment' ? 'بررسی ویرایش کالا' : 'جزئیات درخواست'} onClose={closeDetails} busy={!!deciding} />
          <p className="mb-3 text-sm font-bold leading-6 text-slate-900 [overflow-wrap:anywhere]">{inspectingItem.title}</p>
          {isStoreRequest(inspectingItem.entityType) && <StoreComparison item={inspectingItem} />}
          {inspectingItem.entityType === 'product_amendment' ? <AmendmentComparison key={inspectingItem.id} item={inspectingItem} label={detailLabel} /> :
          inspectingItem.entityType === 'brand_request' ? <BrandReview item={inspectingItem} /> :
          <dl className="my-3 divide-y divide-slate-100 text-xs leading-6">
            {[
              ['شناسهٔ درخواست', inspectingItem.id], ['متقاضی', inspectingItem.requestedBy], ['زمان ثبت', inspectingItem.createdAt],
              ...Object.entries(inspectingItem.requestedData)
                .filter(([key]) => !isStoreRequest(inspectingItem.entityType) || !['value','currentValue'].includes(key))
                .map(([key, value]) => [detailLabel(key), formatDetailValue(warehouseDisplay(inspectingItem, key, value))]),
            ].map(([name, value], index) => (
              <div key={index} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                <dt className="text-slate-600">{name}</dt>
                <dd dir="auto" className="min-w-0 whitespace-pre-wrap font-bold text-slate-900 [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>}
          <div className={inspectingItem.entityType === 'product_amendment' ? 'sticky -bottom-4 -mb-4 z-10 border-t border-brand-border bg-white pb-4 pt-3 sm:-bottom-5 sm:-mb-5 sm:pb-5' : undefined}>
          {decisionError && <p role="alert">{decisionError}</p>}
          {rejecting && <label className="mb-4 block text-sm font-bold text-slate-800">دلیل رد برای متقاضی (اختیاری)
            <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3}
              className="mt-2 block w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal leading-7" />
          </label>}
          {canDecide(inspectingItem.entityType) && <div className="flex items-center gap-2">
            {rejecting ? <>
              <button type="button" disabled={!!deciding} className={rejectClass} onClick={() => review(inspectingItem, 'rejected')}>ثبت رد درخواست</button>
              <button type="button" disabled={!!deciding} className="min-h-11 flex-1 rounded-xl text-sm font-bold text-slate-700 hover:bg-slate-100" onClick={() => inspectingItem.entityType === 'product_amendment' ? setRejecting(false) : closeDetails()}>انصراف</button>
            </> : <>
              <button type="button" disabled={!!deciding || hasChanged(inspectingItem)} className={approveClass} onClick={() => review(inspectingItem, 'approved')}>تأیید درخواست</button>
              <button type="button" disabled={!!deciding} className={rejectClass} onClick={() => setRejecting(true)}>رد درخواست</button>
            </>}
          </div>}
          </div>
        </SupplierDialog>
      )}
    </div>
  );
};
