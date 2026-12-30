import { OfficeFacts, OfficeList } from './OfficeList';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { approvalHref } from './AdminNavigation';
import { ProductFieldReview } from './ProductFieldReview';
import { ApiError, apiRequest, isMockMode } from '../../services/apiClient';
import { adminApi, type PendingApprovalDto } from '../../services/adminApi';
import { mapAdminProposal, AdminProposal } from '../../services/adminProposal';
import { useAuth } from '../../context/AuthContext';
import { useProducts } from '../../context/ProductContext';
import type { Product, ProposedProduct } from '../../types';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { ArrowLeft, Eye, Package, RefreshCw, Search } from 'lucide-react';
import { normalizePersianText } from '../../utils/routing';
import { RouteLoading } from '../common/RouteLoading';

type ProposalFilter = ProposedProduct['status'] | 'all';
type QueueProposal = ProposedProduct & Partial<Pick<AdminProposal, 'variants'>>;
type ActiveCatalogProduct = Pick<Product, 'id' | 'title' | 'category' | 'image' | 'isOriginal' | 'supplierId' | 'supplierName'>;
const CENTRAL_CATALOG_SOURCE = 'فروشگاه مرکزی سلرشو';
const proposalStatus = {
  pending: { label: 'در انتظار بررسی', className: 'bg-amber-50 text-amber-900' },
  approved: { label: 'تأییدشده', className: 'bg-emerald-50 text-emerald-800' },
  rejected: { label: 'ردشده', className: 'bg-rose-50 text-rose-800' },
};
const secondaryButton = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50';
const primaryButton = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-deep px-3 py-2 text-sm font-bold text-white hover:bg-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
const filterControl = 'min-h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-800 focus-visible:outline-2 focus-visible:outline-brand sm:text-sm';
const normalizeCatalogSearch = (value: string) => normalizePersianText(value.normalize('NFD').replace(/\p{M}/gu, ''))
  .toLowerCase().replace(/[\s\u200c]+/g, ' ').trim();
const catalogSourceLabel = (product: ActiveCatalogProduct) =>
  product.supplierName?.trim() || (product.supplierId?.trim() ? 'تأمین‌کننده ثبت‌شده' : CENTRAL_CATALOG_SOURCE);

const AdminProductEditor = React.lazy(() => import('./AdminProductEditor'));

export const AdminCatalogTab: React.FC<{ canEdit?: boolean }> = ({ canEdit = false }) => {
  const [editing, setEditing] = useState('');
  const {
    products,
    proposedProducts: localProposals,
    rejectProposedProduct,
    toggleProductOriginality,
    formatPrice,
    toPersianDigits,
    setActiveView,
  } = useStore();
  const { success, error } = useToast();
  const {authToken} = useAuth();
  const {fetchProducts} = useProducts();
  const [serverProposals,setServerProposals] = useState<AdminProposal[]>([]);
  const [loading,setLoading] = useState(false);
  const [loadError,setLoadError] = useState('');
  // D2 (Batch 4a): dedupe semantics — skip-first, abort-only-background.
  // inFlightRef holds the one in-flight proposals fetch (kind + controller).
  // A background (focus/interval) refresh skips while any fetch is in
  // flight, so it can never re-trigger the spinner over a settled state.
  // A user-initiated refresh aborts a stale *background* fetch only — it
  // never aborts the initial load or another user refresh. A refresh after
  // a saved decision replaces older reads so they cannot restore stale status. A generation id
  // keeps a superseded request from clearing the new request's loading.
  const inFlightRef = useRef<{ kind: 'background' | 'foreground'; controller: AbortController; id: number } | null>(null);
  const [amendments, setAmendments] = useState<PendingApprovalDto[] | null>([]);
  const requestSeqRef = useRef(0);
  const lastFetchAtRef = useRef(0);
  const [hasLoaded,setHasLoaded] = useState(false);
  const refreshProposals = async (opts?: { background?: boolean; afterDecision?: boolean }) => {
    if (isMockMode() || !authToken) return;
    const inFlight = inFlightRef.current;
    if (inFlight) {
      if (opts?.background) return;
      if (inFlight.kind !== 'background' && !opts?.afterDecision) return;
      inFlight.controller.abort();
      inFlightRef.current = null;
    }
    const kind = opts?.background ? 'background' : 'foreground';
    const controller = new AbortController();
    const id = ++requestSeqRef.current;
    inFlightRef.current = { kind, controller, id };
    lastFetchAtRef.current = Date.now();
    const startedAt = performance.now();
    setLoading(true);setLoadError('');
    if (canEdit) {
      void adminApi.getApprovals('pending').then(items => {
        if (!controller.signal.aborted && requestSeqRef.current === id) {
          setAmendments(items.filter(item => item.entityType === 'product_amendment'));
        }
      }).catch(() => {
        if (!controller.signal.aborted && requestSeqRef.current === id) setAmendments(null);
      });
    }
    try {
      const rows = await apiRequest<Record<string,any>[]>('/admin/products/proposals',{method:'GET',auth:true,signal: controller.signal});
      if (inFlightRef.current?.id !== id) return;
      setServerProposals(rows.map(row => ({
        ...mapAdminProposal(row),
        createdAt: row.created_at ?? row.createdAt,
        reviewedAt: row.reviewed_at ?? row.reviewedAt,
      })));
      setHasLoaded(true);
    }
    catch(e) {
      if (controller.signal.aborted) return;
      const msg = e instanceof ApiError && e.status === 401
        ? 'نشست شما پایان یافته است. دوباره وارد شوید.'
        : 'دریافت درخواست‌ها کامل نشد.';
      const elapsedSeconds = Math.round((performance.now() - startedAt) / 1000);
      const connectionDelay = e instanceof ApiError && e.status === 0 && elapsedSeconds > 0;
      setLoadError(connectionDelay ? `پس از ${toPersianDigits(elapsedSeconds)} ثانیه، پاسخی از سرور دریافت نشد.` : msg);
    }
    finally { if (inFlightRef.current?.id === id) { inFlightRef.current = null; setLoading(false); } }
  };
  const [inspectingItem, setInspectingItem] = useState<ProposedProduct | null>(null);
  const [pendingOriginality, setPendingOriginality] = useState<ActiveCatalogProduct | null>(null);
  const [savingOriginality, setSavingOriginality] = useState(false);
  const [originalityError, setOriginalityError] = useState('');
  const [publishedIds, setPublishedIds] = useState<Set<string>>(() => new Set());
  const [inactive, setInactive] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogLimit, setCatalogLimit] = useState(10);
  const [catalogQualityOnly, setCatalogQualityOnly] = useState(false);
  const [failedCatalogImages, setFailedCatalogImages] = useState<Set<string>>(() => new Set());
  const [activeCatalog, setActiveCatalog] = useState<ActiveCatalogProduct[]>([]);
  const [activeCatalogLoading, setActiveCatalogLoading] = useState(false);
  const [activeCatalogError, setActiveCatalogError] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const saveOriginality = async () => {
    if (!pendingOriginality || savingOriginality) return;
    const { id } = pendingOriginality;
    const isOriginal = pendingOriginality.isOriginal === false;
    setSavingOriginality(true);
    setOriginalityError('');
    try {
      if (isMockMode()) {
        toggleProductOriginality(id, isOriginal);
      } else {
        const saved = await apiRequest<{ success: boolean; id: string; isOriginal: boolean }>(
          `/admin/products/${encodeURIComponent(id)}/originality`,
          { method: 'PATCH', auth: true, body: JSON.stringify({ isOriginal }) },
        );
        if (saved?.success !== true || saved.id !== id || saved.isOriginal !== isOriginal) {
          throw new Error('Invalid originality acknowledgement');
        }
        setActiveCatalog(items => items.map(item => item.id === id ? { ...item, isOriginal } : item));
        void fetchProducts();
      }
      setPendingOriginality(null);
      success('وضعیت اصالت کالا تغییر کرد.');
    } catch {
      setOriginalityError('ذخیرهٔ وضعیت اصالت تأیید نشد. دوباره تلاش کنید.');
    } finally {
      setSavingOriginality(false);
    }
  };
  useEffect(() => {
    if (isMockMode() || !authToken) return;
    const controller = new AbortController();
    setActiveCatalogLoading(true);
    setActiveCatalogError(false);
    apiRequest<ActiveCatalogProduct[]>('/admin/products/active-catalog' + (inactive && canEdit ? '?inactive=1' : ''), { auth: true, signal: controller.signal })
      .then(items => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(items)) throw new Error('Invalid active catalog response');
        setActiveCatalog(items);
      })
      .catch(() => { if (!controller.signal.aborted) setActiveCatalogError(true); })
      .finally(() => { if (!controller.signal.aborted) setActiveCatalogLoading(false); });
    return () => controller.abort();
  }, [authToken, catalogRevision, inactive, canEdit]);
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const catalogHeading = useRef<HTMLHeadingElement>(null);
  // Pause the 30 s auto-refresh while a review modal / confirm dialog is open,
  // so the list never reorders under the reviewer.
  const modalOpenRef = useRef(false);
  useEffect(() => { modalOpenRef.current = !!inspectingItem || !!pendingOriginality; }, [inspectingItem, pendingOriginality]);
  useEffect(()=>{
    void refreshProposals();
    // D2: the 30 s interval is the refresh cadence; window-focus only
    // re-triggers when the last fetch started over 10 s ago, so refocus
    // bursts during a live session cannot restart the spinner.
    const onFocus=()=>{ if (modalOpenRef.current) return; if (Date.now() - lastFetchAtRef.current < 10000) return; void refreshProposals({background:true}); };
    window.addEventListener('focus',onFocus);
    const timer=window.setInterval(onFocus,30000);
    return ()=>{window.removeEventListener('focus',onFocus);window.clearInterval(timer);};
  },[authToken]);
  const proposedProducts: QueueProposal[] = isMockMode() ? localProposals : serverProposals;

  // Requirement 16: Multi-Filter Search Bar
  const [searchQuery, setSearchQuery] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<ProposalFilter>('pending');

  const supplierOptions = Array.from(new Map(proposedProducts.map(p => [p.supplierId, p.supplierName])).entries());
  const filtersActive = searchQuery.trim() !== '' || supplierFilter !== 'all' || statusFilter !== 'pending';
  const clearFilters = () => { setSearchQuery(''); setSupplierFilter('all'); setStatusFilter('pending'); };

  const searchTerm = normalizeCatalogSearch(searchQuery);
  const matchingProposals = proposedProducts.filter((p) => {
    if (statusFilter !== 'all' && p.status !== statusFilter) return false;
    if (supplierFilter !== 'all' && p.supplierId !== supplierFilter) return false;
    if (!searchTerm) return true;
    const variantIds = (p.variants ?? []).map(v => String(v.id ?? v.sku ?? '')).join(' ');
    return [p.id, p.title, p.barcode, p.supplierName, p.supplierId, p.category, variantIds]
      .some(value => value && normalizeCatalogSearch(value).includes(searchTerm));
  });

  const catalogProducts = isMockMode() ? products : activeCatalog;
  const sharedCatalogImages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const product of catalogProducts) {
      const image = product.image?.trim();
      if (image) counts.set(image, (counts.get(image) ?? 0) + 1);
    }
    return counts;
  }, [catalogProducts]);
  const catalogQuality = (product: ActiveCatalogProduct) => {
    const image = product.image?.trim();
    return [
      !product.title?.trim() && 'عنوان ندارد',
      !image && 'تصویر ندارد',
      image && failedCatalogImages.has(image) && 'تصویر باز نشد',
      image && (sharedCatalogImages.get(image) ?? 0) > 1 && 'تصویر مشترک با کالای دیگر',
    ].filter(Boolean);
  };
  const flaggedCatalogCount = catalogProducts.filter(product => catalogQuality(product).length > 0).length;
  const findInActiveCatalog = (productId: string) => {
    setInactive(false);
    setCatalogSearch(productId);
    setCatalogQualityOnly(false);
    setCatalogLimit(10);
    catalogHeading.current?.focus();
  };
  const isFreshlyApprovedProduct = (product: ActiveCatalogProduct) => proposedProducts.some(q => {
    if (q.productId !== product.id) return false;
    if (publishedIds.has(q.id)) return true;
    if (q.status === 'approved' && q.reviewedAt) {
      const t = new Date(q.reviewedAt).getTime();
      return !Number.isNaN(t) && Date.now() - t < 24 * 3600 * 1000;
    }
    return false;
  });
  const handleModalUpdated = (status?: ProposedProduct['status'], productId?: string) => {
    if (inspectingItem && status) {
      const { id } = inspectingItem;
      setServerProposals(rows => rows.map(row => row.id === id ? { ...row, status, productId: productId ?? row.productId } : row));
      if (status === 'approved') {
        setPublishedIds(ids => new Set(ids).add(id));
        setCatalogRevision(revision => revision + 1);
      }
    }
    void refreshProposals({ afterDecision: true });
    void fetchProducts().catch(() => {});
  };
  const rejectProposal = async (item: ProposedProduct, reason: string) => {
    if (isMockMode()) rejectProposedProduct(item, reason);
    else await adminApi.reviewApproval(item.id, { status: 'rejected', rejectionReason: reason });
  };
  const catalogTerm = normalizeCatalogSearch(catalogSearch);
  const exactCatalogProduct = catalogTerm && catalogProducts.find(product => normalizeCatalogSearch(product.id) === catalogTerm);
  const matchedCatalog = exactCatalogProduct ? [exactCatalogProduct] : catalogTerm
    ? catalogProducts.filter(product => [product.id, product.title, product.category, product.supplierName, product.supplierId, catalogSourceLabel(product)]
      .some(value => value && normalizeCatalogSearch(value).includes(catalogTerm)))
    : catalogProducts;
  const filteredCatalog = catalogQualityOnly ? matchedCatalog.filter(product => catalogQuality(product).length > 0) : matchedCatalog;
  const visibleCatalog = filteredCatalog.slice(0, catalogLimit);

  if (editing && canEdit) return <React.Suspense fallback={<p role="status">در حال آماده‌سازی فرم…</p>}>
    <AdminProductEditor key={editing} id={editing} cancel={() => setEditing('')} saved={() => {
      setEditing('');
      setCatalogRevision(n => n + 1);
      void fetchProducts();
      success('تغییرات کالا منتشر شد.');
    }} />
  </React.Suspense>;

  return (
    <div className="space-y-4">
      <OfficeList rows={matchingProposals} action="بازبینی کالا" open={item => setInspectingItem(item)}
        render={item => <OfficeFacts title={item.title} image={item.imageUrl || undefined} rows={[
          ['تأمین‌کننده', item.supplierName], ['دسته‌بندی', item.category || '—'],
          ['قیمت عمده', formatPrice(item.proposedCost) + ' تومان'],
          ['تنوع‌ها', toPersianDigits(item.variants?.length ?? 0)],
          ['وضعیت', (proposalStatus[item.status] ?? proposalStatus.pending).label],
        ]} />}>
      <section aria-labelledby="admin-catalog-queue" className="panel-surface space-y-3 p-3 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 id="admin-catalog-queue" ref={queueHeading} tabIndex={-1} className="text-base font-extrabold leading-7 text-slate-900 focus-visible:outline-brand">صف بازبینی کالا</h2>
            {canEdit && <a className={secondaryButton} href={approvalHref('product_amendment')}>درخواست‌های ویرایش کالا</a>}
          </div>
          <button type="button" onClick={() => void refreshProposals()} disabled={loading} className={secondaryButton}>
            <RefreshCw aria-hidden="true" className="size-4 shrink-0" /> به‌روزرسانی صف بازبینی
          </button>
        </div>

        {canEdit && amendments === null && <p role="alert">دریافت درخواست‌های ویرایش ناموفق بود. صف را به‌روزرسانی کنید.</p>}
        {canEdit && !!amendments?.length && <section aria-label="ویرایش‌های در انتظار بررسی">
          <h3 className="font-bold">ویرایش‌های در انتظار بررسی ({toPersianDigits(amendments.length)})</h3>
          <ul className="divide-y divide-brand-border">
            {amendments.map(item => <li key={item.id}>
              <a className="flex min-h-11 items-center justify-between gap-2 break-words hover:underline"
                href={approvalHref('product_amendment') + '&request=' + encodeURIComponent(item.id)}>
                <span>{item.title}</span><span className="shrink-0 font-bold">مشاهدهٔ تغییرات</span>
              </a>
            </li>)}
          </ul>
        </section>}

        <div className="grid min-w-0 grid-cols-2 gap-2.5 rounded-lg bg-brand-bg p-2 sm:p-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <label className="col-span-2 min-w-0 space-y-1 text-xs font-bold text-slate-700 lg:col-span-1">
            <span>جستجو</span>
            <span className="relative block">
              <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-3.5 size-4 text-slate-500" />
              <input type="search" aria-label="جستجوی صف بازبینی" placeholder="نام کالا، شمارهٔ درخواست یا تأمین‌کننده" value={searchQuery}
                onChange={event => setSearchQuery(event.target.value)} className={filterControl + ' ps-9'} />
            </span>
          </label>
          <label className="min-w-0 space-y-1 text-xs font-bold text-slate-700">
            <span>وضعیت</span>
            <select value={statusFilter} onChange={event => setStatusFilter(event.target.value as ProposalFilter)}
              className={filterControl} aria-label="فیلتر وضعیت">
              <option value="all">همه وضعیت‌ها</option>
              {Object.entries(proposalStatus).map(([status, details]) => <option key={status} value={status}>{details.label}</option>)}
            </select>
          </label>
          <label className="min-w-0 space-y-1 text-xs font-bold text-slate-700">
            <span>تأمین‌کننده</span>
            <select value={supplierFilter} onChange={event => setSupplierFilter(event.target.value)}
              className={filterControl} aria-label="فیلتر تأمین‌کننده">
              <option value="all">همه تأمین‌کنندگان</option>
              {supplierOptions.map(([supplierId, supplierName]) => <option key={supplierId} value={supplierId}>{supplierName}</option>)}
            </select>
          </label>
        </div>

        {(loading || !loadError || hasLoaded || filtersActive) && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            {loading ? (
              <RouteLoading label={hasLoaded ? 'در حال به‌روزرسانی…' : 'در حال دریافت درخواست‌ها…'} compact />
            ) : (!loadError || hasLoaded) && (
              <p role="status" className="text-sm leading-6 text-[var(--ui-muted)]">{toPersianDigits(matchingProposals.length)} پیشنهاد</p>
            )}
            {filtersActive && <button type="button" onClick={clearFilters}
              className="min-h-11 rounded-lg px-2 text-sm font-bold text-brand-deep hover:bg-brand-bg">پاک کردن فیلترها</button>}
          </div>
        )}
        {loadError && (
          <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm leading-7 text-rose-900">
            <p className="font-bold">بارگذاری صف بازبینی ناموفق بود.</p>
            <p>{loadError}</p>
            <button type="button" onClick={() => void refreshProposals()} className={secondaryButton}>تلاش مجدد</button>
          </div>
        )}
        {!loading && !loadError && matchingProposals.length === 0 &&
          <p className="rounded-lg border border-brand-border bg-brand-bg p-4 text-center text-sm leading-7 text-[var(--ui-muted)]">درخواستی با این فیلترها وجود ندارد.</p>}

        <div className="space-y-2.5">
          {matchingProposals.map(item => {
            const status = proposalStatus[item.status] ?? proposalStatus.pending;
            const submittedAt = item.submittedAt ?? item.createdAt;
            const variants = item.variants?.length ?? 0;
            const reviewLabel = item.status === 'approved' ? 'مشاهده بازبینی' : 'بازبینی';
            const publishedProductId = item.productId;
            return (
              <article key={item.id} data-office-row={item.id} className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:flex sm:items-start sm:justify-between sm:gap-4 sm:space-y-0">
                <div className="flex min-w-0 items-start gap-3">
                  {item.imageUrl
                    ? <img src={item.imageUrl} alt="" loading="lazy" className="product-media-surface size-12 shrink-0 rounded-xl border border-slate-200 object-cover" />
                    : <span className="grid size-12 shrink-0 place-items-center rounded-xl border border-brand-border bg-brand-bg text-brand-deep"><Package aria-hidden="true" className="size-5" /></span>}
                  <div className="min-w-0 space-y-1">
                    <h3 className="font-extrabold leading-6 [overflow-wrap:anywhere]">{item.title}</h3>
                    <p className="text-sm leading-6 text-slate-600 [overflow-wrap:anywhere]">{item.supplierName}{item.category && <> · {item.category}</>}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-6 text-slate-600">
                      {variants > 0 && <span>{toPersianDigits(variants)} تنوع</span>}
                      {submittedAt && <time dateTime={submittedAt}>{new Date(submittedAt).toLocaleDateString('fa-IR')}</time>}
                      <span>قیمت عمده <strong className="text-slate-800">{formatPrice(item.proposedCost)} تومان</strong></span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-col items-stretch gap-2 sm:shrink-0 sm:items-end">
                  <span className={'self-start rounded-full px-2.5 py-1 text-xs font-bold sm:self-auto ' + status.className}>{status.label}</span>
                  <button type="button" aria-label={reviewLabel + ' ' + item.title} onClick={() => setInspectingItem(item)}
                    className={item.status === 'pending' ? primaryButton : secondaryButton}>
                    {reviewLabel} <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
                  </button>
                  {canEdit && item.status === 'approved' && publishedProductId &&
                    <button type="button" className={secondaryButton} onClick={() => setEditing(publishedProductId)}>ویرایش کالای تأییدشده</button>}
                  {item.status === 'approved' && (publishedProductId
                    ? <button type="button" onClick={() => findInActiveCatalog(publishedProductId)} className={secondaryButton}>یافتن در کاتالوگ فعال</button>
                    : <p className="text-xs text-slate-600">شناسه کالای منتشرشده در دسترس نیست.</p>)}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      </OfficeList>
      <section aria-labelledby="admin-active-catalog" className="panel-surface space-y-3 p-3 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 ref={catalogHeading} id="admin-active-catalog" tabIndex={-1} className="scroll-mt-24 text-base font-extrabold text-slate-900">{inactive ? 'کالاهای غیرفعال' : 'کاتالوگ فعال'}</h2>
          <span className="text-xs text-slate-600">نمایش {toPersianDigits(visibleCatalog.length)} از {toPersianDigits(filteredCatalog.length)} کالا</span>
        </div>
        {canEdit && <label className="flex min-h-11 items-center gap-2 font-bold">
          <input type="checkbox" checked={inactive} onChange={event => {
            setInactive(event.target.checked); setCatalogLimit(10); setActiveCatalog([]);
          }} />نمایش کالاهای غیرفعال
        </label>}
        <p className="text-sm leading-6 text-slate-600">وضعیت اصالت کالا در همهٔ ویترین‌ها نمایش داده می‌شود.</p>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-3.5 size-4 text-slate-500" />
          <input type="search" aria-label={inactive ? 'جست‌وجوی کالاهای غیرفعال' : 'جستجوی کاتالوگ فعال'} placeholder="نام کالا، دسته، تأمین‌کننده یا فروشگاه مرکزی" value={catalogSearch}
            onChange={event => { setCatalogSearch(event.target.value); setCatalogLimit(10); }} className={filterControl + ' ps-9'} />
        </div>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-slate-800">
          <input type="checkbox" checked={catalogQualityOnly} className="size-4 accent-[var(--shop-forest)]"
            onChange={event => { setCatalogQualityOnly(event.target.checked); setCatalogLimit(10); }} />
          نیازمند بازبینی عنوان یا تصویر ({toPersianDigits(flaggedCatalogCount)})
        </label>
        {catalogQualityOnly && <p className="text-sm leading-6 text-slate-600">عنوان و تصویر را با مشخصات و دارایی تأییدشدهٔ همان کالا تطبیق دهید. تصویر مشترک می‌تواند برای برخی کالاها درست باشد.</p>}

        <div className="space-y-2">
          {activeCatalogLoading && <p role="status" className="text-sm text-slate-600">{inactive ? 'در حال دریافت کالاهای غیرفعال…' : 'در حال دریافت کاتالوگ فعال…'}</p>}
          {activeCatalogError && <div role="alert" className="flex items-center gap-2 text-sm text-rose-800">
            دریافت کاتالوگ کامل نشد.
            <button type="button" className={secondaryButton} onClick={() => setCatalogRevision(revision => revision + 1)}>تلاش دوباره</button>
          </div>}
          {!activeCatalogLoading && !activeCatalogError && visibleCatalog.length === 0 && <p className="rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-600">موردی با این جستجو در کاتالوگ نیست.</p>}
          {visibleCatalog.map(product => {
            const original = product.isOriginal !== false;
            const fresh = isFreshlyApprovedProduct(product);
            const image = product.image?.trim();
            return (
              <article key={product.id} onClick={canEdit ? event => {
                if (!(event.target as Element).closest('button,a,input')) setEditing(product.id);
              } : undefined} className={(canEdit ? 'cursor-pointer hover:bg-brand-soft ' : '') + 'flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ' + (fresh ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-slate-50/70')}>
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  {image && !failedCatalogImages.has(image) ? <img src={image} alt="" loading="lazy"
                    onError={() => setFailedCatalogImages(images => images.has(image) ? images : new Set(images).add(image))}
                    className="product-media-surface size-10 shrink-0 rounded-lg border border-slate-200 object-contain" />
                    : <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-brand-border bg-brand-bg text-brand-deep"><Package aria-hidden="true" className="size-4" /></span>}
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold leading-6 [overflow-wrap:anywhere]">{canEdit ? <button type="button" className="min-h-11 text-start hover:underline" onClick={() => setEditing(product.id)}>{product.title?.trim() || 'کالای بدون عنوان'}</button> : product.title?.trim() || 'کالای بدون عنوان'}</h3>
                    <p className="text-xs leading-5 text-slate-600 [overflow-wrap:anywhere]">{catalogSourceLabel(product)}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <span className={'rounded-full px-2 py-0.5 text-xs font-bold ' + (original ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-100 text-amber-900')}>
                        {original ? 'اصل' : 'غیر اصل (های‌کپی)'}
                      </span>
                      {fresh && <span className="rounded-full bg-emerald-700 px-2 py-0.5 text-xs font-bold text-white">تازه تأیید شده</span>}
                      {catalogQuality(product).map(issue => <span key={String(issue)} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">{issue}</span>)}
                    </div>
                  </div>
                </div>
                <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                  {canEdit && <button type="button" className={secondaryButton + " admin-edit-link"} onClick={() => setEditing(product.id)}>ویرایش کالا</button>}
                  {!inactive && <button type="button" onClick={() => setActiveView('product_detail', { productId: product.id })}
                    aria-label={'مشاهده ' + product.title + ' در کاتالوگ'} className={secondaryButton}>
                    <Eye aria-hidden="true" className="size-4 shrink-0" /> مشاهده
                  </button>}
                  <button type="button" disabled={activeCatalogLoading || activeCatalogError} onClick={() => { setOriginalityError(''); setPendingOriginality(product); }} className={secondaryButton}>تغییر اصالت</button>
                </div>
              </article>
            );
          })}
        </div>
        {filteredCatalog.length > visibleCatalog.length && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setCatalogLimit(limit => limit + 10)} className={secondaryButton}>نمایش {toPersianDigits(Math.min(10, filteredCatalog.length - visibleCatalog.length))} مورد بیشتر</button>
            <button type="button" onClick={() => setCatalogLimit(filteredCatalog.length)} className={secondaryButton}>نمایش همه ({toPersianDigits(filteredCatalog.length)})</button>
          </div>
        )}
        {filteredCatalog.length > 10 && visibleCatalog.length === filteredCatalog.length &&
          <button type="button" onClick={() => setCatalogLimit(10)} className={secondaryButton}>نمایش کمتر</button>}
      </section>

      {inspectingItem && <ProductFieldReview id={inspectingItem.id} initialTitle={inspectingItem.title}
        onClose={status => {
          setInspectingItem(null);
          if ((status && statusFilter !== 'all' && status !== statusFilter) || !matchingProposals.some(item => item.id === inspectingItem.id)) {
            requestAnimationFrame(() => queueHeading.current?.focus({ preventScroll: true }));
          }
        }}
        onUpdated={handleModalUpdated}
        onRejectProduct={inspectingItem.status === 'pending' ? reason => rejectProposal(inspectingItem, reason) : undefined} />}

      {pendingOriginality && (
        <SupplierDialog titleId="admin-originality-title" onDismiss={savingOriginality ? undefined : () => setPendingOriginality(null)}>
          <SupplierDialogHeading id="admin-originality-title" title="تغییر وضعیت اصالت کالا" busy={savingOriginality} onClose={() => setPendingOriginality(null)} />
          <p className="text-sm leading-7 text-slate-700">وضعیت اصالت «{pendingOriginality.title}» به «{pendingOriginality.isOriginal !== false ? 'غیر اصل (های‌کپی)' : 'اصل'}» تغییر کند؟ این وضعیت در همهٔ ویترین‌ها نمایش داده می‌شود.</p>
          {originalityError && <p role="alert" className="text-sm text-rose-800">{originalityError}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={savingOriginality} onClick={saveOriginality} className={primaryButton}>{savingOriginality ? 'در حال ذخیره…' : 'تأیید تغییر'}</button>
            <button type="button" disabled={savingOriginality} onClick={() => setPendingOriginality(null)} className={secondaryButton}>انصراف</button>
          </div>
        </SupplierDialog>
      )}
    </div>
  );
};
