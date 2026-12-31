import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { MerchantImage, fa, inputDigits, PanelAction, PanelIssue } from '../common/MerchantUI';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { isAmendment, pendingAmendmentMessage, supplierApi, isSupplierProductActive, SupplierProductDto, SupplierProposalDto, SupplierProposalStatus } from '../../services/supplierApi';
import { useSupplierResource } from './useSupplierResource';
import { ArrowRight, Package, Plus, Edit3, Star, Printer } from 'lucide-react';
import { SupplierVariantsModal, unitCountDiscrepancy } from './SupplierVariantsModal';
import { toPersianDigits } from '../../utils/formatters';
import { normalizePersianText } from '../../utils/routing';
import { SupplierReviewsModal } from './SupplierReviewsModal';
import { SupplierFeedbackModal } from './SupplierFeedbackModal';
import { SupplierAddonsWidget } from './SupplierAddonsWidget';
import { SupplierProposeForm } from './SupplierProposeForm';

// Reject-notification deep-link decision (DESIGN.md §4.3-4.4), extracted
// as a pure function so the guard / consume-once semantics are
// unit-testable: renderToStaticMarkup never runs effects, so the effect
// below cannot be exercised by a static render. The effect applies the
// outcome verbatim — 'focus' means switch to proposed_offers and (when
// targetId is set) scroll to + open the SupplierFeedbackModal for that
// proposal after a paint; the caller marks the id handled and reports it
// consumed. 'skip' while loading deliberately does NOT consume the id,
// so the deep-link still lands once the proposals arrive.
export type ProposalFocusOutcome =
  | { kind: 'reset' }
  | { kind: 'skip' }
  | { kind: 'focus'; focusId: string; targetId: string | null };

export const resolveProposalFocus = (
  focusProposalId: string | null | undefined,
  proposals: Array<{ id: string | number }>,
  handledId: string | null,
  loading: boolean,
): ProposalFocusOutcome => {
  if (!focusProposalId) return { kind: 'reset' };
  if (handledId === focusProposalId) return { kind: 'skip' };
  if (loading) return { kind: 'skip' };
  const target = proposals.find((prop) => String(prop.id) === String(focusProposalId));
  return { kind: 'focus', focusId: focusProposalId, targetId: target ? String(target.id) : null };
};

// E1: row status label — an inactive row is «غیرفعال», never «تأییدشده».
// The header count and this badge share isSupplierProductActive, so the
// Products tab and the Overview tab can no longer disagree (41 vs 43).
export const supplierProductStatusLabel = (product: SupplierProductDto): string =>
  isSupplierProductActive(product) ? 'تأییدشده' : 'غیرفعال';

// G4: a stock edit needs an origin for supplier_direct products only;
// warehouse-fulfilment products ship from the central warehouse and their
// stock is not declared through this path.
export const supplierStockNeedsOrigin = (product: Pick<SupplierProductDto, 'fulfillmentMethod' | 'originSupplierWarehouseId'>): boolean =>
  product.fulfillmentMethod === 'supplier_direct' && !product.originSupplierWarehouseId;

// G4: honest origin display — a NULL origin is «مبدأ مشخص نشده» even when
// a profile city exists; the profile city is not an origin (E5 owner gate
// pending) and the backend stock gate rejects NULL origins.
export const resolveSupplierOriginDisplay = (
  product: Pick<SupplierProductDto, 'originSupplierWarehouseId'>,
  originWarehouse: { name: string; cityName: string } | undefined,
): string => originWarehouse ? `${originWarehouse.name} — ${originWarehouse.cityName}` : product.originSupplierWarehouseId ? 'انبار غیرفعال‌شده' : 'مبدأ مشخص نشده';

// G4: the stock endpoint maps ErrStockOriginRequired to HTTP 409 and
// returns its Persian message verbatim in the `error` field, which
// apiRequest surfaces as the ApiError message.
export const isStockOriginRequiredError = (cause: unknown): boolean => {
  if (!(cause instanceof Error)) return false;
  return (cause as { status?: number }).status === 409 && cause.message.includes('انبار فعال متعلق به تأمین‌کننده');
};

export function sumProductUnitCount(counts: Record<string, number> | undefined): number | null {
  const values = Object.values(counts ?? {});
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

export function productUnitChipState(unitCount: number | null, stock: number): 'unloaded' | 'matched' | 'mismatch' {
  if (unitCount === null) return 'unloaded';
  return unitCount === stock ? 'matched' : 'mismatch';
}

export function ProductUnitChip({ unitCount, stock }: { unitCount: number | null; stock: number }) {
  const state = productUnitChipState(unitCount, stock);
  return (
    <span className={`rounded-lg px-2 py-1 ${state === 'mismatch' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
      {unitCount === null ? '—' : `${toPersianDigits(unitCount)} واحد سریال‌دار از ${toPersianDigits(stock)} عدد موجودی`}
      {unitCount !== null && state === 'mismatch' && <strong className="block">{unitCountDiscrepancy(unitCount, stock)}</strong>}
    </span>
  );
}

export const SupplierProductsTab: React.FC<{
  focusProposalId?: string | null;
  onFocusConsumed?: () => void;
  onPrepareShipment?: (productId: string) => void;
  openProposal?: boolean;
  showProposals?: boolean;
  initialProposalFilter?: SupplierProposalStatus;
  initialOfferFilter?: boolean;
  onProposalSubmitted?: () => void;
  onOpenWarehouses?: () => void;
  focusProductId?: string;
  returnToInventory?: () => void;
  onOpenProduct?: (productId: string) => void;
}> = ({ focusProposalId, onFocusConsumed, onPrepareShipment, openProposal, showProposals, initialProposalFilter, initialOfferFilter, onProposalSubmitted, onOpenWarehouses, focusProductId, returnToInventory, onOpenProduct }) => {
  const {
    supplierSession,
  } = useStore();
  const { success, error } = useToast();
  const productsResource = useSupplierResource(supplierApi.getProducts);
  const proposalsResource = useSupplierResource(supplierApi.getProposals);
  const [showAddForm, setShowAddForm] = useState(!!openProposal);
  const [productQuery, setProductQuery] = useState('');
  const [offerOnly, setOfferOnly] = useState(!!initialOfferFilter);

  const focusedProductRef = useRef<HTMLElement>(null);
  const proposalFormRef = useRef<HTMLElement>(null);
  const proposalToggleRef = useRef<HTMLButtonElement>(null);
  const wasProposalOpen = useRef(showAddForm);
  useEffect(() => {
    if (showAddForm) {
      proposalFormRef.current?.querySelector('h2')?.focus({ preventScroll: true });
      proposalFormRef.current?.scrollIntoView({ block: 'start' });
    } else if (wasProposalOpen.current) {
      proposalToggleRef.current?.focus();
    }
    wasProposalOpen.current = showAddForm;
  }, [showAddForm]);
  type ProductsView = 'active_products' | 'proposed_offers' | 'corrections' | 'addons';
  const [subTab, setSubTab] = useState<ProductsView>(
    initialProposalFilter === 'rejected' ? 'corrections'
      : showProposals && initialProposalFilter !== 'approved' ? 'proposed_offers' : 'active_products'
  );
  const challenges = useSupplierResource(supplierApi.getMyExclusivityChallenges);
  const warehouses = useSupplierResource(supplierApi.getMyWarehouses);
  const myWarehouses = warehouses.data ?? [];
  const [edit, setEdit] = useState<{ product: SupplierProductDto; correction?: SupplierProposalDto } | null>(null);
  const openEdit = (product: SupplierProductDto, correction?: SupplierProposalDto) => {
    setEdit({ product, correction });
    setShowAddForm(true);
  };
  const queued = (message = pendingAmendmentMessage) => {
    success(message);
    void productsResource.reload();
    void priceReviews.reload();
    setEdit(null);
    setShowAddForm(false);
    if (returnToInventory && edit) returnToInventory();
    else {
      if (subTab === 'corrections') setSubTab('proposed_offers');
      void proposalsResource.reload();
    }
  };
  const [variantsProduct, setVariantsProduct] = useState<SupplierProductDto | null>(null);
  const [unitCountsByProduct, setUnitCountsByProduct] = useState<Record<string, Record<string, number>>>({});
  const storeUnitCounts = useCallback((productId: string, counts: Record<string, number>) => {
    setUnitCountsByProduct(previous => ({ ...previous, [productId]: counts }));
  }, []);
  const invalidateUnitCounts = (productId: string) => {
    setUnitCountsByProduct(previous => {
      if (!Object.hasOwn(previous, productId)) return previous;
      const next = { ...previous };
      delete next[productId];
      return next;
    });
  };
  const [reviewsProduct, setReviewsProduct] = useState<SupplierProductDto | null>(null);
  const [feedbackProposalId, setFeedbackProposalId] = useState<string | null>(null);
  // Reject-notification deep-link (DESIGN.md §4.3-4.4): the drawer hands
  // this tab a proposal id; the tab switches to proposed_offers, scrolls
  // the card into view with a temporary highlight, and auto-opens the
  // existing SupplierFeedbackModal (the resubmit flow) for it. No second
  // edit path is built; the focus is consumed once so re-renders never
  // re-open the modal.
  const [highlightedProposalId, setHighlightedProposalId] = useState<string | null>(null);
  const handledFocusRef = useRef<string | null>(null);
  const scrollToProposal = (id: string) => {
    setHighlightedProposalId(id);
    document.getElementById(`proposal-card-${id}`)?.scrollIntoView({ behavior: 'instant', block: 'center' });
    window.setTimeout(() => setHighlightedProposalId((cur) => (cur === id ? null : cur)), 5000);
  };
  const [bulkWarehouseId, setBulkWarehouseId] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  const warrantyOptions = useSupplierResource(supplierApi.getWarranties);
  const warranties = warrantyOptions.data ?? [];

  const supplierProducts = productsResource.error ? [] : productsResource.data || [];
  const editFromInventory = !!returnToInventory;
  const openedProduct = useRef<string | null>(null);
  const productAvailable = !!focusProductId && supplierProducts.some(product => product.id === focusProductId);
  useEffect(() => {
    if (!productAvailable || productsResource.loading || subTab !== 'active_products' || showAddForm) return;
    const selected = supplierProducts.find(item => item.id === focusProductId);
    if (editFromInventory && selected && openedProduct.current !== selected.id) {
      openedProduct.current = selected.id;
      openEdit(selected);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      focusedProductRef.current?.focus({ preventScroll: true });
      focusedProductRef.current?.scrollIntoView({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editFromInventory, focusProductId, productAvailable, productsResource.loading, subTab, showAddForm]);
  const query = normalizePersianText(inputDigits(productQuery.trim().toLowerCase()));
  const visibleProducts = supplierProducts.filter(product =>
    (!offerOnly || product.offerReady === true) && (!query || [product.title, product.brand, product.slug]
      .some(value => value && normalizePersianText(inputDigits(value.toLowerCase())).includes(query))));
  // E1: the header counts ACTIVE products only (same predicate as Overview).
  const activeSupplierProducts = supplierProducts.filter(isSupplierProductActive);
  const inactiveSupplierProductsCount = supplierProducts.length - activeSupplierProducts.length;
  // G4: supplier_direct rows with no origin cannot take a stock edit.
  const nullOriginDirectCount = supplierProducts.filter(supplierStockNeedsOrigin).length;
  const supplierProposedOffers = proposalsResource.error ? [] : proposalsResource.data || [];
  const rejectedProposals = supplierProposedOffers.filter((prop) => prop.status === 'rejected');
  const correcting = subTab === 'corrections';
  const pendingProposals = supplierProposedOffers.filter(row => row.status === 'pending');
  const visibleProposals = correcting ? rejectedProposals : pendingProposals;
  const decisions = (challenges.data ?? []).filter(row => row.status === 'approved' || row.status === 'rejected');
  const pendingChallenges = (challenges.data ?? []).filter(row => row.status === 'pending');
  const approvedNotes = new Map<string, string>();
  for (const row of supplierProposedOffers) {
    const productId = row.product_id || row.productId;
    if (productId && row.status === 'approved' && row.rejection_reason && !approvedNotes.has(productId)) {
      approvedNotes.set(productId, row.rejection_reason);
    }
  }
  useEffect(() => {
    const outcome = resolveProposalFocus(focusProposalId, supplierProposedOffers, handledFocusRef.current, proposalsResource.loading);
    if (outcome.kind === 'reset') { handledFocusRef.current = null; return; }
    if (outcome.kind === 'skip') return;
    handledFocusRef.current = outcome.focusId;
    setShowAddForm(false);
    const target = supplierProposedOffers.find(row => String(row.id) === outcome.targetId);
    setSubTab(target?.status === 'rejected' ? 'corrections' : target?.status === 'approved' ? 'active_products' : 'proposed_offers');
    if (outcome.targetId !== null) {
      const targetId = outcome.targetId;
      // Let the proposed_offers list render before scrolling/opening.
      const amendment = target?.entity_type === 'product_amendment';
      window.setTimeout(() => {
        if (target?.status === 'approved') {
          const productId = target.product_id || target.productId;
          if (productId && onOpenProduct) onOpenProduct(productId);
          else if (!amendment) setFeedbackProposalId(targetId);
          return;
        }
        scrollToProposal(targetId);
        if (!amendment) setFeedbackProposalId(targetId);
      }, 50);
    }
    onFocusConsumed?.();
  }, [focusProposalId, proposalsResource.loading, supplierProposedOffers, onFocusConsumed]);
  const canManageStock = supplierSession?.permissions?.some(permission => permission === 'supplier.manage' || permission === 'inventory.manage');
  const priceReviews = useSupplierResource(supplierApi.getPriceIncreases);
  const priceIncreases = priceReviews.data ?? [];
  const pendingPriceProductIds = new Set(priceIncreases.filter((row) => row.status === 'pending').map((row) => row.productId));

  const showingDialog = !!(edit || variantsProduct || reviewsProduct || feedbackProposalId);
  const emptyList = subTab === 'active_products' && !productsResource.loading && !productsResource.error && !supplierProducts.length;
  const emptyProposals = subTab === 'proposed_offers' && !proposalsResource.loading && !proposalsResource.error && !visibleProposals.length && !pendingChallenges.length && !challenges.loading && !challenges.error;
  const needsCorrection = correcting && visibleProposals[0];
  const secondary = showAddForm || showingDialog || !!needsCorrection || (subTab === 'active_products' && !!rejectedProposals.length)
    || (subTab === 'active_products' && !!(offerOnly || query) && !visibleProducts.length);
  const openButton = <button ref={proposalToggleRef} type="button" aria-expanded={showAddForm} aria-controls="supplier-proposal-form"
    className={'merchant-button supply-propose ' + (secondary ? 'merchant-secondary' : 'merchant-primary')}
    aria-label={showAddForm ? "بازگشت به کالاها" : undefined} onClick={() => { setEdit(null); setShowAddForm(open => !open); }}>
    <span>{showAddForm ? <><ArrowRight size={16} aria-hidden /><span>بازگشت به کالاها</span></> : <><Plus size={16} aria-hidden />پیشنهاد کالای جدید</>}</span>
  </button>;
  const challengeRows = (rows: NonNullable<typeof challenges.data>) => rows.map((ch) => {
    const variantNames: string[] = Array.isArray(ch.variantNames) ? ch.variantNames : (typeof ch.variantNames === 'string' && ch.variantNames ? (() => { try { const parsed = JSON.parse(ch.variantNames); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })() : []);
    return (
      <div key={ch.id} className="supply-form supply-rule">
        <div className="supply-between">
          <strong>{ch.productTitle}</strong>
          <span className="supply-tag">{ch.status === 'approved' ? 'تأییدشده' : ch.status === 'rejected' ? 'ردشده' : 'در انتظار بررسی'}</span>
        </div>
        <p>{ch.branch === 'same_variant' ? ch.variantName || 'همین تنوع' : variantNames.join('، ') || 'تنوع‌های جدید'}</p>
        <div className="supply-between merchant-meta">
          {ch.proposedPrice != null && <span>قیمت پیشنهادی تو <strong>{fa(ch.proposedPrice)} تومان</strong></span>}
          {ch.createdAt && <time dateTime={ch.createdAt}>{new Date(ch.createdAt).toLocaleDateString('fa-IR')}</time>}
        </div>
        {ch.status === 'approved' && <p>می‌توانی همین کالا را با ترکیب تأییدشده پیشنهاد بدهی.</p>}
        {ch.status === 'rejected' && ch.rejectionReason && <p>دلیل رد · {ch.rejectionReason}</p>}
      </div>
    );
  });
  const stockCount = !productsResource.loading && !productsResource.error && supplierProducts.length > 0;
  return (
    <div className="merchant-stack supply-products">
      {!showAddForm && <SupplierSectionHeading title="کالاهای من"
        description={'برای تغییر مشخصات، تصاویر، قیمت یا موجودی، «ویرایش کالا» را باز کن. درخواست‌های باز را در بخش «در انتظار بررسی» ببین. درخواست‌های ردشده از «کالاهای من» قابل اصلاح‌اند.'}
        status={subTab === 'active_products' && stockCount && (
          <>{fa(activeSupplierProducts.length)} کالای فعال{inactiveSupplierProductsCount > 0 && ' · ' + fa(inactiveSupplierProductsCount) + ' غیرفعال'}</>)}
         />}
      <section id="supplier-proposal-form" ref={proposalFormRef} tabIndex={-1} aria-label={edit ? 'فرم ویرایش کالا' : 'فرم پیشنهاد کالای جدید'} hidden={!showAddForm}>
        {showAddForm && warrantyOptions.error && <PanelIssue retry={warrantyOptions.reload}>فهرست گارانتی دریافت نشد.</PanelIssue>}
      {showAddForm && (
        <SupplierProposeForm
            returnAction={returnToInventory && edit ? <PanelAction secondary onClick={returnToInventory}>بازگشت به موجودی</PanelAction> : openButton}
            edit={edit ? {
              product: edit.product, canManageStock: !!canManageStock, correction: edit.correction,
              startAtStock: editFromInventory && edit.product.id === focusProductId && !edit.correction,
            } : undefined}
            onQueued={queued}
            warranties={warranties}
            onOpenWarehouses={onOpenWarehouses}
            supplierId={supplierSession?.supplierId}
            sessionToken={supplierSession?.token}
            onSubmitted={onProposalSubmitted ?? (() => {
              setShowAddForm(false);
              setSubTab('proposed_offers');
              void proposalsResource.reload();
            })}
            onChallengeSubmitted={() => { setShowAddForm(false); setSubTab('proposed_offers'); void challenges.reload(); }}
        />
      )}
      </section>
      <div hidden={showAddForm} className="supply-catalog">
        <p className="merchant-meta">وضعیت هر کالا را ببینید و تغییرات لازم را انجام دهید.</p>
        <div className="supplier-columns">
        <div className="merchant-stack supplier-products-list">
        <div role="group" aria-label="بخش‌های کالاها" className="merchant-tabs supply-product-tabs">
          {([
            ['active_products', 'کالاهای من'], ['corrections', 'نیازمند اصلاح'], ['proposed_offers', 'در انتظار بررسی'], ['addons', 'مکمل‌ها'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={subTab === id} onClick={() => setSubTab(id)}>
              {label}
            </button>
          ))}
        </div>
      {subTab === 'active_products' && (
        <div className="merchant-stack">
          {proposalsResource.error && <PanelIssue retry={proposalsResource.reload}>وضعیت بررسی کالاها دریافت نشد.</PanelIssue>}
          {!!rejectedProposals.length && <div className="supplier-card merchant-stack supplier-correction">
            <div className="supply-between">
              <strong>{rejectedProposals[0].title}</strong>
              <span className="supply-tag">نیازمند اصلاح · {fa(rejectedProposals.length)}</span>
            </div>
            {rejectedProposals[0].rejection_reason && <p>{rejectedProposals[0].rejection_reason}</p>}
            <PanelAction arrow onClick={() => {
              const first = rejectedProposals[0];
              if (first.entity_type === 'product_amendment') setSubTab('corrections');
              else setFeedbackProposalId(String(first.id));
            }}>{rejectedProposals[0].entity_type === 'product_amendment' ? 'بررسی اصلاحات' : 'اصلاح کالا'}</PanelAction>
          </div>}
          {!!pendingProposals.length && <button type="button" className="supplier-notice" onClick={() => setSubTab('proposed_offers')}>
            <strong>{pendingProposals[0].title}</strong>
            <span>{fa(pendingProposals.length)} درخواست در حال بررسی است. نیازی به ثبت دوباره نیست.</span>
            <b>پیگیری درخواست‌ها</b>
          </button>}
          {!!decisions.length && <details className="supply-fold">
            <summary>نتیجهٔ درخواست‌های انحصار ({fa(decisions.length)})</summary>
            {challengeRows(decisions)}
          </details>}
          <SupplierResourceState loading={productsResource.loading} error={productsResource.error} retry={productsResource.reload}
            media rows={4} label="دریافت کالاهای تأییدشده" />
          {!productsResource.error && warehouses.error && <PanelIssue retry={warehouses.reload}>فهرست انبارهای مبدأ دریافت نشد.</PanelIssue>}
          {!productsResource.error && priceReviews.error && <PanelIssue retry={priceReviews.reload}>وضعیت درخواست‌های تغییر قیمت دریافت نشد.</PanelIssue>}
          {focusProductId && !productsResource.loading && !productsResource.error && !productAvailable && (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">این کالا در فهرست کالاهای حساب شما پیدا نشد.</p>
          )}
          {supplierProducts.length > 0 && (
            <div role="search" aria-label="جستجوی کالاهای تأییدشده" className="supply-filters">
              <label className="supply-field"><span className="sr-only">جستجوی کالاها</span>
                <input type="search" value={productQuery} onChange={event => setProductQuery(inputDigits(event.target.value))} placeholder="نام یا برند کالا" />
              </label>
              {supplierProducts.some(product => product.offerReady !== undefined) && <label className="merchant-line merchant-meta">
                <input type="checkbox" checked={offerOnly} onChange={event => setOfferOnly(event.target.checked)} /> فقط کالاهای قابل عرضه
              </label>}
              {(query || offerOnly) && visibleProducts.length > 0 && <span role="status" className="merchant-meta">{fa(visibleProducts.length)} نتیجه</span>}
            </div>
          )}
          {(nullOriginDirectCount > 1 || bulkResult) && myWarehouses.some(w => w.isActive) && (
            <details open={bulkResult ? true : undefined} className="supply-detail">
              <summary className="min-h-11 cursor-pointer rounded-lg py-3 text-sm font-bold text-slate-700 focus-visible:ring-2 focus-visible:ring-brand">{nullOriginDirectCount > 0 ? `تعیین مبدأ برای ${toPersianDigits(nullOriginDirectCount)} کالا` : 'نتیجه تعیین مبدأ کالاها'}</summary>
              <p className="merchant-meta">{nullOriginDirectCount > 0 ? 'مبدأ را برای همهٔ این کالاها مشخص کن تا بتوانی موجودی را تغییر بدهی.' : 'همهٔ کالاهای ارسال مستقیم مبدأ دارند.'}</p>
              <div className="flex flex-wrap items-center gap-2 pb-3">
                <select aria-label="انبار مبدأ کالاها" value={bulkWarehouseId} onChange={(e) => setBulkWarehouseId(e.target.value)} className="supply-input">
                  <option value="">انتخاب انبار…</option>
                  {myWarehouses.filter((w: any) => w.isActive).map((w: any) => (<option key={w.id} value={w.id}>{w.name} — {w.cityName}</option>))}
                </select>
                <PanelAction secondary pending={bulkSaving} reason={!nullOriginDirectCount ? 'هیچ کالایی بدون مبدأ نیست.' : !bulkWarehouseId ? 'انبار مبدأ را انتخاب کن.' : undefined}
                  onClick={async () => {
                    if (bulkSaving || !bulkWarehouseId) return;
                    setBulkSaving(true);
                    setBulkResult(null);
                    try {
                      const res = await supplierApi.bulkAssignProductOrigin(bulkWarehouseId);
                      if (isAmendment(res)) { queued(); setBulkResult(pendingAmendmentMessage); return; }
                      setBulkResult(res.assigned > 0 ? `${toPersianDigits(res.assigned)} کالا مبدأ گرفت.` : 'کالای جدیدی مبدأ نگرفت؛ همه مبدأ دارند.');
                      success('مبدأ کالاها تعیین شد.');
                      await productsResource.reload();
                    } catch (cause: unknown) { error(cause instanceof Error ? cause.message : 'تعیین مبدأ انجام نشد.'); } finally { setBulkSaving(false); }
                  }}
                >تعیین مبدأ برای کالاهای بدون مبدأ</PanelAction>
              </div>
              {bulkResult && <p role="status" className="pb-3 text-xs text-emerald-700">{bulkResult}</p>}
            </details>
          )}
          {emptyList && !showAddForm && !pendingProposals.length && !rejectedProposals.length && <SupplierEmptyState title="هنوز کالای تأییدشده‌ای نداری."
            description="پس از تأیید مدیر، کالا اینجا نمایش داده می‌شود." action={null} />}
          {(query || offerOnly) && supplierProducts.length > 0 && !visibleProducts.length && (
            <SupplierEmptyState title={offerOnly ? 'کالای قابل عرضه‌ای با این فیلتر پیدا نشد.' : 'کالایی با این نام یا برند پیدا نشد.'}
              description="برای دیدن همهٔ کالاها، جستجو و فیلتر را پاک کن."
              action={<PanelAction onClick={() => { setProductQuery(''); setOfferOnly(false); }}>{offerOnly ? 'دیدن همهٔ کالاها' : 'پاک کردن جستجو'}</PanelAction>} />
          )}
          {visibleProducts.length > 0 && <div className="supply-rows product-register">
          <div className="register-head" aria-hidden="true">
            <span>کالا و وضعیت</span><span>قیمت پیشنهادی شما</span><span>موجودی</span><span>عملیات</span>
          </div>
          {visibleProducts.map((product) => {
            const effectiveCost = product.supplierBaseCost;
            const effectiveStock = product.stock;
            const effectiveSupplyOption = product.supplyOption || '1day';
            const productActive = isSupplierProductActive(product);
            const originWarehouse = myWarehouses.find((w: any) => w.id === product.originSupplierWarehouseId);
            const originDisplay = resolveSupplierOriginDisplay(product, originWarehouse);

            return (
              <article
                key={product.id}
                ref={product.id === focusProductId ? focusedProductRef : undefined}
                tabIndex={product.id === focusProductId ? -1 : undefined}
                aria-labelledby={`supplier-product-title-${product.id}`}
                className="supply-product"
              >
                <div className="supply-product-main">
                  <div className="supply-photo">
                    {product.imageUrl ? <MerchantImage src={product.imageUrl} alt="" loading="lazy" /> : <Package size={24} aria-label="بدون تصویر" />}
                  </div>
                  <div className="supply-product-info">
                    <h3 id={`supplier-product-title-${product.id}`}>{product.title}</h3>
                    {approvedNotes.has(product.id) && <p className="merchant-meta">یادداشت مدیر · {approvedNotes.get(product.id)}</p>}
                    <div className="merchant-line merchant-meta">
                      <span className="supply-tag">{supplierProductStatusLabel(product)}</span>
                      {pendingPriceProductIds.has(product.id) && <span>قیمت در حال بررسی</span>}
                      {productActive && product.offerReady !== undefined && <span>{product.offerReady ? 'قابل عرضه' : 'در انتظار آمادگی عرضه'}</span>}
                    </div>
                  </div>
                  <div className="supply-product-values">
                    <span><span className="cell-label">قیمت پیشنهادی شما: </span><strong>{Number.isSafeInteger(effectiveCost) ? fa(effectiveCost) + ' تومان' : 'نامشخص'}</strong></span>
                    <span><span className="cell-label">موجودی فعلی: </span><strong>{Number.isFinite(effectiveStock) ? fa(effectiveStock) + ' عدد' : 'نامشخص'}</strong></span>
                    {unitCountsByProduct[product.id] && <ProductUnitChip unitCount={sumProductUnitCount(unitCountsByProduct[product.id])} stock={effectiveStock} />}
                  </div>
                </div>
                <div className="merchant-line merchant-meta product-route">
                  {product.brand && <span>{product.brand}</span>}
                  {product.fulfillmentMethod && <span>{product.fulfillmentMethod === 'supplier_direct' ? 'ارسال مستقیم' : 'ارسال از انبار مرکزی'}</span>}
                  {product.fulfillmentMethod === 'supplier_direct' && <span>مبدأ: {originDisplay}</span>}
                </div>
                {supplierProposedOffers.filter(p => p.entity_type === 'product_amendment' && p.productId === product.id && p.status === 'pending').map(p =>
                  <p className="merchant-meta" key={p.id}>{p.title.split(' • ')[0]} در انتظار تأیید سوپرادمین</p>)}
                <div className="supply-between product-tools">
                  <PanelAction secondary onClick={() => openEdit(product)}>
                    <Edit3 aria-hidden size={16} strokeWidth={1.5} />ویرایش کالا
                  </PanelAction>
                  <details className="supply-detail">
                    <summary>عملیات و جزئیات</summary>
                    <div className="supply-product-actions">
                      <button type="button" onClick={() => { invalidateUnitCounts(product.id); setVariantsProduct(product); }}>
                        <Printer aria-hidden size={16} strokeWidth={1.5} />واحدها و برچسب‌ها
                      </button>
                      {onPrepareShipment && <button type="button" onClick={() => onPrepareShipment(product.id)}>افزودن به محموله</button>}
                      {(product.reviewsCount ?? 0) > 0 && <button type="button" onClick={() => setReviewsProduct(product)}>
                        <Star aria-hidden size={16} strokeWidth={1.5} />مشاهده نظرات ({fa(product.reviewsCount!)})
                      </button>}
                    </div>
                    {product.supplierWarranty && <p className="merchant-meta">گارانتی {product.supplierWarranty}</p>}
                    {product.rating != null && !!product.reviewsCount && <p className="merchant-meta">امتیاز {fa(product.rating)} از ۵</p>}
                    <p className="merchant-meta">آماده‌سازی سفارش · {effectiveSupplyOption === '3hour_local' ? '۳ ساعته' : effectiveSupplyOption === '3day' ? '۳ روزه' : '۱ روزه'}</p>
                  </details>
                </div>
            </article>
            );
          })}
          </div>}
        </div>
      )}

      {(subTab === 'proposed_offers' || correcting) && (
        <div className="merchant-stack">
          {correcting && <div className="supply-between">
            <h3>نیازمند اصلاح</h3>
            <PanelAction secondary onClick={() => setSubTab('active_products')}>بازگشت به کالاهای من</PanelAction>
          </div>}
          <SupplierResourceState loading={proposalsResource.loading} error={proposalsResource.error} retry={proposalsResource.reload} />
          {!correcting && challenges.error && <PanelIssue retry={challenges.reload}>درخواست‌های انحصار دریافت نشد.</PanelIssue>}
          {!correcting && challenges.loading && <SupplierResourceState loading error="" retry={challenges.reload} />}
          {!correcting && !challenges.loading && !challenges.error && challengeRows(pendingChallenges)}
          {emptyProposals && !showAddForm && <SupplierEmptyState title="درخواستی در انتظار بررسی نیست."
            description="کالاهای تأییدشده در «کالاهای من» هستند." action={null} />}
          {correcting && !proposalsResource.loading && !proposalsResource.error && !visibleProposals.length &&
            <p role="status">درخواستی برای اصلاح نداری.</p>}
          {!proposalsResource.loading && !proposalsResource.error && visibleProposals.length > 0 && (
            <div className="supply-rows">
              {visibleProposals.map(prop => (
                <article key={prop.id} id={`proposal-card-${prop.id}`} className="supply-order"
                  data-highlight={highlightedProposalId === String(prop.id) || undefined}>
                  <div className="supply-between">
                    <h3>{prop.title}</h3>
                    <span className="supply-tag">{correcting ? 'نیازمند اصلاح' : 'در انتظار بررسی'}</span>
                  </div>
                  <div className="merchant-line merchant-meta">
                    <span>شناسه <bdi dir="ltr">{prop.id}</bdi></span>
                    {prop.barcode && <span>بارکد <bdi dir="ltr">{prop.barcode}</bdi></span>}
                    {prop.created_at && <time dateTime={prop.created_at}>{new Date(prop.created_at).toLocaleDateString('fa-IR')}</time>}
                  </div>
                  {prop.supplierBaseCost != null && <span>قیمت پیشنهادی شما <strong>{fa(prop.supplierBaseCost)} تومان</strong></span>}
                  {prop.rejection_reason && prop.status === 'rejected' && <p>علت عدم تأیید · {prop.rejection_reason}</p>}
                  <div>
                    {prop.entity_type === 'product_amendment' && (prop.operation === 'details' || prop.operation === 'revision') && prop.status === 'rejected' &&
                      supplierProducts.filter(product => product.id === prop.productId).map(product =>
                        <PanelAction key={product.id} secondary={needsCorrection !== prop || showingDialog}
                          onClick={() => openEdit(product, prop)}>اصلاح و ارسال مجدد</PanelAction>)}
                    {prop.entity_type === 'product_amendment' && prop.productId && prop.operation !== 'origin/bulk' && onOpenProduct &&
                      <PanelAction secondary onClick={() => onOpenProduct(prop.productId!)}>باز کردن کالا</PanelAction>}
                    {prop.entity_type !== 'product_amendment' && (prop.status === 'rejected' || prop.status === 'pending') && (
                      <PanelAction secondary={needsCorrection !== prop || showingDialog} onClick={() => setFeedbackProposalId(String(prop.id))}>
                        {prop.status === 'rejected' ? 'بازخورد و ارسال مجدد' : 'دیدن نظر مدیر درباره هر بخش'}
                      </PanelAction>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
      <div hidden={subTab !== 'addons'}>
        <SupplierAddonsWidget ownProducts={supplierProducts.map(item => ({ id: item.id, title: item.title }))} />
      </div>
      </div>

        {!showAddForm && <div className="merchant-stack">
          <div className="supplier-card merchant-stack">
            <h3>کالای تازه دارید؟</h3>
            <p className="merchant-meta">با عکس و نام کالا شروع کنید.</p>
            {openButton}
          </div>
          <div className="supplier-notice"><strong>پیگیری درخواست</strong>برای کالای در حال بررسی نیازی به ثبت دوباره نیست.</div>
        </div>}
        </div>
      </div>
      {variantsProduct && (
        <SupplierVariantsModal key={variantsProduct.id} productId={variantsProduct.id} productTitle={variantsProduct.title}
          onClose={() => { setVariantsProduct(null); }} onUnitCountsLoaded={storeUnitCounts} />
      )}
      {reviewsProduct && (
        <SupplierReviewsModal productId={reviewsProduct.id} productTitle={reviewsProduct.title} rating={reviewsProduct.rating ?? 0} reviewsCount={reviewsProduct.reviewsCount ?? 0} onClose={() => setReviewsProduct(null)} />
      )}
      {feedbackProposalId && (
        <SupplierFeedbackModal proposalId={feedbackProposalId} onClose={() => setFeedbackProposalId(null)} onResubmitted={() => { setSubTab('proposed_offers'); return proposalsResource.reload(); }} />
      )}
    </div>
  );
};
