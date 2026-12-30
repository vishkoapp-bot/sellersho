import { SupplierSteps } from './SupplierGuide';
import React, { useState, useEffect, useCallback, useId, useRef } from 'react';
import { useSupplierResource } from './useSupplierResource';
import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { fa, GroupedInput, inputDigits, PanelAction } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { SupplierDialog } from './SupplierDialog';
import { supplierApi, type SupplierProductVariantDto } from '../../services/supplierApi';
import { ApiError } from '../../services/apiClient';
import { createCartonDraftOperation } from '../../services/cartonDraft';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { normalizePersianText } from '../../utils/routing';
import { ContextSupportButton } from '../support/ContextSupportButton';
import { SupplierCartonDetails } from './SupplierCartonDetails';
import { renderCartonCode128Svg } from '../../vendor/code128';
import { LABEL_SPECS, normalizeLabelBrand } from '../../utils/labelSpecs';
import { MinusCircle, PlusCircle, Printer, RefreshCw, X } from 'lucide-react';

const SHIPMENT_STATUS_LABELS: Record<string, string> = { draft: "پیش‌نویس", created: "ثبت‌شده", sent: "ارسال‌شده", partially_received: "بخشی رسیده", in_transit: "در راه انبار", received: "به انبار رسید", qc_passed: "کنترل کیفیت: قبول شد", qc_failed: "کنترل کیفیت: رد شد", cancelled: "لغو شده" };
const OPEN_SHIPMENT_STATUSES = new Set(['draft', 'created', 'sent', 'in_transit', 'partially_received']);

type ShipmentLabel = { id: string; shipment_code: string; item_count?: number; created_at?: string; status?: string };

const parseQuantity = (value: string) => {
  const digits = normalizePersianText(value.trim());
  if (!/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)$/.test(digits)) return NaN;
  return Number(digits.replace(/[,٬]/g, ''));
};

const renderCartonQrSvg = (matrix: boolean[][]) => {
  const size = matrix.length;
  const modules = matrix.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`<rect x="${x}" y="${y}" width="1" height="1"/>`] : [])).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 ${size + 2} ${size + 2}" shape-rendering="crispEdges" aria-hidden="true"><rect x="-1" y="-1" width="${size + 2}" height="${size + 2}" fill="white"/>${modules}</svg>`;
};

const printCartonLabel = async (shipment: ShipmentLabel, brandName?: string, brandLogo?: string) => {
  const created = shipment.created_at ? new Date(shipment.created_at).toLocaleDateString("fa-IR") : "";
  const win = window.open("", "_blank");
  if (!win) return false;
  try {
    win.opener = null;
    const doc = win.document;
    doc.documentElement.lang = 'fa';
    doc.documentElement.dir = 'rtl';
    document.fonts.forEach(face => {
      if (face.family.includes('Vazirmatn')) doc.fonts.add(face);
    });
    doc.title = 'برچسب کارتن محموله';
    const styles = doc.createElement('style');
    styles.textContent = `
      @page { size: ${LABEL_SPECS.carton.widthMm}mm ${LABEL_SPECS.carton.heightMm}mm; margin: 0; }
      * { box-sizing: border-box; }
      body { margin: 0; color: black; font: 6pt Vazirmatn, sans-serif; letter-spacing: 0; font-variant-numeric: tabular-nums; }
      main { width: ${LABEL_SPECS.carton.widthMm}mm; max-width: 100%; height: ${LABEL_SPECS.carton.heightMm}mm; margin: 0 auto; border: 1.2pt solid currentColor; padding: 1.25mm 1.5mm 1mm; break-inside: avoid; overflow: hidden; }
      header { display: flex; justify-content: space-between; align-items: center; gap: 1.5mm; border-block-end: .6pt solid currentColor; padding-block-end: .65mm; }
      header .brand { display: inline-flex; align-items: center; gap: .75mm; font-weight: bold; }
      header .brand img { width: 4mm; height: 4mm; object-fit: contain; }
      h1, p { margin: 0; }
      h1 { font-size: 7pt; }
      .summary { margin-block-start: .65mm; display: flex; justify-content: space-between; gap: 1.5mm; font-size: 5.5pt; }
      .code-row { display: grid; grid-template-columns: 1fr 10mm; align-items: center; gap: 1.5mm; }
      strong { display: block; margin-block-start: .35mm; text-align: center; font-size: 11pt; font-weight: 700; overflow-wrap: anywhere; }
      .qr { width: 10mm; height: 10mm; }
      .qr svg { display: block; width: 100%; height: 100%; }
      .barcode { display: block; margin: .25mm auto 0; width: 100%; max-height: 5mm; overflow: hidden; }
      .barcode svg { display: block; max-height: 5mm; }
      footer { margin-block-start: .25mm; border-block-start: .6pt solid currentColor; padding-block-start: .45mm; text-align: center; font-size: 4.8pt; line-height: 1.1; }
    `;
    doc.head.append(styles);
    const label = doc.createElement('main');
    const header = doc.createElement('header');
    const heading = doc.createElement('h1');
    heading.textContent = 'برچسب محموله انبار';
    const brand = normalizeLabelBrand({ name: brandName });
    if (brand.name || brandLogo?.trim()) {
      const brandNode = doc.createElement('span');
      brandNode.className = 'brand';
      if (brandLogo?.trim()) {
        const logo = doc.createElement('img');
        logo.src = brandLogo.trim();
        logo.alt = '';
        brandNode.append(logo);
      }
      if (brand.name) brandNode.append(doc.createTextNode(brand.name));
      header.append(heading, brandNode);
    } else {
      header.append(heading);
    }
    label.append(header);
    const summary = doc.createElement('p');
    summary.className = 'summary';
    const itemCount = doc.createElement('span');
    itemCount.textContent = shipment.item_count == null ? '' : `${fa(shipment.item_count)} تنوع کالا`;
    const scanHint = doc.createElement('span');
    scanHint.textContent = 'اسکن برای پذیرش انبار';
    summary.append(itemCount, scanHint);
    label.append(summary);
    const codeRow = doc.createElement('div');
    codeRow.className = 'code-row';
    const code = doc.createElement('strong');
    code.dir = 'ltr';
    code.textContent = shipment.shipment_code;
    const qr = doc.createElement('div');
    qr.className = 'qr';
    const { encodeQrMatrix } = await import('../seller/SellerLinksTab');
    qr.innerHTML = renderCartonQrSvg(encodeQrMatrix(shipment.shipment_code));
    codeRow.append(code, qr);
    label.append(codeRow);
    const barcodeSvg = renderCartonCode128Svg(shipment.shipment_code);
    if (barcodeSvg) {
      const barcode = doc.createElement('div');
      barcode.className = 'barcode';
      barcode.innerHTML = barcodeSvg;
      label.append(barcode);
    }
    const meta = doc.createElement('p');
    meta.textContent = created ? `تاریخ ثبت: ${created}` : 'برچسب پذیرش محموله';
    const instruction = doc.createElement('p');
    instruction.textContent = 'این برچسب را روی سطح بیرونی کارتن بچسبانید.';
    const footer = doc.createElement('footer');
    footer.append(meta, instruction);
    label.append(footer);
    doc.body.append(label);
    await doc.fonts.ready;
    win.focus();
    win.print();
    return true;
  } catch {
    win.close();
    return false;
  }
};

interface ShipmentFlowProps {
  stage?: 'prepare' | 'track';
  requestedProduct?: { id: string };
  onShipmentCreated?: () => void;
  onOpenWarehouses?: () => void;
  active?: boolean;
  openOnly?: boolean;
  onPrepare?: () => void;
  onProducts?: () => void;
}

export const SupplierLabeledInboundTab: React.FC<ShipmentFlowProps> = ({ stage, requestedProduct, onShipmentCreated, onOpenWarehouses, active = true, openOnly, onPrepare, onProducts }) => {
  const { toPersianDigits, supplierSession } = useStore();
  const displayStock = (count: number) => toPersianDigits(count.toLocaleString('fa-IR-u-nu-latn').replace(/,/g, '٬'));
  const { success, error } = useToast();
  const products = useSupplierResource(supplierApi.getProducts);
  const [productId, setProductId] = useState('');
  const [productQuery, setProductQuery] = useState('');
  const searchTerm = normalizePersianText(productQuery.trim()).toLowerCase();
  const productOptions = (products.data ?? []).filter(product => product.id === productId ||
    !searchTerm || [product.title, product.slug, product.brand, product.id].some(value =>
      value && normalizePersianText(value).toLowerCase().includes(searchTerm)));
  const warehouses = useSupplierResource(supplierApi.getCentralWarehouses);
  const destinations = warehouses.data ?? [];
  const hasOpenDestination = destinations.some(warehouse => warehouse.isReceivingOpen !== false);
  const sourceWarehouses = useSupplierResource(supplierApi.getMyWarehouses);
  const activeSources = (sourceWarehouses.data ?? []).filter(warehouse => warehouse.isActive !== false);
  const preferredSource = activeSources.find(warehouse => warehouse.isDefault) ?? (activeSources.length === 1 ? activeSources[0] : undefined);
  const preferredSourceId = !sourceWarehouses.loading && !sourceWarehouses.error ? preferredSource?.id : undefined;
  const sourceUnavailable = !sourceWarehouses.loading && !sourceWarehouses.error && activeSources.length === 0;
  const sourceInventory = useSupplierResource(supplierApi.getInventoryLocations);
  const [sourceSelection, setSourceSelection] = useState<string>();
  const sourceId = activeSources.find(warehouse => warehouse.id === sourceSelection)?.id ?? '';
  const [sourceKind, setSourceKind] = useState('transfer');
  const [externalReference, setExternalReference] = useState('');
  const [sourceReason, setSourceReason] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const destinationId = destinations.find(warehouse => warehouse.id === warehouseId && warehouse.isReceivingOpen !== false)?.id ?? '';
  const loadVariants = useCallback(() => productId ? supplierApi.getVariants(productId) : Promise.resolve([]), [productId]);
  const variants = useSupplierResource(loadVariants);
  const [lines, setLines] = useState<{ variant: SupplierProductVariantDto; productTitle: string; expectedQty: string }[]>([]);
  const shipments = useSupplierResource(supplierApi.getShipments);
  const [shipmentQuery, setShipmentQuery] = useState('');
  const [shipmentStatus, setShipmentStatus] = useState('');
  const [detailsId, setDetailsId] = useState('');
  const [actionError, setActionError] = useState('');
  const [pendingShipmentId, setPendingShipmentId] = useState<string | null>(null);
  const shipmentActionRef = useRef(false);
  const [cancelTarget, setCancelTarget] = useState<ShipmentLabel | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [created, setCreated] = useState<ShipmentLabel | null>(null);
  const receiptId = useId();
  const trackingHeading = useRef<HTMLHeadingElement>(null);
  const focusTracking = useRef(false);
  const draftOperation = useRef(createCartonDraftOperation());
  const submittingRef = useRef(false);
  const wasActive = useRef(active);
  useEffect(() => {
    draftOperation.current.reset();
    focusTracking.current = false;
    setLines([]);
    setCreated(null);
    setDetailsId('');
    setProductId('');
    setProductQuery('');
    setWarehouseId('');
    setSourceSelection(undefined);
    setSourceKind('transfer');
    setExternalReference('');
    setSourceReason('');
    setSubmitError('');
    setActionError('');
  }, [supplierSession?.supplierId, supplierSession?.token]);
  useEffect(() => {
    if (preferredSourceId) setSourceSelection(current => current ?? preferredSourceId);
  }, [preferredSourceId]);
  useEffect(() => {
    if (active && !wasActive.current) {
      void sourceWarehouses.reload();
      void sourceInventory.reload();
    }
    wasActive.current = active;
  }, [active, sourceWarehouses.reload, sourceInventory.reload]);
  useEffect(() => {
    if (requestedProduct) setProductId(requestedProduct.id);
  }, [requestedProduct, supplierSession?.supplierId, supplierSession?.token]);
  useEffect(() => {
    if (!active || stage === 'prepare') setCancelTarget(null);
  }, [active, stage]);
  useEffect(() => {
    if (active && stage !== 'prepare' && created && focusTracking.current) {
      focusTracking.current = false;
      trackingHeading.current?.focus();
    }
  }, [active, created, stage]);
  useEffect(() => {
    setShipmentStatus('');
    setShipmentQuery('');
  }, [openOnly]);
  const normalizedQuery = normalizePersianText(shipmentQuery.trim()).toUpperCase();
  const visibleShipments = (shipments.data ?? []).filter(shipment => (!openOnly || OPEN_SHIPMENT_STATUSES.has(shipment.status))
    && (!shipmentStatus || shipment.status === shipmentStatus)
    && String(shipment.shipment_code ?? '').toUpperCase().includes(normalizedQuery));
  const createdStatus = (shipments.data ?? []).find(shipment => shipment.id === created?.id)?.status ?? created?.status ?? 'draft';
  const createdInList = visibleShipments.some(shipment => shipment.id === created?.id);

  const print = async (shipment: ShipmentLabel) => {
    if (!await printCartonLabel(shipment, supplierSession?.companyName, supplierSession?.logoUrl)) error('پنجره چاپ باز نشد. اجازه باز شدن پنجره‌های چاپ را در مرورگر بده و دوباره تلاش کن.');
  };
  const changeDispatch = async (id: string, action: 'dispatch' | 'cancel') => {
    if (shipmentActionRef.current) return;
    shipmentActionRef.current = true;
    setPendingShipmentId(id);
    setActionError('');
    try {
      await supplierApi.changeShipmentDispatch(id, action);
      setCreated(current => current?.id === id ? null : current);
      success(action === 'dispatch' ? 'ارسال محموله ثبت شد.' : 'محموله لغو شد.');
      await shipments.reload();
      void sourceInventory.reload();
    } catch (cause: unknown) {
      setActionError(cause instanceof Error ? cause.message : action === 'dispatch' ? 'ارسال ثبت نشد.' : 'لغو ثبت نشد.');
      if (cause instanceof ApiError && cause.status === 409) await shipments.reload();
    } finally {
      shipmentActionRef.current = false;
      setPendingShipmentId(null);
    }
  };
  const sourceStock = new Map<string, number>();
  for (const row of sourceInventory.data?.inventory ?? []) {
    if (row.variantId && row.supplierWarehouseId === sourceId && row.ownerType === 'supplier'
        && row.locationType === 'supplier' && row.status === 'sellable') {
      sourceStock.set(row.variantId, (sourceStock.get(row.variantId) ?? 0) + row.quantity);
    }
  }
  const showSourceStock = sourceKind === 'transfer' && !!sourceId && !!sourceInventory.data
    && !sourceInventory.loading && !sourceInventory.error;
  const addVariant = (variant: SupplierProductVariantDto) => {
    const productTitle = products.data?.find(product => product.id === productId)?.title ?? '';
    setLines(previous => previous.some(line => line.variant.id === variant.id) ? previous : [...previous, { variant, productTitle, expectedQty: '' }]);
  };
  const removeVariant = (id: string) => { setLines((prev) => prev.filter((l) => l.variant.id !== id)); };
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setSubmitError('');
    if (warehouses.loading || warehouses.error || !destinationId) { setSubmitError('انبار مقصدی را انتخاب کن که پذیرش محموله دارد.'); return; }
    const items = lines.map((l) => ({ variant_id: l.variant.id, expected_qty: parseQuantity(l.expectedQty) }));
    if (items.length === 0) { setSubmitError('حداقل یک تنوع کالا به محموله اضافه کن.'); return; }
    const invalidLine = items.findIndex(item => !Number.isSafeInteger(item.expected_qty) || item.expected_qty <= 0 || item.expected_qty > 2147483647);
    if (invalidLine !== -1) {
      const line = lines[invalidLine];
      setSubmitError(`تعداد «${line.variant.variant_name}» را از ۱ تا ۲٬۱۴۷٬۴۸۳٬۶۴۷ وارد کن.`);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (sourceKind === 'transfer' && (sourceWarehouses.loading || sourceWarehouses.error || !sourceId)) throw new Error('یک انبار مبدأ فعال را انتخاب کن.');
      if (sourceKind === 'external_replenishment') {
        if (!externalReference.trim()) throw new Error('شماره فاکتور خرید یا شماره مدرک ورود کالا را وارد کن.');
        if (!sourceReason.trim()) throw new Error('دلیل ورود کالا را بنویس، مثلاً خرید از تولیدکننده.');
      }
      const source = sourceKind === 'transfer' ? {source_kind: sourceKind, supplier_warehouse_id: sourceId} : {source_kind: sourceKind, external_reference: externalReference.trim(), reason: sourceReason.trim()};
      const shipment = await draftOperation.current.submit({ items, warehouse_id: destinationId, source });
      draftOperation.current.reset();
      focusTracking.current = true;
      setCreated(shipment);
      setDetailsId(shipment.id);
      setShipmentQuery('');
      setShipmentStatus('');
      onShipmentCreated?.();
      setLines([]);
      setExternalReference('');
      setSourceReason('');
      success("محموله ثبت شد. کدش را روی کارتن بنویس.");
      await shipments.reload();
    } catch (cause: unknown) {
      setSubmitError(cause instanceof Error ? cause.message : 'ثبت محموله انجام نشد.');
      if (cause instanceof ApiError && cause.body?.code === 'shipment_destination_unavailable') void warehouses.reload();
    }
    finally {
      if (sourceKind === 'transfer') void sourceInventory.reload();
      submittingRef.current = false;
      setSubmitting(false);
    }
  };
  const sourceReasonText = sourceWarehouses.loading ? 'در حال دریافت انبارهای مبدأ…' :
    sourceWarehouses.error || (sourceUnavailable ? 'هنوز انبار فعالی ثبت نشده است.' : undefined);
  const destinationReason = warehouses.loading ? 'در حال دریافت مقصدها…' :
    warehouses.error || (!hasOpenDestination ? 'فعلاً هیچ انبار مرکزی برای پذیرش محموله باز نیست.' : undefined);
  const dispatchReason = shipments.loading ? 'در حال دریافت محموله‌ها…' :
    shipments.error || (pendingShipmentId !== null ? 'در حال ثبت تغییرات محموله…' : undefined);
  const hasFilters = !!(shipmentQuery || shipmentStatus);
  const nextShipment = visibleShipments.find(shipment => shipment.status === 'draft');
  const quantities = lines.map(line => parseQuantity(line.expectedQty));
  const units = quantities.every(q => Number.isSafeInteger(q) && q > 0 && q <= 2147483647)
    ? quantities.reduce((sum, q) => sum + q, 0) : 0;
  const hasOrigin = sourceKind === 'transfer' ? !!sourceId : !!externalReference.trim() && !!sourceReason.trim();
  const preparation = !units ? 0 : !hasOrigin || !destinationId ? 1 : 2;
  const pendingText = submitting ? 'در حال ثبت محموله…' : undefined;
  const [printing, setPrinting] = useState('');
  async function printLabel(shipment: ShipmentLabel) {
    setPrinting(shipment.id);
    try { await print(shipment); } finally { setPrinting(''); }
  }

  return (
    <div className="supply-cartons">
      <section hidden={stage === 'track'}>
        <SupplierSectionHeading title="محمولهٔ جدید" status={lines.length ? `${fa(lines.length)} تنوع در کارتن` : 'کارتن خالی'}
          help="برای انتقال از موجودی قبلی، انبار مبدأ را انتخاب کنید. کالای تازه با شمارهٔ فاکتور یا مدرک ورود ثبت می‌شود. پس از ثبت، کد کارتن را روی بسته بنویسید یا برچسب را چاپ کنید." />
        <div className="supplier-columns">
        <form onSubmit={submit} className="supply-form supplier-card">
          <span className="merchant-meta">مرحله {fa(preparation + 1)} از ۵</span>
          <progress className="supplier-progress" aria-label="آماده‌سازی محموله" max={5} value={preparation + 1} />
          <fieldset disabled={submitting} title={pendingText} className="supply-form supply-rule">
            <legend>محتویات کارتن</legend>
            <h3>کدام کالاها را می‌فرستید؟</h3>
            <SupplierResourceState loading={products.loading} rows={1} error={products.error} retry={products.reload} />
            {(!!productQuery || (products.data?.length ?? 0) > 5) && <>
              <input type="search" aria-label="جست‌وجو در کالاها" placeholder="جست‌وجوی نام یا کد کالا" value={productQuery}
                onChange={event => setProductQuery(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
              {searchTerm && !productOptions.some(product => product.id !== productId) &&
                <p role="status">کالای دیگری با این مشخصات پیدا نشد.</p>}
            </>}
            <label className="supply-field">افزودن کالا به محموله
              <select id="carton-product" value={productId} onChange={event => { setProductId(event.target.value); setProductQuery(''); }}>
                <option value="">انتخاب کالا</option>
                {productOptions.map(product => <option key={product.id} value={product.id}>{product.title}</option>)}
              </select>
            </label>
            {!products.error && !products.loading && !products.data?.length && <SupplierEmptyState title="کالایی برای ارسال ندارید."
              description="برای ارسال به انبار، ابتدا یک کالای تأییدشده لازم است."
              action={onProducts ? <PanelAction secondary onClick={onProducts}>رفتن به کالاها و تنوع‌ها</PanelAction> :
                <PanelAction secondary onClick={products.reload}>دریافت دوبارهٔ کالاها</PanelAction>} />}
            {sourceKind === 'transfer' && sourceId && (sourceInventory.error ? (
              <SupplierResourceState loading={false} error={sourceInventory.error} retry={sourceInventory.reload} />
            ) : (
              <div className="merchant-line">
                <PanelAction secondary onClick={sourceInventory.reload} pending={sourceInventory.loading}>
                  <RefreshCw aria-hidden size={16} />به‌روزرسانی موجودی مبدأ
                </PanelAction>
              </div>
            ))}
            {productId && <SupplierResourceState loading={variants.loading} rows={1} error={variants.error} retry={variants.reload} />}
            {productId && !variants.loading && !variants.error && variants.data && (
              <div className="supply-form">
                {variants.data.length === 0 ? <SupplierEmptyState title="این کالا تنوعی ندارد."
                  description="برای ارسال کالا، ابتدا یک مدل ثبت کنید."
                  action={onProducts ? <PanelAction secondary onClick={onProducts}>بررسی کالا و تنوع‌ها</PanelAction> :
                    <PanelAction secondary onClick={variants.reload}>دریافت دوبارهٔ مدل‌ها</PanelAction>} /> : variants.data.map(v => {
                  const picked = lines.some(l => l.variant.id === v.id);
                  return <button key={v.id} type="button" onClick={() => addVariant(v)} disabled={picked}
                    title={picked ? 'این مدل به کارتن اضافه شده است.' : undefined} className="supply-pick-model">
                    <span>{v.variant_name}</span>
                    <bdi dir="ltr">{v.spnc}</bdi>
                    {showSourceStock && <span className="merchant-meta">موجودی قابل رزرو {displayStock(sourceStock.get(v.id) ?? 0)}</span>}
                    <strong>{picked ? 'افزوده شد' : 'افزودن به کارتن'}</strong>
                  </button>;
                })}
              </div>
            )}
            {lines.length > 0 && (
              <ul className="supply-rows">
                {lines.map(l => {
                  const available = sourceStock.get(l.variant.id) ?? 0;
                  const count = l.expectedQty ? parseQuantity(l.expectedQty) : 0;
                  const exceedsAvailable = showSourceStock && count > available;
                  const setQuantity = (expectedQty: string) => setLines(prev =>
                    prev.map(x => x.variant.id === l.variant.id ? { ...x, expectedQty } : x));
                  return <li key={l.variant.id} className="supply-carton-line">
                    <div className="supply-form">
                      <strong>{l.variant.variant_name}</strong>
                      <span className="merchant-meta">{l.productTitle} · <bdi dir="ltr">{l.variant.spnc}</bdi></span>
                      {showSourceStock && <span className="merchant-meta">
                        موجودی قابل رزرو {displayStock(available)}{exceedsAvailable ? ' · کمتر از تعداد واردشده' : ''}
                      </span>}
                    </div>
                    <button type="button" aria-label={'افزایش تعداد ' + l.variant.variant_name}
                      disabled={!Number.isSafeInteger(count) || count >= 2147483647} onClick={() => setQuantity(String(count + 1))}>
                      <PlusCircle size={21} aria-hidden />
                    </button>
                    <GroupedInput value={l.expectedQty} className="supply-input" onValueChange={setQuantity}
                      placeholder="تعداد" aria-label={`تعداد ${l.variant.variant_name}`} />
                    <button type="button" aria-label={'کاهش تعداد ' + l.variant.variant_name}
                      disabled={!Number.isSafeInteger(count) || count <= 1} onClick={() => setQuantity(String(count - 1))}>
                      <MinusCircle size={21} aria-hidden />
                    </button>
                    <button type="button" onClick={() => removeVariant(l.variant.id)} aria-label={`حذف ${l.variant.variant_name} از محموله`}>
                      <X aria-hidden size={20} />
                    </button>
                  </li>;
                })}
              </ul>
            )}
          </fieldset>
          <fieldset disabled={submitting} title={pendingText} className="supply-form supply-rule">
            <legend>مبدأ و مقصد</legend>
            <label className="supply-field">کالا از کجا می‌آید؟
              <select aria-label="نوع مبدأ محموله" value={sourceKind} onChange={event => setSourceKind(event.target.value)}>
                <option value="transfer">از موجودی یکی از انبارهای من</option>
                <option value="external_replenishment">ورود کالای جدید با فاکتور یا مدرک</option>
              </select>
            </label>
            {sourceKind === 'transfer' ? <>
              <SupplierResourceState loading={sourceWarehouses.loading} rows={1} error={sourceWarehouses.error} retry={sourceWarehouses.reload} />
              <label className="supply-field">انبار مبدأ
                <select aria-label="انبار مبدأ" value={sourceId} disabled={!!sourceReasonText} title={sourceReasonText}
                  onChange={event => setSourceSelection(event.target.value)}>
                  <option value="">انتخاب انبار مبدأ</option>
                  {activeSources.map(warehouse => <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.name}{warehouse.isDefault ? ' · پیش‌فرض' : ''}
                  </option>)}
                </select>
              </label>
              {sourceUnavailable && <SupplierEmptyState title="انبار مبدأ فعال ندارید." description="برای انتقال موجودی، یک انبار فعال ثبت کنید."
                action={onOpenWarehouses ? <PanelAction onClick={onOpenWarehouses}>رفتن به انبارهای من</PanelAction>
                  : <PanelAction secondary onClick={sourceWarehouses.reload}>بررسی دوبارهٔ مبدأ</PanelAction>} />}
            </> : (
              <div className="supply-pair">
                <label className="supply-field">شماره فاکتور یا مدرک ورود
                  <input aria-describedby="carton-document-help" value={externalReference} onChange={event => setExternalReference(inputDigits(event.target.value))} />
                  <span id="carton-document-help" className="merchant-meta">هر شماره برای یک محموله است.</span>
                </label>
                <label className="supply-field">دلیل ورود کالا
                  <input placeholder="مثلاً خرید از تولیدکننده برای شارژ موجودی" value={sourceReason} onChange={event => setSourceReason(event.target.value)} />
                </label>
              </div>
            )}
            <SupplierResourceState loading={warehouses.loading} rows={1} error={warehouses.error} retry={warehouses.reload} />
            <label className="supply-field">انبار مرکزی مقصد
              <select aria-label="انبار مرکزی مقصد" value={destinationId} onChange={event => setWarehouseId(event.target.value)}>
                <option value="">انبار مقصد را انتخاب کنید</option>
                {destinations.map(warehouse => <option key={warehouse.id} value={warehouse.id} disabled={warehouse.isReceivingOpen === false}>
                  {warehouse.name}{warehouse.isReceivingOpen === false ? ' · پذیرش بسته' : ''}
                </option>)}
              </select>
            </label>
            {!warehouses.loading && !warehouses.error && !hasOpenDestination && <SupplierEmptyState title="پذیرش انبار مرکزی بسته است."
              description="برای ارسال محموله، باز شدن پذیرش را بررسی کنید."
              action={<PanelAction secondary onClick={warehouses.reload}>بررسی پذیرش</PanelAction>} />}
          </fieldset>
          {units > 0 && <strong>تعداد کل در کارتن · {fa(units)} عدد</strong>}
          {submitError && <p role="alert">{submitError}</p>}
          <PanelAction type="submit" pending={submitting} secondary={sourceKind === 'transfer' && sourceUnavailable}
            reason={destinationReason || (sourceKind === 'transfer' ? sourceReasonText : undefined)}>
            ثبت محموله و گرفتن کد کارتن
          </PanelAction>
        </form>
        <div className="supplier-card merchant-stack">
          <h3>مراحل ارسال به انبار</h3>
          <SupplierSteps labels={['انتخاب کالا و تعداد', 'انتخاب مبدأ و مقصد', 'ثبت محموله و بسته‌بندی', 'دریافت برچسب کارتن', 'ثبت ارسال و پیگیری']} current={preparation} />
          <p className="supplier-notice">بعد از ثبت، کد کارتن را روی بسته بنویسید یا برچسب آن را چاپ کنید.</p>
        </div>
        </div>
      </section>
      <section hidden={stage === 'prepare'}>
        <div className="supply-between">
          <div className="merchant-line">
            <h3 ref={trackingHeading} tabIndex={-1}>محموله‌ها و برچسب‌ها</h3>
            <HelpExplainer title="راهنمای کد و برچسب"
              text="برچسب کارتن را روی بسته بچسبانید. هنگام تحویل بار، «ثبت ارسال» را بزنید. SPNC کد مشترک یک مدل و SPNCX کد یکتای هر واحد است. برچسب‌های واحد را از «محتویات و رسید» چاپ کنید." />
          </div>
          <PanelAction secondary onClick={shipments.reload} pending={shipments.loading}
            disabled={pendingShipmentId !== null} title={dispatchReason}>
            <RefreshCw aria-hidden size={16} />به‌روزرسانی محموله‌ها
          </PanelAction>
        </div>
        {created && createdStatus === 'draft' && (
          <div className="supply-between supply-rule">
            <p role="status">محمولهٔ <bdi dir="ltr">{created.shipment_code}</bdi> ثبت شد. کد را روی کارتن بنویسید یا برچسبش را بچسبانید.</p>
            <div className="merchant-line">
              {!createdInList && <PanelAction secondary onClick={() => void printLabel(created)} pending={printing === created.id}>چاپ برچسب کارتن</PanelAction>}
              <button type="button" className="supply-dismiss" onClick={() => setCreated(null)} aria-label="بستن پیام ثبت محموله"><X aria-hidden size={20} /></button>
            </div>
          </div>
        )}
        {actionError && <p role="alert">{actionError}</p>}
        <SupplierResourceState loading={shipments.loading} error={shipments.error} retry={shipments.reload} />
        {shipments.data && (shipments.data.length > 0 || hasFilters) && (
          <div className="supply-pair">
            <label className="supply-field">کد محموله
              <input type="search" dir="auto" aria-label="جستجوی کد محموله" value={shipmentQuery}
                onChange={event => setShipmentQuery(inputDigits(event.target.value))} placeholder="جستجوی کد" />
            </label>
            <label className="supply-field">وضعیت محموله
              <select value={shipmentStatus} onChange={event => setShipmentStatus(event.target.value)}>
                <option value="">{openOnly ? 'محموله‌های باز' : 'همهٔ وضعیت‌ها'}</option>
                {Object.entries(SHIPMENT_STATUS_LABELS).filter(([key]) => !openOnly || OPEN_SHIPMENT_STATUSES.has(key))
                  .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>
        )}
        {!shipments.loading && !shipments.error && !visibleShipments.length && (
          <SupplierEmptyState title={hasFilters ? 'محموله‌ای با این کد یا وضعیت پیدا نشد.' : openOnly ? 'محمولهٔ بازی وجود ندارد.' : 'هنوز محموله‌ای ثبت نشده است.'}
            description={hasFilters ? 'فیلترها را بردارید تا محموله‌ها را ببینید.' : 'برای ارسال کالا به انبار، یک کارتن آماده کنید.'}
            action={hasFilters ? <PanelAction onClick={() => { setShipmentStatus(''); setShipmentQuery(''); }}>پاک کردن فیلترها</PanelAction>
              : onPrepare ? <PanelAction onClick={onPrepare}>آماده‌سازی محموله</PanelAction> : <PanelAction onClick={shipments.reload}>به‌روزرسانی</PanelAction>} />
        )}
        <div className="supply-rows">
          {visibleShipments.map(shipment => {
            const expanded = detailsId === shipment.id;
            const panelId = `${receiptId}-${shipment.id}`;
            const pending = pendingShipmentId === shipment.id;
            return <article key={shipment.id} className="supply-form">
              <div className="supply-between">
                <div>
                  <h4>کارتن <bdi dir="ltr">{shipment.shipment_code}</bdi></h4>
                  <p className="merchant-meta">{shipment.item_count != null && `${fa(shipment.item_count)} تنوع`}
                    {shipment.created_at && ` · ${new Date(shipment.created_at).toLocaleDateString('fa-IR')}`}</p>
                </div>
                <span className="supply-tag">{SHIPMENT_STATUS_LABELS[shipment.status] || shipment.status}</span>
              </div>
              <div className="merchant-line">
                {shipment.status === 'draft' && <PanelAction secondary={!!detailsId || nextShipment?.id !== shipment.id} pending={pending}
                  disabled={!!dispatchReason} title={dispatchReason} onClick={() => void changeDispatch(shipment.id, 'dispatch')}>ثبت ارسال</PanelAction>}
                <PanelAction secondary aria-expanded={expanded} aria-controls={panelId}
                  onClick={() => setDetailsId(current => current === shipment.id ? '' : shipment.id)}>
                  {expanded ? 'بستن جزئیات' : 'محتویات و رسید'}
                </PanelAction>
                {shipment.status !== 'cancelled' && <PanelAction secondary onClick={() => void printLabel(shipment)}
                  pending={printing === shipment.id}><Printer aria-hidden size={16} />چاپ برچسب کارتن</PanelAction>}
              </div>
              <details className="supply-detail">
                <summary>گزینه‌های بیشتر</summary>
                <div className="merchant-line">
                  <ContextSupportButton role="supplier" kind="shipment" referenceType="carton" referenceId={shipment.id} />
                  {shipment.status === 'draft' && <button type="button" disabled={!!dispatchReason}
                    title={dispatchReason} onClick={() => setCancelTarget(shipment)}>لغو محموله</button>}
                </div>
              </details>
              <div id={panelId} hidden={!expanded}>
                {expanded && active && stage !== 'prepare' && <SupplierCartonDetails shipmentId={shipment.id} />}
              </div>
            </article>;
          })}
        </div>
        {cancelTarget && active && stage !== 'prepare' && <SupplierDialog titleId="supplier-cancel-heading" descriptionId="supplier-cancel-message" onDismiss={() => setCancelTarget(null)}>
          <div className="supply-form">
            <h3 id="supplier-cancel-heading">محموله لغو شود؟</h3>
            <p id="supplier-cancel-message">محمولهٔ <bdi dir="ltr">{cancelTarget.shipment_code}</bdi> لغو می‌شود. در صورت رزرو موجودی، رزرو آزاد می‌شود.</p>
            <div className="merchant-line">
              <PanelAction secondary onClick={() => setCancelTarget(null)}>بازگشت</PanelAction>
              <PanelAction onClick={() => { setCancelTarget(null); void changeDispatch(cancelTarget.id, 'cancel'); }}>تأیید لغو محموله</PanelAction>
            </div>
          </div>
        </SupplierDialog>}
      </section>
    </div>
  );
};
