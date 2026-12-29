import { SupplierAvailabilityDialog } from './SupplierAvailabilityDialog';
import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { GroupedInput, MerchantImage, fa, faText, inputDigits, PanelAction, PanelIssue } from '../common/MerchantUI';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { isAmendment, pendingAmendmentMessage, supplierApi, isSupplierProductActive, proposalStatusCounts, SupplierProductDto, SupplierProposalDto, SupplierProposalStatus } from '../../services/supplierApi';
import { useSupplierResource } from './useSupplierResource';
import { ArrowRight, Package, Plus, Edit3, Save, Star, Layers, Image as ImageIcon } from 'lucide-react';
import { SupplierGalleryModal } from './SupplierGalleryModal';
import { SupplierVariantsModal, unitCountDiscrepancy } from './SupplierVariantsModal';
import { RetiredPrintedCodesPanel, retiredPrintedCodesOf, stockAdjustmentErrorMessage, type StockAdjustResponse } from './SupplierInventoryTab';
import { toPersianDigits } from '../../utils/formatters';
import { normalizePersianText } from '../../utils/routing';
import { SupplierReviewsModal } from './SupplierReviewsModal';
import { SupplierFeedbackModal } from './SupplierFeedbackModal';
import { SupplierAddonsWidget } from './SupplierAddonsWidget';
import { SupplierProposeForm } from './SupplierProposeForm';
import { SupplierSKUSelect, useSupplierVariants } from './SupplierSKUSelect';
import { SupplierVariantWorkspace } from './SupplierVariantWorkspace';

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
  onOpenProduct?: (productId: string) => void;
}> = ({ focusProposalId, onFocusConsumed, onPrepareShipment, openProposal, showProposals, initialProposalFilter, initialOfferFilter, onProposalSubmitted, onOpenWarehouses, focusProductId, onOpenProduct }) => {
  const {
    supplierSession,
    formatPrice,
    toPersianDigits,
  } = useStore();
  const { success, error, warning } = useToast();
  const productsResource = useSupplierResource(supplierApi.getProducts);
  const proposalsResource = useSupplierResource(supplierApi.getProposals);
  const [saving, setSaving] = useState(false);
  const [showAddForm, setShowAddForm] = useState(!!openProposal);
  const [productQuery, setProductQuery] = useState('');
  const [offerOnly, setOfferOnly] = useState(!!initialOfferFilter);
  const [proposalFilter, setProposalFilter] = useState<SupplierProposalStatus | 'all'>(initialProposalFilter ?? 'all');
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
  const [subTab, setSubTab] = useState<'active_products' | 'proposed_offers' | 'my_challenges' | 'addons'>(showProposals ? 'proposed_offers' : 'active_products');
  const loadChallenges = useCallback(() => subTab === 'my_challenges' ? supplierApi.getMyExclusivityChallenges() : Promise.resolve(null), [subTab]);
  const challenges = useSupplierResource(loadChallenges);
  const warehouses = useSupplierResource(supplierApi.getMyWarehouses);
  const myWarehouses = warehouses.data ?? [];
  const [originEditingProduct, setOriginEditingProduct] = useState<SupplierProductDto | null>(null);
  const [edit, setEdit] = useState<{ product: SupplierProductDto; availability: boolean; correction?: SupplierProposalDto } | null>(null);
  const editingPublished = edit && !edit.availability ? edit : null;
  const openEdit = (product: SupplierProductDto, correction?: SupplierProposalDto) => {
    setEdit({ product, availability: false, correction });
    setShowAddForm(true);
  };
  const queued = () => {
    success(pendingAmendmentMessage);
    setEdit(null);
    setShowAddForm(false);
    void proposalsResource.reload();
  };
  const [galleryProduct, setGalleryProduct] = useState<SupplierProductDto | null>(null);
  const [variantsProduct, setVariantsProduct] = useState<SupplierProductDto | null>(null);
  const [unitCountsByProduct, setUnitCountsByProduct] = useState<Record<string, Record<string, number>>>({});
  const [retiredPrintedCodes, setRetiredPrintedCodes] = useState<string[]>([]);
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
  const [originWarehouseId, setOriginWarehouseId] = useState('');
  const [bulkWarehouseId, setBulkWarehouseId] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  const warrantyOptions = useSupplierResource(supplierApi.getWarranties);
  const warranties = warrantyOptions.data ?? [];

  const [editingProduct, setEditingProduct] = useState<SupplierProductDto | null>(null);
  const [editedCostC, setEditedCostC] = useState('');

  // state های جدید برای ویرایش موجودی و همگام‌سازی لحظه‌ای
  const [editingStockProduct, setEditingStockProduct] = useState<SupplierProductDto | null>(null);
  const [stockOriginBlockedId, setStockOriginBlockedId] = useState<string | null>(null);
  const [editedStock, setEditedStock] = useState('');
  const [stockReason, setStockReason] = useState('');
  const [stockVariantId, setStockVariantId] = useState('');
  const stockVariants = useSupplierVariants(editingStockProduct);
  const [editingSupplyProduct, setEditingSupplyProduct] = useState<SupplierProductDto | null>(null);
  const [editedSupplyOption, setEditedSupplyOption] = useState<'3hour_local' | '1day' | '3day'>('1day');
  const supplierProducts = productsResource.error ? [] : productsResource.data || [];
  const productAvailable = !!focusProductId && supplierProducts.some(product => product.id === focusProductId);
  useEffect(() => {
    if (!productAvailable || productsResource.loading || subTab !== 'active_products' || showAddForm) return;
    const frame = window.requestAnimationFrame(() => {
      focusedProductRef.current?.focus({ preventScroll: true });
      focusedProductRef.current?.scrollIntoView({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusProductId, productAvailable, productsResource.loading, subTab, showAddForm]);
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
  // G6: the tab label counts PENDING proposals only — the list is an
  // all-status history (approved/rejected rows carry their own badges
  // and resubmit actions), so labelling its length as "awaiting
  // review" overstated the queue (46 vs the 3 actually pending).
  const proposalCounts = proposalStatusCounts(supplierProposedOffers);
  const visibleProposals = proposalFilter === 'all' ? supplierProposedOffers : supplierProposedOffers.filter(proposal => proposal.status === proposalFilter);
  useEffect(() => {
    const outcome = resolveProposalFocus(focusProposalId, supplierProposedOffers, handledFocusRef.current, proposalsResource.loading);
    if (outcome.kind === 'reset') { handledFocusRef.current = null; return; }
    if (outcome.kind === 'skip') return;
    handledFocusRef.current = outcome.focusId;
    setShowAddForm(false);
    setSubTab('proposed_offers');
    setProposalFilter('all');
    if (outcome.targetId !== null) {
      const targetId = outcome.targetId;
      // Let the proposed_offers list render before scrolling/opening.
      const amendment = supplierProposedOffers.some(row => String(row.id) === targetId && row.entity_type === 'product_amendment');
      window.setTimeout(() => {
        scrollToProposal(targetId);
        if (!amendment) setFeedbackProposalId(targetId);
      }, 50);
    }
    onFocusConsumed?.();
  }, [focusProposalId, proposalsResource.loading, supplierProposedOffers, onFocusConsumed]);
  const canManageStock = supplierSession?.permissions?.some(permission => permission === 'supplier.manage' || permission === 'inventory.manage');
  const priceReviews = useSupplierResource(supplierApi.getPriceIncreases);
  const priceIncreases = priceReviews.data ?? [];
  const reloadPriceIncreases = priceReviews.reload;
  const pendingPriceProductIds = new Set(priceIncreases.filter((row) => row.status === 'pending').map((row) => row.productId));


  const handleSaveWholesaleCost = async (productId: string) => {
    if (saving) return;
    const cost = Number(editedCostC);
    if (!Number.isSafeInteger(cost) || cost <= 0) {
      error('قیمت عمده را درست وارد کن.');
      return;
    }

    setSaving(true);
    try {
      const res = await supplierApi.updatePricing(productId, cost);
      if (isAmendment(res)) { queued(); setEditingProduct(null); setEditedCostC(''); return; }
      if (res && res.status === 'pending_review') {
        // Gap 11 — the increase was queued for management review (HTTP 202).
        warning(res.message || 'درخواست افزایش قیمت برای بررسی مدیریت ثبت شد.');
        setEditingProduct(null); setEditedCostC('');
        reloadPriceIncreases();
        await productsResource.reload();
      } else {
        success(`قیمت عمده کالا به ${formatPrice(cost)} تومان تغییر کرد.`); setEditingProduct(null); setEditedCostC(''); await productsResource.reload();
      }
    }
    catch (cause: unknown) { error(cause instanceof Error ? cause.message : 'ذخیره قیمت انجام نشد.'); }
    finally { setSaving(false); }
  };

  const showingDialog = !!(edit || galleryProduct || variantsProduct || reviewsProduct || feedbackProposalId || retiredPrintedCodes.length);
  const editing = originEditingProduct || editingProduct || editingStockProduct || editingSupplyProduct;
  const emptyList = subTab === 'active_products' && !productsResource.loading && !productsResource.error && !supplierProducts.length;
  const emptyProposals = subTab === 'proposed_offers' && !proposalsResource.loading && !proposalsResource.error && !supplierProposedOffers.length;
  const needsCorrection = subTab === 'proposed_offers' && visibleProposals.find(proposal => proposal.status === 'rejected');
  const secondary = showAddForm || showingDialog || !!needsCorrection || !!(editing && subTab === 'active_products')
    || (subTab === 'active_products' && !!(offerOnly || query) && !visibleProducts.length);
  const openButton = <button ref={proposalToggleRef} type="button" aria-expanded={showAddForm} aria-controls="supplier-proposal-form"
    className={'merchant-button supply-propose ' + (secondary ? 'merchant-secondary' : 'merchant-primary')}
    aria-label={showAddForm ? "بازگشت به کالاها" : undefined} onClick={() => { setEdit(null); setShowAddForm(open => !open); }}>
    <span>{showAddForm ? <><ArrowRight size={16} aria-hidden /><span>بازگشت به کالاها</span></> : <><Plus size={16} aria-hidden />پیشنهاد کالای جدید</>}</span>
  </button>;
  const stockCount = !productsResource.loading && !productsResource.error && supplierProducts.length > 0;
  return (
    <div className="merchant-stack supply-products">
      {!showAddForm && <SupplierSectionHeading title="مدیریت کالاها"
        description={'در کالاهای من، قیمت و موجودی را به‌روز کن. نظر مدیر را در پیشنهادها و نتیجهٔ بررسی انحصار را در درخواست‌ها ببین.'}
        status={subTab === 'active_products' && stockCount && (
          <>{fa(activeSupplierProducts.length)} کالای فعال{inactiveSupplierProductsCount > 0 && ' · ' + fa(inactiveSupplierProductsCount) + ' غیرفعال'}</>)}
        action={!emptyList && !emptyProposals && subTab !== 'addons' && subTab !== 'my_challenges' && openButton} />}
      <section id="supplier-proposal-form" ref={proposalFormRef} tabIndex={-1} aria-label={editingPublished ? 'فرم ویرایش کالا' : 'فرم پیشنهاد کالای جدید'} hidden={!showAddForm}>
        {showAddForm && warrantyOptions.error && <PanelIssue retry={warrantyOptions.reload}>فهرست گارانتی دریافت نشد.</PanelIssue>}
      {showAddForm && (
        <SupplierProposeForm
            returnAction={openButton}
            edit={editingPublished ? {
              product: editingPublished.product, canManageStock: !!canManageStock, correction: editingPublished.correction,
              onGallery: () => setGalleryProduct(editingPublished.product),
              onModels: () => setVariantsProduct(editingPublished.product),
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
            onChallengeSubmitted={() => { setShowAddForm(false); if (subTab === 'my_challenges') void challenges.reload(); else setSubTab('my_challenges'); }}
        />
      )}
      </section>
      <div hidden={showAddForm} className="supply-catalog">
        <div role="group" aria-label="بخش‌های کالاها" className="merchant-tabs supply-product-tabs">
          {([
            ['active_products', 'کالاهای من'], ['proposed_offers', 'پیشنهادها'],
            ['my_challenges', 'درخواست‌ها'], ['addons', 'مکمل‌ها'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={subTab === id} onClick={() => setSubTab(id)}>
              {label}
            </button>
          ))}
        </div>
      {subTab === 'active_products' && (
        <div className="merchant-stack">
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
          <SupplierVariantWorkspace session={supplierSession} onChanged={() => {
            void productsResource.reload();
            reloadPriceIncreases();
          }} />
          {(nullOriginDirectCount > 0 || bulkResult) && myWarehouses.some(w => w.isActive) && (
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
          {emptyList && !showAddForm && <SupplierEmptyState title="هنوز کالای تأییدشده‌ای نداری."
            description="کالا را پیشنهاد بده و نتیجهٔ بررسی را در «پیشنهادها» ببین." action={openButton} />}
          {(query || offerOnly) && supplierProducts.length > 0 && !visibleProducts.length && (
            <SupplierEmptyState title={offerOnly ? 'کالای قابل عرضه‌ای با این فیلتر پیدا نشد.' : 'کالایی با این نام یا برند پیدا نشد.'}
              description="برای دیدن همهٔ کالاها، جستجو و فیلتر را پاک کن."
              action={<PanelAction onClick={() => { setProductQuery(''); setOfferOnly(false); }}>{offerOnly ? 'دیدن همهٔ کالاها' : 'پاک کردن جستجو'}</PanelAction>} />
          )}
          {visibleProducts.length > 0 && <div className="supply-rows">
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
                    <div className="merchant-line merchant-meta">
                      <span className="supply-tag">{supplierProductStatusLabel(product)}</span>
                      {pendingPriceProductIds.has(product.id) && <span>قیمت در حال بررسی</span>}
                      {productActive && product.offerReady !== undefined && <span>{product.offerReady ? 'قابل عرضه' : 'در انتظار آمادگی عرضه'}</span>}
                    </div>
                  </div>
                  <div className="supply-product-values">
                    <span>قیمت عمده تو: <strong>{Number.isSafeInteger(effectiveCost) ? fa(effectiveCost) + ' تومان' : 'نامشخص'}</strong></span>
                    <span>موجودی فعلی: <strong>{Number.isFinite(effectiveStock) ? toPersianDigits(effectiveStock) + ' عدد' : 'نامشخص'}</strong></span>
                    {unitCountsByProduct[product.id] && <ProductUnitChip unitCount={sumProductUnitCount(unitCountsByProduct[product.id])} stock={effectiveStock} />}
                  </div>
                </div>
                <div className="merchant-line merchant-meta">
                  {product.brand && <span>{product.brand}</span>}
                  {product.fulfillmentMethod && <span>{product.fulfillmentMethod === 'supplier_direct' ? 'ارسال مستقیم' : 'ارسال از انبار مرکزی'}</span>}
                  {product.fulfillmentMethod === 'supplier_direct' && <span>مبدأ: {originDisplay}</span>}
                </div>
              {product.fulfillmentMethod === 'supplier_direct' && (originEditingProduct?.id === product.id ? (
                <div className="supply-form supply-rule">
                  <label className="supply-field">انبار مبدأ این کالا
                    <select autoFocus aria-label="انبار مبدأ این کالا" value={originWarehouseId} onChange={event => setOriginWarehouseId(event.target.value)}>
                    <option value="">— بدون مبدأ (برای ویرایش موجودی اول انبار انتخاب کن) —</option>
                    {myWarehouses.filter((w: any) => w.isActive).map((w: any) => (<option key={w.id} value={w.id}>{w.name} — {w.cityName}</option>))}
                  </select>
                  </label>
                  <div className="merchant-line">
                    <PanelAction pending={saving} secondary={showingDialog} onClick={async () => { if (saving) return; setSaving(true); try { if (isAmendment(await supplierApi.updateProductOrigin(product.id, originWarehouseId))) { queued(); setOriginEditingProduct(null); return; } success('مبدأ کالا تغییر کرد.'); setOriginEditingProduct(null); setStockOriginBlockedId(null); await productsResource.reload(); } catch (cause: unknown) { error(cause instanceof Error ? cause.message : 'تغییر مبدأ انجام نشد.'); } finally { setSaving(false); } }}>ذخیره مبدأ</PanelAction>
                    <PanelAction secondary onClick={() => setOriginEditingProduct(null)}>انصراف</PanelAction>
                  </div>
                </div>
              ) : null)}
              {editingProduct?.id === product.id && (
                <div className="supply-form supply-rule">
                  <label className="supply-field">قیمت عمده جدید (تومان)
                    <GroupedInput autoFocus aria-label="قیمت عمده جدید (تومان)" value={faText(editedCostC)} onValueChange={setEditedCostC} />
                  </label>
                  <div className="merchant-line">
                    <PanelAction pending={saving} secondary={showingDialog || !!originEditingProduct} onClick={() => handleSaveWholesaleCost(product.id)}>
                      <Save size={16} aria-hidden />ذخیره قیمت
                    </PanelAction>
                    <PanelAction secondary onClick={() => setEditingProduct(null)}>انصراف</PanelAction>
                  </div>
                  <p className="merchant-meta">افزایش قیمت ممکن است نیاز به تأیید مدیر داشته باشد.</p>
                </div>
              )}
              {canManageStock && (editingStockProduct?.id === product.id ? (
                <div className="supply-form supply-rule">
                  {product.schemaVersion === 2 && <SupplierSKUSelect product={product} rows={stockVariants.rows} selectedId={stockVariantId}
                    label="تنوع برای اصلاح موجودی" loading={stockVariants.loading} error={stockVariants.error} retry={stockVariants.reload} disabled={saving}
                    onSelect={id => { setStockVariantId(id); const variant = stockVariants.rows.find(row => row.id === id); setEditedStock(variant ? String(variant.stock) : ''); }} />}
                  {(supplierStockNeedsOrigin(product) || stockOriginBlockedId === product.id) && (
                    <div className="supply-between">
                      <p>برای ویرایش موجودی، اول مبدأ ارسال این کالا را مشخص کن.</p>
                      <PanelAction secondary={!!originEditingProduct || !!editingProduct || showingDialog}
                        onClick={() => { setOriginEditingProduct(product); setOriginWarehouseId(product.originSupplierWarehouseId || ''); }}>تعیین مبدأ ارسال</PanelAction>
                    </div>
                  )}
                  <div className="supply-pair">
                    <label className="supply-field">موجودی کل قابل فروش
                      <GroupedInput autoFocus aria-label="موجودی کل قابل فروش" value={editedStock} onValueChange={setEditedStock} />
                    </label>
                    <label className="supply-field">علت اصلاح موجودی
                      <input aria-label="علت اصلاح موجودی" value={stockReason} onChange={event => setStockReason(event.target.value)} maxLength={500} />
                    </label>
                  </div>
                  <p className="merchant-meta">موجودی قابل فروش همهٔ انبارها را وارد کن.</p>
                  <div className="merchant-line">
                  <PanelAction pending={saving}
                    secondary={showingDialog || !!originEditingProduct || !!editingProduct || supplierStockNeedsOrigin(product) || stockOriginBlockedId === product.id}
                    onClick={async () => {
                      const newStock = Number(editedStock.replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))));
                      if (product.schemaVersion === 2 && (!stockVariantId || !stockVariants.rows.some(row => row.id === stockVariantId))) { error('تنوع دقیق کالا را انتخاب کنید.'); return; }
                      if (editedStock.trim() === '' || !Number.isSafeInteger(newStock) || newStock < 0 || newStock > 2147483647) {
                        error('موجودی باید عدد صحیح از صفر تا ۲۱۴۷۴۸۳۶۴۷ باشد.');
                        return;
                      }
                      if (!stockReason.trim()) { error('علت اصلاح موجودی را وارد کنید.'); return; }

                      if (supplierStockNeedsOrigin(product)) { setStockOriginBlockedId(product.id); return; }
                      if (saving || retiredPrintedCodes.length > 0) return;
                      setSaving(true);
                      try {
                        const response = await supplierApi.updateStock(product.id, newStock, stockReason.trim(), product.schemaVersion === 2 ? stockVariantId : undefined) as unknown as StockAdjustResponse;
                        if (isAmendment(response)) {
                          queued(); setEditingStockProduct(null); setStockReason(''); setEditedStock(''); return;
                        }
                        if (response.delta !== 0) invalidateUnitCounts(product.id);
                        if (response.delta < 0) {
                          const codes = retiredPrintedCodesOf(response);
                          if (codes.length > 0) setRetiredPrintedCodes(codes);
                        }
                        success('موجودی ذخیره شد.');
                        setEditingStockProduct(null);
                        setStockOriginBlockedId(null);
                        setEditedStock('');
                        setStockReason('');
                        await productsResource.reload();
                      } catch (cause: unknown) {
                        if (isStockOriginRequiredError(cause)) {
                          setStockOriginBlockedId(product.id);
                        } else {
                          error(stockAdjustmentErrorMessage(cause, 'ذخیره موجودی انجام نشد.'));
                        }
                      }
                      finally { setSaving(false); }
                    }}
                  >ثبت موجودی</PanelAction>
                  <PanelAction secondary
                    onClick={() => {
                      setEditingStockProduct(null);
                      setStockOriginBlockedId(null);
                      setEditedStock('');
                      setStockReason('');
                    }}
                  >انصراف</PanelAction>
                  </div>
                </div>
              ) : null)}
               {supplierProposedOffers.filter(p => p.entity_type === 'product_amendment' && p.productId === product.id && p.status === 'pending').map(p =>
                <p className="merchant-meta" key={p.id}>{p.title.split(' • ')[0]} در انتظار تأیید سوپرادمین</p>)}
              {editing?.id !== product.id && <div className="supply-product-actions">
                <button type="button" onClick={() => openEdit(product)}><Edit3 aria-hidden size={16} />ویرایش اطلاعات</button>
                {canManageStock && <button type="button" onClick={() => {
                  setEditingStockProduct(product);
                  setStockOriginBlockedId(null);
                  setStockReason('');
                  setStockVariantId('');
                  setEditedStock(product.schemaVersion === 2 ? '' : String(effectiveStock ?? ''));
                }}>ویرایش موجودی</button>}
                <button type="button" aria-label={'عوض‌کردن قیمت عمده ' + product.title}
                  onClick={() => { setEditingProduct(product); setEditedCostC(String(effectiveCost ?? '')); }}>
                  <Edit3 aria-hidden size={16} />ویرایش قیمت
                </button>
                <button type="button" onClick={() => { invalidateUnitCounts(product.id); setVariantsProduct(product); }}>
                  <Layers aria-hidden size={16} />مدل‌های کالا
                </button>
              </div>}
              <details className="supply-detail">
                <summary>گزینه‌های کالا</summary>
                <div className="supply-product-actions">
                  <button type="button" onClick={() => setEdit({ product, availability: true })}>{product.isActive === false ? 'فعال‌سازی فروش' : 'توقف فروش'}</button>
                  {onPrepareShipment && <button type="button" onClick={() => onPrepareShipment(product.id)}>افزودن به محموله</button>}
                  <button type="button" onClick={() => setGalleryProduct(product)}><ImageIcon aria-hidden size={16} />گالری تصاویر</button>
                  {product.fulfillmentMethod === 'supplier_direct' && (
                    <button type="button" onClick={() => { setOriginEditingProduct(product); setOriginWarehouseId(product.originSupplierWarehouseId || ''); }}>تغییر مبدأ ارسال</button>
                  )}
                  {(product.reviewsCount ?? 0) > 0 && (
                    <button type="button" onClick={() => setReviewsProduct(product)}><Star aria-hidden size={16} />مشاهده نظرات</button>
                  )}
                </div>
                {product.supplierWarranty && <p className="merchant-meta">گارانتی {product.supplierWarranty}</p>}
                {(product.reviewsCount ?? 0) > 0 && <p className="merchant-meta">
                  {product.rating != null && <>امتیاز {fa(product.rating)} از ۵ · </>}{fa(product.reviewsCount!)} نظر
                </p>}
              {editingSupplyProduct?.id === product.id ? (
                <div className="supply-form">
                  <fieldset className="supply-field" disabled={saving}>
                    <legend className="supply-label">زمان آماده‌سازی سفارش</legend>
                    <div className="supply-options">
                      {([['3hour_local', '۳ ساعته'], ['1day', '۱ روزه'], ['3day', '۳ روزه']] as const).map(([value, label]) => (
                        <label key={value} className="merchant-line">
                          <input type="radio" name={`supply-${product.id}`} value={value}
                            checked={editedSupplyOption === value} onChange={() => setEditedSupplyOption(value)} />
                          {label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="merchant-line">
                    <PanelAction pending={saving} secondary={showingDialog || !!originEditingProduct || !!editingProduct || !!editingStockProduct}
                      onClick={async () => { if (saving) return; setSaving(true); try { if (isAmendment(await supplierApi.updateSupplyOption(product.id, editedSupplyOption))) { queued(); setEditingSupplyProduct(null); return; } success('سرعت آماده‌سازی ذخیره شد.'); setEditingSupplyProduct(null); await productsResource.reload(); } catch (e: any) { error(e.message || 'ذخیره انجام نشد.'); } finally { setSaving(false); } }}>ذخیره</PanelAction>
                    <PanelAction secondary onClick={() => setEditingSupplyProduct(null)}>انصراف</PanelAction>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 py-2">
                  <span className="text-xs text-slate-600">آماده‌سازی سفارش: <strong className="text-brand-deep">{effectiveSupplyOption === '3hour_local' ? '۳ ساعته' : effectiveSupplyOption === '3day' ? '۳ روزه' : '۱ روزه'}</strong></span>
                  <button type="button" onClick={() => { setEditingSupplyProduct(product); setEditedSupplyOption(effectiveSupplyOption as '3hour_local' | '1day' | '3day'); }} className="min-h-11 rounded-lg bg-white px-3 text-xs font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand">ویرایش آماده‌سازی</button>
                </div>
              )}
              </details>
            </article>
            );
          })}
          </div>}
        </div>
      )}

      {subTab === 'proposed_offers' && (
        <div className="merchant-stack">
          <SupplierResourceState loading={proposalsResource.loading} error={proposalsResource.error} retry={proposalsResource.reload} />
          {!!proposalCounts.total && <dl className="merchant-strip">
            <div><dt>کل پیشنهادها</dt><dd>{fa(proposalCounts.total)}</dd></div>
            <div><dt>در انتظار بررسی</dt><dd>{fa(proposalCounts.pending)}</dd></div>
            <div><dt>نیازمند اصلاح</dt><dd>{fa(rejectedProposals.length)}</dd></div>
          </dl>}
          {supplierProposedOffers.length > 0 && <label className="supply-field">
            وضعیت پیشنهادها
            <select value={proposalFilter} onChange={event => setProposalFilter(event.target.value as SupplierProposalStatus | 'all')}>
              <option value="all">همهٔ پیشنهادها</option><option value="pending">در انتظار بررسی</option>
              <option value="rejected">نیازمند اصلاح</option><option value="approved">تأییدشده</option>
            </select>
          </label>}
          {!proposalsResource.loading && !proposalsResource.error && (supplierProposedOffers.length === 0 ? (
            !showAddForm && <SupplierEmptyState title="هنوز پیشنهادی نفرستاده‌ای." description="برای بررسی مدیر، اطلاعات کالایت را بفرست." action={openButton} />
          ) : !visibleProposals.length ? (
            <SupplierEmptyState title="پیشنهادی با این وضعیت پیدا نشد." description="وضعیت دیگری را انتخاب کن یا همهٔ پیشنهادها را ببین."
              action={<PanelAction secondary onClick={() => setProposalFilter('all')}>دیدن همهٔ پیشنهادها</PanelAction>} />
          ) : (
            <div className="supply-rows">
              {visibleProposals.map(prop => (
                <article key={prop.id} id={`proposal-card-${prop.id}`} className="supply-order"
                  data-highlight={highlightedProposalId === String(prop.id) || undefined}>
                  <div className="supply-between">
                    <h3>{prop.title}</h3>
                    <span className="supply-tag">{prop.status === 'approved' ? 'تأییدشده' : prop.status === 'rejected' ? 'نیازمند اصلاح'
                      : prop.status === 'pending' ? 'در انتظار بررسی' : 'وضعیت نامشخص'}</span>
                  </div>
                  <div className="merchant-line merchant-meta">
                    <span>شناسه <bdi dir="ltr">{prop.id}</bdi></span>
                    {prop.barcode && <span>بارکد <bdi dir="ltr">{prop.barcode}</bdi></span>}
                    {prop.created_at && <time dateTime={prop.created_at}>{new Date(prop.created_at).toLocaleDateString('fa-IR')}</time>}
                  </div>
                  {prop.supplierBaseCost != null && <span>قیمت عمده <strong>{fa(prop.supplierBaseCost)} تومان</strong></span>}
                  {prop.rejection_reason && prop.status === 'rejected' && <p>علت عدم تأیید · {prop.rejection_reason}</p>}
                  {prop.rejection_reason && prop.status === 'approved' && <p>یادداشت مدیر · {prop.rejection_reason}</p>}
                  <div>
                    {prop.status === 'approved' && prop.product_id && onOpenProduct && (
                      <PanelAction secondary onClick={() => onOpenProduct(prop.product_id!)}>مشاهدهٔ کالای تأییدشده</PanelAction>
                    )}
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
          ))}
        </div>
      )}
      {subTab === 'my_challenges' && (
        <div className="merchant-stack">
          <SupplierSectionHeading title="بررسی انحصار" description="اگر هنگام پیشنهاد کالا درخواست بررسی انحصار بدهی، نتیجه را اینجا می‌بینی." />
          <SupplierResourceState loading={challenges.loading || (!challenges.data && !challenges.error)} error={challenges.error} retry={challenges.reload} />
          {!challenges.loading && !challenges.error && challenges.data && (challenges.data.length === 0 ? (
            <SupplierEmptyState title="هنوز درخواست بررسی انحصار ثبت نکرده‌ای." description="این درخواست را در صورت نیاز هنگام پیشنهاد کالا ثبت کن." action={openButton} />
          ) : (
            challenges.data.map((ch: any) => {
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
            })
          ))}
          {!!challenges.data?.length && <div>{openButton}</div>}
        </div>
      )}
      <div hidden={subTab !== 'addons'}>
        <SupplierAddonsWidget ownProducts={supplierProducts.map(item => ({ id: item.id, title: item.title }))} />
      </div>
      </div>

      {edit?.availability && <SupplierAvailabilityDialog product={edit.product} onClose={() => setEdit(null)} onQueued={queued} />}
      {galleryProduct && (
        <SupplierGalleryModal productId={galleryProduct.id} productTitle={galleryProduct.title} onClose={() => { setGalleryProduct(null); void proposalsResource.reload(); }} onChanged={() => productsResource.reload()} />
      )}
      {variantsProduct && (
        <SupplierVariantsModal key={variantsProduct.id} productId={variantsProduct.id} productTitle={variantsProduct.title} productBaseCost={variantsProduct.supplierBaseCost}
          onClose={() => { setVariantsProduct(null); void proposalsResource.reload(); }} onUnitCountsLoaded={storeUnitCounts}
          onChanged={() => { invalidateUnitCounts(variantsProduct.id); void productsResource.reload(); }} />
      )}
      {retiredPrintedCodes.length > 0 && <RetiredPrintedCodesPanel codes={retiredPrintedCodes} onAcknowledge={() => setRetiredPrintedCodes([])} />}
      {reviewsProduct && (
        <SupplierReviewsModal productId={reviewsProduct.id} productTitle={reviewsProduct.title} rating={reviewsProduct.rating ?? 0} reviewsCount={reviewsProduct.reviewsCount ?? 0} onClose={() => setReviewsProduct(null)} />
      )}
      {feedbackProposalId && (
        <SupplierFeedbackModal proposalId={feedbackProposalId} onClose={() => setFeedbackProposalId(null)} onResubmitted={() => proposalsResource.reload()} />
      )}
    </div>
  );
};
