import { SupplierBrandPage } from './SupplierBrandPage';
import { ProductSection, QuickStock, SupplierRevisionFields } from './SupplierRevisionFields';
import { loadPublishedProduct, priceStockDraft, priceStockIssue, revisionLines, singleSKU, usesModelPrices, type EditTarget, type PublishedProduct } from './supplierRevision';
import { ProductEditorWorkspace } from './ProductEditorWorkspace';
import { ProposalSelect } from './ProposalSelect';
import { isUploadPath } from '../../services/contentPolicy';
import { DRAFT_VERSION, proposeDraftKey } from './supplierProposalDraft';
import React, { useState, useEffect, useId, useRef, useCallback } from 'react';
import { editReceiptMessage, supplierApi, type SupplierDetails } from '../../services/supplierApi';
import { catalogApi, CategoryDto, NicheDto } from '../../services/catalogApi';
import { suggestCategories, decideAutoApply } from '../../services/categorySuggest';
import type { SuggestedCategory, SuggestResult } from '../../services/categorySuggest';
import { ApiError } from '../../services/apiClient';
import { useToast } from '../../context/ToastContext';
import { MerchantImage, fa, faText, inputAmount, inputDigits, PanelAction, PanelIssue, PanelLoading } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { SupplierCategoryPicker, CategorySelection } from './SupplierCategoryPicker';
import { SupplierProductDefinitionEditor } from './SupplierProductDefinitionEditor';
import { SupplierDialog } from './SupplierDialog';
import { SupplierResourceState, SupplyDialogTitle } from './SupplierPanel';
import { useSupplierResource } from './useSupplierResource';
import type { ProductSchema } from '../../types/productSchema';
import { buildProductMatrix, serializeProductDraft, DraftProductSKU, selectionKey, ensureCanonicalUuid } from '../../services/productModel';
import { SupplierProposalPreview } from './SupplierProposalPreview';
import { Check, ClipboardCheck, CheckCheck, ExternalLink, ImagePlus, Package, Plus, ShieldCheck, SlidersHorizontal, Truck } from 'lucide-react';

// Live propose form (Jl form block): supplier's new-product proposal.
// Field order, labels, hints, validations and payload mirror live's Jl.
const formatSep = (raw: string): string => {
  const digits = inputDigits(raw).replace(/[^0-9]/g, '');
  return digits ? faText(digits.replace(/\B(?=(\d{3})+(?!\d))/g, '٬')) : '';
};

const toLatinDigits = inputDigits;

const hasInvalidNumericChars = (raw: string): boolean =>
  !/^[\d\s,٬]*$/u.test(toLatinDigits(raw.trim()).replace(/\p{L}+$/u, ''));

const parseSep = (raw: string): string =>
  hasInvalidNumericChars(raw) ? '' : toLatinDigits(raw).replace(/[^0-9]/g, '');

const formatPositiveIntegerInput = (raw: string): string =>
  hasInvalidNumericChars(raw) ? raw : formatSep(parseSep(raw));

export const parsePosInt = (raw: string): number | undefined => {
  const n = Number(parseSep(raw));
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
};

export function categoryTopics(category: CategorySelection | null, niches: NicheDto[]) {
  if (!category) return [];
  for (const node of [...category.path].reverse()) {
    const matches = niches.filter(n => n.topicRootCategoryIds?.includes(node.id));
    if (matches.length) return matches;
  }
  return niches.filter(n => !n.topicRootCategoryIds?.length && n.categorySlug === category.slug);
}

// ---- Wizard: draft autosave + per-step validation (SPEC launch-readiness/ux-wizard) ----


type WizardStep = 1 | 2 | 3 | 4;
const STEP_LABELS = ['کالا و دسته', 'مشخصات کالا', 'ارسال و بسته‌بندی', 'بازبینی و ثبت'];
const STEP_NAMES = ['اطلاعات پایه', 'مشخصات', 'ارسال', 'بازبینی'];
const STEP_ICONS = [Package, SlidersHorizontal, Truck, ClipboardCheck];

export interface ProposeStepError {
  field: string;
  message: string;
}

interface ProposeDraftV1 {
  version: number;
  savedAt: string;
  step: number;
  title: string;
  brand: string;
  noBrand: boolean;
  warranty?: string;
  requestedWarranty?: string;
  cost: string;
  category: CategorySelection | null;
  selectedNicheIds: string[];
  description: string;
  stock: string;
  prepDays: string;
  fulfillment: string;
  warehouseId: string;
  typeChosen?: boolean;
  productType: 'simple' | 'variable';
  productSchema: ProductSchema;
  variants: DraftProductSKU[];
  weightGrams: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  packLengthCm: string;
  packWidthCm: string;
  packHeightCm: string;
  isOriginal: boolean;
  images: string[];
}

const normalizeDraftRow = (v: Partial<DraftProductSKU>): DraftProductSKU => ({
  selection: {},
  name: '',
  cost: '',
  stock: '',
  active: true,
  imageUrl: '',
  weightGrams: '',
  lengthCm: '',
  widthCm: '',
  heightCm: '',
  salePrice: '',
  saleFrom: '',
  saleTo: '',
  shippingClass: '',
  taxClass: '',
  ...v,
  // Drafts saved while the fallback produced 'id-…' ids would be rejected
  // by the backend ("SKU requires a unique canonical UUID") — regenerate
  // any non-canonical id on restore, so an old poisoned draft submits.
  id: ensureCanonicalUuid(v.id ?? ''),
  selected: v.selected ?? true,
  isDefault: v.isDefault ?? false,
  images: v.images ?? [],
});

// G5 half B: the numeric draft fields that share the formatSep display
// pattern. A value that strips to empty falls back to '' (the existing
// empty state), never to 0 — genuinely non-numeric legacy values are not
// mangled into a number.
const DRAFT_NUMERIC_FIELDS = ['cost', 'stock', 'prepDays', 'weightGrams', 'lengthCm', 'widthCm', 'heightCm', 'packLengthCm', 'packWidthCm', 'packHeightCm'] as const;

export function normalizeRestoredDraftNumerics(draft: ProposeDraftV1): ProposeDraftV1 {
  const next = { ...draft };
  const source = draft as unknown as Record<string, unknown>;
  const target = next as unknown as Record<string, unknown>;
  for (const field of DRAFT_NUMERIC_FIELDS) {
    const value = source[field];
    if (typeof value === 'string' || typeof value === 'number') {
      target[field] = parseSep(String(value));
    }
  }
  return next;
}

function readDraftFromStorage(key?: string): ProposeDraftV1 | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== DRAFT_VERSION) return null;
    // G5 half B: a draft saved by pre-parseSep code restores formatted
    // strings — normalise them here so they can never re-enter the form.
    return normalizeRestoredDraftNumerics(parsed as ProposeDraftV1);
  } catch {
    return null;
  }
}

// Go validates the byte length of the trimmed title, not JS string length.
function titleError(title: string) {
  if (!title.trim()) return 'لطفاً نام کالا را وارد کنید.';
  if (new TextEncoder().encode(title.trim()).length > 500) return 'نام کالا بیش از حد طولانی است. آن را کوتاه‌تر کنید.';
}

// Step 1 gate — a re-partition of submit()'s checks, in the same order.
// Pure function (exported for tests); the component only renders its errors.
export function validateProposeStep1(input: {
  title: string;
  brand: string;
  noBrand: boolean;
  category: CategorySelection | null;
  description: string;
  selectedNicheIds: string[];
  nichesReady: boolean;
}): ProposeStepError[] {
  const errors: ProposeStepError[] = [];
  const issue = titleError(input.title);
  if (issue) errors.push({ field: 'title', message: issue });
  if (input.brand.trim().length > 100) errors.push({ field: 'brand', message: 'نام برند نمی‌تواند بیشتر از ۱۰۰ نویسه باشد.' });
  if (!input.category || input.category.isLeaf === false) errors.push({ field: 'category', message: 'دسته‌بندی کالا را انتخاب کنید.' });
  if (!input.noBrand && !input.brand.trim()) errors.push({ field: 'brand', message: 'برند کالا را وارد کنید یا گزینه «بدون برند» را انتخاب کنید.' });
  if (Array.from(input.description.trim()).length < 30) errors.push({ field: 'description', message: 'توضیحات محصول باید حداقل ۳۰ نویسه باشد.' });
  if (input.nichesReady && input.selectedNicheIds.length !== 1) errors.push({ field: 'niche', message: 'حداقل یک موضوع (نیچ) برای این کالا انتخاب کن.' });
  return errors;
}

export function dimensionInMm(raw: string) {
  const value = inputAmount(raw).trim();
  if (!value.includes('.')) {
    const cm = parsePosInt(value);
    return cm !== undefined && cm <= 214748364 ? cm * 10 : undefined;
  }
  if (!/^\d+\.\d$/.test(value)) return undefined;
  const mm = Number(value.replace('.', ''));
  return mm > 0 && mm <= 2147483647 ? mm : undefined;
}

// Step 3 gate — weight/dims + packaging, same messages as submit().
export function validateProposeStep3(input: {
  weightGrams: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  packLengthCm: string;
  packWidthCm: string;
  packHeightCm: string;
  editing?: boolean;
}): ProposeStepError[] {
  const errors: ProposeStepError[] = [];
  // G5 half B: shared parsePosInt — the local bare-Number copy used to
  // reject exactly what the inputs display (Persian digits, separators,
  // unit suffixes).
  const posInt = input.editing ? dimensionInMm : parsePosInt;
  if (parsePosInt(input.weightGrams) === undefined || posInt(input.lengthCm) === undefined || posInt(input.widthCm) === undefined || posInt(input.heightCm) === undefined) {
    errors.push({ field: 'weightDims', message: 'وزن (گرم) و هر سه بُعد کالا (سانتی‌متر) الزامی است؛ بدون آن‌ها پیشنهاد تأیید نمی‌شود.' });
  }
  const packParts = [input.packLengthCm, input.packWidthCm, input.packHeightCm];
  const packFilled = packParts.filter((p) => p.trim() !== '').length;
  if (packFilled > 0 && packFilled < 3) {
    errors.push({ field: 'packaging', message: 'ابعاد بسته‌بندی را کامل وارد کنید: طول، عرض و ارتفاع (سانتی‌متر).' });
  } else if (packFilled === 3 && (posInt(input.packLengthCm) === undefined || posInt(input.packWidthCm) === undefined || posInt(input.packHeightCm) === undefined)) {
    errors.push({ field: 'packaging', message: input.editing ? 'ابعاد بسته‌بندی را به سانتی‌متر با حداکثر یک رقم اعشار وارد کنید.' : 'ابعاد بسته‌بندی باید عددهای صحیح مثبت باشند (سانتی‌متر).' });
  }
  return errors;
}

// Step 2 staleness — mirrors the editor's own «ویژگی‌ها تغییر کرده‌اند»
// warning: the saved rows no longer match what the schema would build.
// serializeProductDraft throws the same message for selected rows, but a
// stale matrix can still serialise when the saved rows are a subset, so
// this is checked separately after serialize passes.
export function isProposeMatrixStale(schema: ProductSchema, rows: DraftProductSKU[]): boolean {
  try {
    const generated = buildProductMatrix({ ...schema, type: schema.type }, rows);
    return generated.length !== rows.length || !generated.every((g) => rows.some((v) => selectionKey(v.selection) === selectionKey(g.selection)));
  } catch {
    return false;
  }
}

export interface ProposeFormProps {
  warranties: { id: string; name: string }[];
  returnAction?: React.ReactNode;
  edit?: EditTarget;
  onQueued?: (message: string) => void;
  supplierId?: string;
  sessionToken?: string;
  onOpenWarehouses?: () => void;
  onSubmitted: () => void;
  onChallengeSubmitted: () => void;
}

export const SupplierProposeForm: React.FC<ProposeFormProps> = props => {
  if (props.edit) return <LoadEdit key={[props.supplierId, props.edit.product.id, props.edit.correction?.id].join(':')} {...props} edit={props.edit} />;
  const draftKey = proposeDraftKey(props.supplierId, props.sessionToken);
  return <ProposalWizard key={draftKey} {...props} draftKey={draftKey} />;
};

function LoadEdit(props: ProposeFormProps & { edit: EditTarget }) {
  const [target] = useState(props.edit);
  const read = useCallback(() => loadPublishedProduct(target), [target]);
  const resource = useSupplierResource(read);
  if (!resource.data || resource.error) return <div className="supply-form">
    {props.returnAction}
    <SupplierResourceState loading={resource.loading} error={resource.error} retry={resource.reload} label="دریافت اطلاعات کالا و مدل‌ها" />
  </div>;
  return <ProposalWizard {...props} published={resource.data} />;
}

const defaultWarranty = '۱۸ ماه گارانتی شرکتی';

// The server enriches SKU rows (e.g. combination keys). Verify every submitted
// field, including stable SKU identities, without requiring identical key order.
function matchesSubmission(expected: unknown, saved: unknown): boolean {
  if (Array.isArray(expected)) return Array.isArray(saved) && expected.length === saved.length &&
    expected.every((value, i) => matchesSubmission(value, saved[i]));
  if (expected && typeof expected === 'object') return !!saved && typeof saved === 'object' &&
    Object.entries(expected).every(([key, value]) => value === undefined ||
      matchesSubmission(value, (saved as Record<string, unknown>)[key]));
  return expected === saved;
}

async function sendForReview(payload: Record<string, unknown>) {
  let reserved = false;
  try {
    const receipt = await supplierApi.proposeProduct(payload);
    const id = receipt?.id || (receipt as { proposal_id?: string } | null)?.proposal_id;
    if (typeof id === 'string' && id.trim() && receipt?.status === 'pending') return id;
  } catch (cause) {
    if (!(cause instanceof ApiError)) throw cause;
    reserved = cause.status === 400 && (cause.body as { error?: string } | null)?.error ===
      'SKU UUID is already used by another product or proposal';
    if (!reserved && cause.status > 0 && cause.status < 500 && cause.status !== 408) throw cause;
  }
  // A dropped response can follow a committed transaction. Never replay a POST automatically.
  const proposals = await supplierApi.getProposals().catch(() => null);
  // The repository assigns this label to the only SKU of a simple product.
  const expected = payload.productType === 'simple' && Array.isArray(payload.variants) && payload.variants.length === 1
    ? { ...payload, variants: [{ ...payload.variants[0], variant_name: 'پیش‌فرض' }] }
    : payload;
  const match = Array.isArray(proposals) && proposals.find(row => row.id?.trim() && row.entity_type === 'proposed_product' &&
    row.status === 'pending' && (matchesSubmission(payload, row) || (expected !== payload && matchesSubmission(expected, row))));
  if (match) return match.id;
  if (reserved) throw new Error('این مدل قبلاً ثبت شده است. درخواست قبلی را در بخش «در انتظار بررسی» بررسی کنید.');
  throw new Error('ثبت درخواست تأیید نشد. پیش از ارسال دوباره، بخش «در انتظار بررسی» را بررسی کنید.');
}

function ProposalWizard({ returnAction, warranties, sessionToken, onOpenWarehouses, onSubmitted, onChallengeSubmitted, draftKey, published, onQueued }: ProposeFormProps & { draftKey?: string; published?: PublishedProduct }) {
  const warrantyPicker = useRef<HTMLInputElement>(null);
  const photoPicker = useRef<HTMLInputElement>(null);
  const [requestPending, setRequestPending] = useState(false);
  const { success, error } = useToast();

  const [restoredDraft] = useState<Partial<ProposeDraftV1> | null>(() => published?.draft ?? readDraftFromStorage(draftKey));
  const admin = published?.target.admin;
  const central = !!admin && !published?.target.product.supplierId;
  const [active, setActive] = useState(published?.proposed.isActive !== false);
  const compactEdit = !!published && !admin;
  const activeChanged = !!published && !central && active !== (published?.target.product.isActive !== false);
  const [prices, setPrices] = useState(() => published && priceStockDraft(published));
  const [specs, setSpecs] = useState<string[][]>(() => Object.entries(published?.details.specs ?? {}));
  const [supplyOption, setSupplyOption] = useState<string>(published?.proposed.supplyOption ?? '');
  const dimensionValue = (raw: string) => published && /[.٫]/.test(raw)
    ? faText(inputDigits(raw).replace('.', '٫')) : formatPositiveIntegerInput(raw);
  const dimensionInput = published ? 'decimal' : 'numeric';
  const [step, setStep] = useState<WizardStep>(() => {
    if (published?.target.startAtStock && published.draft.images.length) return 2;
    const s = restoredDraft?.step;
    return s === 1 || s === 2 || s === 3 || s === 4 ? s : 1;
  });
  const [stockOnly, setStockOnly] = useState(!!published?.target.startAtStock && published.target.canManageStock && !admin);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const quickStock = stockOnly && step === 2 && !step2Error && !fieldErrors.weightDims && !!published?.draft.images.length;
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const step2AlertRef = useRef<HTMLParagraphElement | null>(null);
  const [draftStatus, setDraftStatus] = useState<'empty' | 'saving' | 'saved' | 'error'>('empty');
  const pendingDraft = useRef<ProposeDraftV1 | null>(null);

  const [title, setTitle] = useState(restoredDraft?.title ?? '');
  const [brand, setBrand] = useState(restoredDraft?.brand ?? '');
  const [noBrand, setNoBrand] = useState(restoredDraft?.noBrand ?? false);
  const [cost, setCost] = useState(restoredDraft?.cost ?? '');
  const [warranty, setWarranty] = useState(restoredDraft?.warranty ?? defaultWarranty);
  const [requestedWarranty, setRequestedWarranty] = useState(typeof restoredDraft?.requestedWarranty === 'string' ? restoredDraft.requestedWarranty : '');
  const [requestingWarranty, setRequestingWarranty] = useState(false);
  const [warrantyRequestName, setWarrantyRequestName] = useState('');
  const [category, setCategory] = useState<CategorySelection | null>(() => {
    const c = restoredDraft?.category;
    return c && typeof c.slug === 'string' && Array.isArray(c.path) ? c : null;
  });
  // Category suggestion (launch-readiness/category-suggest): the picker
  // shares the tree it already loaded via onCategoriesLoaded, so the form
  // never fetches categories a second time. A restored draft category
  // counts as a manual pick (autoAppliedSlug starts null), so it is never
  // auto-overridden.
  const [pickerCategories, setPickerCategories] = useState<CategoryDto[]>([]);
  // G5 half A: re-attempt signal for the picker, bumped once per
  // empty-tree episode by the suggestion effect below — never per keystroke.
  const [categoryReloadSignal, setCategoryReloadSignal] = useState(0);
  const categoriesReattemptedRef = useRef(false);
  const [suggestions, setSuggestions] = useState<SuggestResult | null>(null);
  const [autoAppliedSlug, setAutoAppliedSlug] = useState<string | null>(null);
  // Refs mirror the state above so the debounced suggestion effect (which
  // only depends on [title, pickerCategories]) always decides on the
  // latest values, updated synchronously in the handlers below.
  const categoryRef = useRef<CategorySelection | null>(category);
  const autoSlugRef = useRef<string | null>(null);
  const dismissedAutoRef = useRef<{ title: string; slug: string } | null>(null);
  const nichesResource = useSupplierResource(catalogApi.getNiches);
  const allNiches = nichesResource.error ? [] : nichesResource.data ?? [];
  const [selectedNicheIds, setSelectedNicheIds] = useState<string[]>(() => {
    if (published) return published.details.nicheIds ?? [];
    const ids = restoredDraft?.selectedNicheIds;
    return Array.isArray(ids) && ids.length === 1 && typeof ids[0] === 'string' ? ids : [];
  });
  const [description, setDescription] = useState(restoredDraft?.description ?? '');
  const [stock, setStock] = useState(restoredDraft?.stock ?? '100');
  const [prepDays, setPrepDays] = useState(restoredDraft?.prepDays ?? '1');
  const [fulfillment, setFulfillment] = useState(restoredDraft?.fulfillment ?? 'warehouse');
  const [warehouseId, setWarehouseId] = useState(restoredDraft?.warehouseId ?? '');
  const warehousesResource = useSupplierResource(admin?.warehouses ?? supplierApi.getOriginWarehouseOptions);
  const [typeChosen, setTypeChosen] = useState(() => !!published || (restoredDraft?.typeChosen ?? !!restoredDraft?.productType));
  const [productType, setProductType] = useState<'simple' | 'variable'>(restoredDraft?.productType === 'variable' ? 'variable' : 'simple');
  const [productSchema,setProductSchema]=useState<ProductSchema>(() => {
    const s = restoredDraft?.productSchema;
    return s && Array.isArray(s.attributes) ? s : {version:2,type:'simple',attributes:[]};
  });
  const [variants,setVariants]=useState<DraftProductSKU[]>(() => {
    const rows = restoredDraft?.variants;
    return Array.isArray(rows) && rows.length > 0 ? rows.map(row => normalizeDraftRow(productType === 'simple'
      ? { ...row, active: true, selected: true } : row)) : buildProductMatrix({version:2,type:'simple',attributes:[]},[]);
  });
  const initialStock = published && prices ? (published.target.product.schemaVersion === 2
    ? prices.models.reduce((sum, row) => sum + (row.active && !row.removed ? Number(row.stock || 0) : 0), 0)
    : Number(prices.stock)) : variants.reduce((total, row) => row.active && row.selected !== false ? total + (Number(row.stock) || 0) : total, 0);
  const warehouses = warehousesResource.error ? [] : warehousesResource.data ?? [];
  const defaultWarehouse = warehouses.find(warehouse => warehouse.isDefault) ?? (warehouses.length === 1 ? warehouses[0] : undefined);
  const selectedWarehouse = warehouseId ? warehouses.find(warehouse => warehouse.id === warehouseId) : !published && initialStock > 0 ? defaultWarehouse : undefined;
  let warehouseIssue = '';
  if (initialStock > 0 || warehouseId) {
    if (warehousesResource.loading) warehouseIssue = 'صبر کن تا انبارهای مبدأ بارگذاری شوند.';
    else if (warehousesResource.error) warehouseIssue = 'دریافت انبارهای مبدأ انجام نشد.';
    else if (initialStock > 0 && warehouses.length === 0) warehouseIssue = 'برای ثبت موجودی اولیه، یک انبار مبدأ فعال لازم است.';
    else if (warehouseId && !selectedWarehouse) warehouseIssue = 'انبار انتخاب‌شده دیگر فعال نیست. مبدأ را دوباره انتخاب کن.';
  }
  // Restored schema/variants must survive the mount run of the reset
  // effect below (it would otherwise rebuild an empty matrix). Skip the
  // reset only while category+type still match the restored draft; any
  // later change resets exactly as before. Idempotent, so StrictMode's
  // double effect invocation on mount cannot wipe the draft either.
  const restoredSchemaKeyRef = useRef(restoredDraft ? `${restoredDraft.category?.slug ?? ''}|${restoredDraft.productType ?? 'simple'}` : null);
  useEffect(()=>{const key=`${category?.slug ?? ''}|${productType}`;if(restoredSchemaKeyRef.current!==null&&restoredSchemaKeyRef.current===key)return;const schema:ProductSchema={version:2,type:productType,attributes:[]};setProductSchema(schema);setVariants(productType==='simple'?buildProductMatrix(schema,[]):[]);},[category?.slug,productType]);
  const [weightGrams, setWeightGrams] = useState(restoredDraft?.weightGrams ?? '');
  const [lengthCm, setLengthCm] = useState(restoredDraft?.lengthCm ?? '');
  const [widthCm, setWidthCm] = useState(restoredDraft?.widthCm ?? '');
  const [heightCm, setHeightCm] = useState(restoredDraft?.heightCm ?? '');
  const [packLengthCm, setPackLengthCm] = useState(restoredDraft?.packLengthCm ?? '');
  const [packWidthCm, setPackWidthCm] = useState(restoredDraft?.packWidthCm ?? '');
  const [packHeightCm, setPackHeightCm] = useState(restoredDraft?.packHeightCm ?? '');
  const [isOriginal, setIsOriginal] = useState(restoredDraft?.isOriginal ?? true);
  const [images, setImages] = useState<string[]>(() => {
    const list = restoredDraft?.images;
    if (published) return published.draft.images;
    return Array.isArray(list) ? list.filter((u) => isUploadPath(u, 'products')) : [];
  });
  const firstImage = images[0];
  const imageUploadGeneration = useRef(0);
  const [uploading, setUploading] = useState(false);
  const imageReason = uploading ? 'در حال بارگذاری تصویر…' :
    !firstImage ? 'برای ادامه، حداقل یک تصویر از کالا اضافه کنید.' : undefined;
  const [photoError, setPhotoError] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [challenge, setChallenge] = useState<{ publicProductId: string; message: string } | null>(null);
  const [challengeProposal, setChallengeProposal] = useState<Record<string, unknown> | null>(null);
  const [challengeBranch, setChallengeBranch] = useState<'same_variant' | 'new_variants'>('same_variant');
  const [challengeVariantName, setChallengeVariantName] = useState('');
  const [challengeVariantColor, setChallengeVariantColor] = useState('');
  const [challengeNewNames, setChallengeNewNames] = useState('');
  const [challengePrice, setChallengePrice] = useState('');
  const [challengeSaving, setChallengeSaving] = useState(false);
  // Step-1 brand options: same endpoint the editor uses for its brand list.
  const [step1Brands, setStep1Brands] = useState<{ id: number; titleFa: string; titleEn: string }[]>([]);
  const [brandsLoading, setBrandsLoading] = useState(false);
  const [brandsError, setBrandsError] = useState(false);
  const [brandRetry, setBrandRetry] = useState(0);
  const [optionsRevision, refreshOptions] = useState(0);
  const [approvedBrands, setApprovedBrands] = useState<typeof step1Brands>([]);
  const [optionsError, setOptionsError] = useState(false);

  // The request may be approved while the supplier is still editing this draft.
  // Refresh only supplier options, leaving the open picker and its search intact.
  useEffect(() => {
    if (admin || !category?.isLeaf || !category.slug) return;
    let active = true;
    supplierApi.brandOptions().then(rows => {
      if (!active) return;
      if (!Array.isArray(rows)) throw new Error('فهرست برندها دریافت نشد.');
      setApprovedBrands(rows);
      setOptionsError(false);
    }).catch(() => { if (active) setOptionsError(true); });
    return () => { active = false; };
  }, [admin, category?.slug, category?.isLeaf, brandRetry, optionsRevision]);
  const brands = [...step1Brands, ...approvedBrands];

  useEffect(() => {
    setBrandsError(false);
    if (!category?.isLeaf || !category.slug) { setStep1Brands([]); setBrandsLoading(false); return; }
    let active = true;
    setBrandsLoading(true);
    catalogApi.getProductAttributes(category.slug).then(data => {
      if (!Array.isArray(data.brands)) throw new Error('فهرست برندها دریافت نشد.');
      if (active) setStep1Brands(data.brands);
    }).catch(() => {
      if (active) { setBrandsError(true); setStep1Brands([]); }
    }).finally(() => { if (active) setBrandsLoading(false); });
    return () => { active = false; };
  }, [category?.slug, category?.isLeaf, brandRetry]);

  const discardStoredDraft = useCallback(() => {
    pendingDraft.current = null;
    setDraftStatus('empty');
    if (!draftKey) return;
    try { localStorage.removeItem(draftKey); } catch { /* storage unavailable */ }
  }, [draftKey]);
  const savePendingDraft = useCallback(() => {
    if (!draftKey || !pendingDraft.current) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify(pendingDraft.current));
      setDraftStatus('saved');
    } catch {
      setDraftStatus('error');
    }
  }, [draftKey]);

  // Flush the latest change on navigation as well as during editing.
  useEffect(() => {
    if (published) return;
    const pristine = step === 1 && title === '' && brand === '' && !noBrand && category === null && description === '' && cost === '' && warranty === defaultWarranty && stock === '100' && prepDays === '1' && fulfillment === 'warehouse' && warehouseId === '' && productType === 'simple' && productSchema.attributes.length === 0 && variants.length === 1 && variants[0]?.cost === '' && variants[0]?.stock === '' && weightGrams === '' && lengthCm === '' && widthCm === '' && heightCm === '' && packLengthCm === '' && packWidthCm === '' && packHeightCm === '' && isOriginal && images.length === 0;
    if (pristine) {
      discardStoredDraft();
      return;
    }
    setDraftStatus('saving');
    pendingDraft.current = { version: DRAFT_VERSION, savedAt: new Date().toISOString(), step, title, brand, noBrand, warranty, requestedWarranty, cost, category, selectedNicheIds, description, stock, prepDays, fulfillment, warehouseId, typeChosen, productType, productSchema, variants, weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm, isOriginal, images };
    const timer = window.setTimeout(savePendingDraft, 500);
    return () => clearTimeout(timer);
  }, [step, title, brand, noBrand, warranty, requestedWarranty, cost, category, selectedNicheIds, description, stock, prepDays, fulfillment, warehouseId, typeChosen, productType, productSchema, variants, weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm, isOriginal, images, discardStoredDraft, savePendingDraft]);

  useEffect(() => {
    window.addEventListener('pagehide', savePendingDraft);
    return () => {
      window.removeEventListener('pagehide', savePendingDraft);
      savePendingDraft();
    };
  }, [savePendingDraft]);

  const visibleNiches = categoryTopics(category, allNiches);
  const hasValidNiche = !nichesResource.loading && selectedNicheIds.length > 0 &&
    selectedNicheIds.every(id => visibleNiches.some(n => n.id === id));
  const onlyTopic = visibleNiches.length === 1 ? visibleNiches[0].id : '';
  useEffect(() => {
    if (nichesResource.loading || nichesResource.error || hasValidNiche) return;
    if (onlyTopic || selectedNicheIds.length) setSelectedNicheIds(onlyTopic ? [onlyTopic] : []);
  }, [category?.slug, hasValidNiche, onlyTopic, selectedNicheIds.length, nichesResource.loading, nichesResource.error]);

  const [brandPage, setBrandPage] = useState(() => !admin && typeof location !== 'undefined' && location.hash === '#request-brand');
  useEffect(() => {
    const sync = () => {
      setBrandPage(!admin && location.hash === '#request-brand');
      setBrandRetry(n => n + 1);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [admin]);

  const formId = useId();
  const fieldId = (field: string) => `${formId}-${field}`;
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const focusStepHeading = useRef(false);
  useEffect(() => {
    if (!focusStepHeading.current) return;
    focusStepHeading.current = false;
    stepHeading.current?.focus({ preventScroll: true });
    stepHeading.current?.closest('.supply-proposal')?.scrollIntoView({ block: 'start' });
  }, [step]);
  const changeStep = (next: WizardStep) => {
    if (next === step) return;
    setSubmitError('');
    focusStepHeading.current = true;
    setFieldErrors({});
    setStep2Error(null);
    setStep(next);
  };

  // ---- Per-step validation helpers ----
  const refFor = <T extends HTMLElement>(field: string) => (el: T | null) => { fieldRefs.current[field] = el; };
  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };
  const fieldError = (field: string) => fieldErrors[field] ? <p id={fieldId(`error-${field}`)} role="alert" data-prominent={field === Object.keys(fieldErrors)[0] || undefined}>{fieldErrors[field]}</p> : null;
  const invalidProps = (field: string) => fieldErrors[field]
    ? { 'aria-invalid': true as const, 'aria-describedby': fieldId(`error-${field}`) }
    : { 'aria-invalid': false as const };
  const focusField = (field: string) => {
    setTimeout(() => {
      const el = fieldRefs.current[field];
      if (!el) return;
      const disclosure = el.closest('details');
      if (disclosure) disclosure.open = true;
      el.scrollIntoView({ block: 'center' });
      el.focus({ preventScroll: true });
    }, 0);
  };
  const applyFieldErrors = (errs: ProposeStepError[]) => {
    const map: Record<string, string> = {};
    errs.forEach((e) => { map[e.field] = e.message; });
    setFieldErrors(map);
    error(errs[0].message);
    focusField(errs[0].field);
  };
  const blockStep2 = (msg: string) => {
    setStockOnly(false);
    setStep2Error(msg);
    error(msg);
    setTimeout(() => {
      const row = variants.find((v) => msg.includes(`«${v.name}»`));
      const target = row ? document.querySelector(`[data-sku-id="${row.id}"]`) : step2AlertRef.current;
      target?.scrollIntoView({ block: 'center' });
    }, 0);
  };
  // Category suggestion: debounced ~400ms after the title changes, run
  // against the tree the picker already loaded. Auto-select only fires
  // when the field is empty or the current pick was itself auto-applied;
  // a hand pick or a restored draft category is never overridden, and a
  // stale auto-applied pick is dropped when the new title no longer has
  // a clear winner (see decideAutoApply in services/categorySuggest).
  useEffect(() => {
    if (pickerCategories.length === 0) {
      setSuggestions(null);
      // G5 half A: when the form first needs categories (a real title is
      // typed while the tree is still empty), re-attempt the picker fetch —
      // once per empty-tree episode, gated by the ref below, not on every
      // keystroke. The picker's own auto-retries cover the mount failure;
      // this turns the tester's observed sequence (type a name → list
      // appears) into real, coded behaviour.
      if (title.trim() !== '' && !categoriesReattemptedRef.current) {
        categoriesReattemptedRef.current = true;
        setCategoryReloadSignal((n) => n + 1);
      }
      return;
    }
    categoriesReattemptedRef.current = false;
    const timer = setTimeout(() => {
      const result = suggestCategories(title, pickerCategories);
      const decision = decideAutoApply(
        result,
        { slug: categoryRef.current?.slug ?? null, autoApplied: autoSlugRef.current !== null && autoSlugRef.current === categoryRef.current?.slug },
        dismissedAutoRef.current,
        title,
      );
      if (decision.clearStaleAuto) {
        categoryRef.current = null;
        autoSlugRef.current = null;
        setCategory(null);
        setAutoAppliedSlug(null);
        setBrand('');
      }
      if (decision.apply) {
        const top: SuggestedCategory = decision.apply;
        const selection: CategorySelection = { slug: top.slug, title: top.title, path: top.path, pathDisplay: top.pathDisplay, isLeaf: true };
        categoryRef.current = selection;
        autoSlugRef.current = top.slug;
        setCategory(selection);
        setAutoAppliedSlug(top.slug);
        // Same as a hand pick via the picker: the brand list belongs to
        // the new category, so the previous brand is cleared.
        setBrand('');
        clearFieldError('category');
        clearFieldError('brand');
      }
      setSuggestions(result);
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, pickerCategories]);
  const goBack = () => {
    if (step > 1) changeStep((step - 1) as WizardStep);
  };
  const requireNiche = () => {
    if (hasValidNiche) return true;
    changeStep(1);
    applyFieldErrors([{ field: 'niche', message: 'برای ادامه، یک موضوع از فهرست موضوع‌های کالا انتخاب کن.' }]);
    return false;
  };
  const requireWarehouse = () => {
    if (!warehouseIssue) return true;
    changeStep(3);
    applyFieldErrors([{ field: 'origin', message: warehouseIssue }]);
    return false;
  };
  const revised: SupplierDetails | undefined = published && {
    ...published.current, title, description, brand: noBrand ? '' : brand, warranty, isOriginal,
    categorySlug: category?.slug ?? published.current.categorySlug, nicheIds: selectedNicheIds,
    fulfillmentMethod: fulfillment, preparationDays: Number(prepDays),
    specs: Object.fromEntries(specs.map(([k, v]) => [k.trim(), v])),
    weightGrams: parsePosInt(weightGrams) ?? 0,
    lengthMm: dimensionInMm(lengthCm) ?? 0, widthMm: dimensionInMm(widthCm) ?? 0, heightMm: dimensionInMm(heightCm) ?? 0,
    packagingLengthMm: dimensionInMm(packLengthCm) ?? 0, packagingWidthMm: dimensionInMm(packWidthCm) ?? 0, packagingHeightMm: dimensionInMm(packHeightCm) ?? 0,
  };
  const edits = published && prices && revised ? revisionLines(published, revised, prices, warehouseId, supplyOption, images) : [];
  if (!admin && activeChanged) edits.push({ operation: 'availability', changes: { isActive: active } });
  const changedModels = new Set(edits.map(line => line.operation === 'stock'
    ? line.changes.variantId : line.operation.split('/')[1]));
  const detailsChanged = edits.some(line => line.operation === 'details');
  const invalidSpecs = specs.some(([key, value]) => !key.trim() || !String(value).trim()) ||
    new Set(specs.map(([k]) => k.trim())).size !== specs.length;
  const requirePreparation = () => {
    if (central || (parsePosInt(prepDays) ?? 0) >= 1 && Number(prepDays) <= 365) return true;
    changeStep(3);
    applyFieldErrors([{ field: 'preparation', message: 'زمان آماده‌سازی را بین ۱ تا ۳۶۵ روز وارد کنید.' }]);
    return false;
  };
  const editIssue = () => {
    if (!published || !prices) return;
    if (invalidSpecs) {
      return 'نام و مقدار هر ویژگی را کامل کنید. نام‌ها نباید تکراری باشند.';
    }
    return central ? undefined : priceStockIssue(published, prices);
  };
  const goNext = () => {
    if (imageReason) return;
    if (step === 3 && !requirePreparation()) return;
    if (published && !detailsChanged && step !== 2) {
      if (step === 1) changeStep(2);
      if (step === 3) changeStep(4);
      return;
    }
    if (step === 1) {
      const errs = validateProposeStep1({ title, brand, noBrand, category, description, selectedNicheIds, nichesReady: visibleNiches.length > 0 && !published });
      if (errs.length > 0) { applyFieldErrors(errs); return; }
      if (!requireNiche()) return;
      changeStep(2);
      return;
    }
    if (step === 2) {
      if (!typeChosen) { blockStep2('ابتدا نوع کالا را انتخاب کنید.'); return; }
      const measurements = validateProposeStep3({ editing: !!published, weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm }).filter(item => item.field === 'weightDims');
      if (measurements.length && (!published || detailsChanged)) { setStockOnly(false); applyFieldErrors(measurements); return; }
      if (published) {
        const issue = editIssue();
        if (issue) { blockStep2(issue); return; }
        changeStep(3);
        return;
      }
      try {
        serializeProductDraft(productSchema, variants);
      } catch (cause) {
        blockStep2(cause instanceof Error ? cause.message : 'ساختار محصول را کامل کنید.');
        return;
      }
      if (isProposeMatrixStale(productSchema, variants)) {
        blockStep2('پس از تغییر ویژگی‌ها، ترکیب‌ها را به‌روز کنید.');
        return;
      }
      changeStep(3);
      return;
    }
    if (step === 3) {
      const errs = validateProposeStep3({ editing: !!published, weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm });
      if (errs.length > 0) {
        if (errs[0].field === 'weightDims') changeStep(2);
        applyFieldErrors(errs);
        return;
      }
      if (!published && !requireWarehouse()) return;
      changeStep(4);
    }
  };
  const clearDraft = () => {
    setConfirmDiscard(false);
    imageUploadGeneration.current++;
    setRequestedWarranty('');
    setWarrantyRequestName('');
    setPhotoError('');
    discardStoredDraft();
    changeStep(1);
    setFieldErrors({});
    setStep2Error(null);
    setTitle('');
    setBrand('');
    setNoBrand(false);
    setCost('');
    setWarranty(defaultWarranty);
    setCategory(null);
    setDescription('');
    setStock('100');
    setPrepDays('1');
    setFulfillment('warehouse');
    setWarehouseId('');
    setTypeChosen(false);
    setProductType('simple');
    setProductSchema({version:2,type:'simple',attributes:[]});
    setVariants(buildProductMatrix({version:2,type:'simple',attributes:[]},[]));
    setWeightGrams('');
    setLengthCm('');
    setWidthCm('');
    setHeightCm('');
    setPackLengthCm('');
    setPackWidthCm('');
    setPackHeightCm('');
    setIsOriginal(true);
    setImages([]);
    setSelectedNicheIds([]);

    categoryRef.current = null;
    autoSlugRef.current = null;
    dismissedAutoRef.current = null;
    setAutoAppliedSlug(null);
    setSuggestions(null);
  };

  const uploadImages = async (files: File[], modelId?: string) => {
    if (uploading || !files.length) return;
    const model = prices?.models.find(row => row.id === modelId);
    if (modelId && (!model || model.images.length + files.length > 4)) {
      error('برای هر مدل حداکثر ۴ تصویر مجاز است.');
      return;
    }
    if (!modelId && images.length + files.length > 8) {
      error('حداکثر ۸ تصویر برای هر محصول مجاز است.');
      return;
    }
    for (const file of files) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        error('فرمت تصویر نامعتبر است. فقط فرمت‌های JPG، PNG و WEBP مجاز هستند.');
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        error('حجم هر فایل تصویر نباید بیشتر از ۲ مگابایت باشد.');
        return;
      }
    }
    const generation = imageUploadGeneration.current;
    setPhotoError('');
    setUploading(true);
    try {
      const uploaded: string[] = [];
      for (const file of files) {
        const { imageUrl } = await supplierApi.uploadVariantImage(file, sessionToken, admin ? published?.target.product.id : undefined);
        if (!isUploadPath(imageUrl, 'products')) throw new Error('نشانی تصویر بارگذاری‌شده معتبر نیست.');
        uploaded.push(imageUrl);
      }
      if (generation !== imageUploadGeneration.current) return;
      if (modelId) {
        setPrices(current => current && ({ ...current, models: current.models.map(row => row.id === modelId
          ? { ...row, images: [...row.images, ...uploaded] } : row) }));
      } else setImages(current => [...current, ...uploaded]);
      success(`${fa(uploaded.length)} تصویر با موفقیت بارگذاری شد.`);
    } catch (cause: unknown) {
      const name = (cause as { name?: string })?.name;
      if (generation === imageUploadGeneration.current) {
        setPhotoError(name === 'AbortError' ? 'زمان بارگذاری پایان یافت.' : cause instanceof Error ? cause.message : 'ارتباط با سرور برقرار نشد.');
      }
    } finally {
      setUploading(false);
    }
  };

  const onFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    if (files.length === 0) return;
    void uploadImages(files);
    event.target.value = '';
  };

  const removeImage = (index: number) => {
    setImages(current => current.filter((_, i) => i !== index));
  };

  const submit = async () => {
    if (saving || imageReason) return;
    setSubmitError('');
    if (!requirePreparation()) return;
    if (published && revised) {
      const issue = editIssue();
      if (issue) { changeStep(2); setStep2Error(issue); return; }
      if (!edits.length && !activeChanged) { setSubmitError('هنوز تغییری ثبت نکرده‌اید.'); return; }
      if (fulfillment === 'supplier_direct' && edits.some(line => line.operation === 'stock' ||
          (line.operation.endsWith('/add') && Number(line.changes.stock) > 0)) && !selectedWarehouse) {
        changeStep(3);
        applyFieldErrors([{ field: 'origin', message: warehouseIssue || 'برای اصلاح موجودی، انبار مبدأ را انتخاب کنید.' }]);
        return;
      }
      if (detailsChanged) {
        const first = validateProposeStep1({ title, brand, noBrand, category, description, selectedNicheIds, nichesReady: false });
        if (first.length) { changeStep(1); applyFieldErrors(first); return; }
        if (!requireNiche()) return;
        const dimensions = validateProposeStep3({ editing: !!published, weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm });
        if (dimensions.length) {
          changeStep(dimensions[0].field === 'weightDims' ? 2 : 3);
          applyFieldErrors(dimensions);
          return;
        }
        if (!Number.isInteger(revised.preparationDays) || revised.preparationDays < 1 || revised.preparationDays > 365) {
          changeStep(3); setSubmitError('زمان آماده‌سازی باید بین ۱ و ۳۶۵ روز باشد.'); return;
        }
      }
      setSaving(true);
      try {
        if (admin) {
          await admin.publish(edits, activeChanged ? active : undefined);
          return;
        }
        const receipt = detailsChanged && edits.length === 1
          ? await supplierApi.requestEdit(published.target.product.id, revised)
          : await supplierApi.requestRevision(published.target.product.id, edits);
        const message = editReceiptMessage(receipt, published.target.product.id);
        onQueued?.(message);
      } catch (cause) {
        setSubmitError(cause instanceof Error ? cause.message : 'درخواست ویرایش ارسال نشد.');
      } finally { setSaving(false); }
      return;
    }
    const errors = validateProposeStep1({ title, brand, noBrand, category, description, selectedNicheIds, nichesReady: visibleNiches.length > 0 && !published });
    if (errors.length || !category) {
      changeStep(1);
      applyFieldErrors(errors);
      return;
    }
    let productDraft:ReturnType<typeof serializeProductDraft>;
    try{productDraft=serializeProductDraft(productSchema,variants)}catch(cause){error(cause instanceof Error?cause.message:'ساختار محصول را کامل کنید.');return;}
    const costNum=productDraft.supplierBaseCost;
    if (!requireNiche()) return;
    if (!requireWarehouse()) return;
    // G5 half B: shared parsePosInt (see validateProposeStep3) — submit
    // must accept exactly what step-3 validation accepts.
    const posInt = parsePosInt;
    const weight = posInt(weightGrams);
    const lenMm = posInt(lengthCm);
    const widMm = posInt(widthCm);
    const heiMm = posInt(heightCm);
    if (weight === undefined || lenMm === undefined || widMm === undefined || heiMm === undefined) {
      changeStep(2);
      applyFieldErrors(validateProposeStep3({ editing: !!published, weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm }).filter(item => item.field === 'weightDims'));
      return;
    }
    const packParts = [packLengthCm, packWidthCm, packHeightCm];
    const packFilled = packParts.filter((p) => p.trim() !== '').length;
    if (packFilled > 0 && packFilled < 3) { error('ابعاد بسته‌بندی را کامل وارد کنید: طول، عرض و ارتفاع (سانتی‌متر).'); return; }
    const packLen = packFilled === 3 ? posInt(packLengthCm) : undefined;
    const packWid = packFilled === 3 ? posInt(packWidthCm) : undefined;
    const packHei = packFilled === 3 ? posInt(packHeightCm) : undefined;
    if (packFilled === 3 && (packLen === undefined || packWid === undefined || packHei === undefined)) { error('ابعاد بسته‌بندی باید عددهای صحیح مثبت باشند (سانتی‌متر).'); return; }
    const specsObject=Object.fromEntries(productSchema.attributes.filter(a=>a.role==='fixed').map(a=>[a.name,a.values[0]?.label??'']));
    const variantPayload=productDraft.variants;
    const variantStockSum=productDraft.stock;
    const payload: Record<string, unknown> = {
      ...productDraft,
      title: title.trim(),
      brand: noBrand ? '' : brand.trim(),
      noBrand,
      supplierBaseCost: costNum,
      categorySlug: category.slug,
      nicheIds: selectedNicheIds,
      warranty,
      imageUrl: firstImage,
      imageUrls: images,
      description: description.trim(),
      specs: specsObject,
      stock: variantPayload.length > 0 ? variantStockSum : Number(stock) || 0,
      ...(variantPayload.length > 0 ? { variants: variantPayload } : {}),
      fulfillmentMethod: fulfillment,
      supplierWarehouseId: selectedWarehouse?.id ?? '',
      weightGrams: weight,
      lengthMm: lenMm * 10,
      widthMm: widMm * 10,
      heightMm: heiMm * 10,
      packagingLengthMm: packLen !== undefined ? packLen * 10 : undefined,
      packagingWidthMm: packWid !== undefined ? packWid * 10 : undefined,
      packagingHeightMm: packHei !== undefined ? packHei * 10 : undefined,
      preparationDays: Number(prepDays),
      isOriginal,
    };
    setSaving(true);
    try {
      const receiptId = await sendForReview(payload);
      setChallenge(null);
      setChallengeProposal(null);
      success(`کالای «${title}» برای بررسی مدیر فرستاده شد.` + (receiptId ? ` شمارهٔ درخواست ${receiptId}` : ''));
      setTitle('');
      setBrand('');
      setNoBrand(false);
      setCost('');
      setWarranty(defaultWarranty);
      setRequestedWarranty('');
      setWarrantyRequestName('');
      setPhotoError('');
      setCategory(null);
      categoryRef.current = null;
      autoSlugRef.current = null;
      dismissedAutoRef.current = null;
      setAutoAppliedSlug(null);
      setSuggestions(null);
      setDescription('');
      setStock('100');
      setPrepDays('1');
      setFulfillment('warehouse');
      setWarehouseId('');
      setProductSchema({version:2,type:'simple',attributes:[]});setVariants(buildProductMatrix({version:2,type:'simple',attributes:[]},[]));
      setWeightGrams('');
      setLengthCm('');
      setWidthCm('');
      setHeightCm('');
      setPackLengthCm('');
      setPackWidthCm('');
      setPackHeightCm('');
      setIsOriginal(true);
      setImages([]);
      setSelectedNicheIds([]);

      discardStoredDraft();
      setTypeChosen(false);
      setProductType('simple');
      setStep(1);
      setFieldErrors({});
      setStep2Error(null);
      onSubmitted();
    } catch (cause: unknown) {
      // FIX 52 — live 409 challenge path: the server says another supplier
      // already sells this product; show the challenge box instead of a
      // generic error, keeping the proposal for the challenge submit.
      if (cause instanceof ApiError && cause.status === 409 && (cause.body as { challengeEligible?: boolean } | null)?.challengeEligible) {
        const body = cause.body as { publicProductId?: string; message?: string };
        setChallenge({ publicProductId: body.publicProductId || '', message: body.message || '' });
        setChallengeProposal(payload);
      } else {
        const message = cause instanceof ApiError && cause.status === 400 && cause.message === 'خطایی رخ داد؛ دوباره تلاش کنید.'
          ? 'اطلاعات کالا پذیرفته نشد. دسته‌بندی، ویژگی‌ها و قیمت مدل‌ها را بررسی کنید.'
          : cause instanceof Error ? cause.message : 'ثبت پیشنهاد انجام نشد.';
        setSubmitError(message);
        savePendingDraft();
      }
    } finally {
      setSaving(false);
    }
  };

  const submitChallenge = async () => {
    if (challengeSaving || !challengeProposal) return;
    const price = Number(challengePrice);
    if (!Number.isSafeInteger(price) || price <= 0) { error('قیمت پیشنهادی را درست وارد کن.'); return; }
    if (challengeBranch === 'same_variant' && !challengeVariantName.trim()) { error('نام تنوع را دقیقاً مثل تنوع موجود وارد کن.'); return; }
    const newNames = challengeNewNames.split(/[\n,،]/).map((n) => n.trim()).filter(Boolean);
    if (challengeBranch === 'new_variants' && newNames.length === 0) { error('حداقل نام یک تنوع جدید را وارد کن.'); return; }
    setChallengeSaving(true);
    try {
      await supplierApi.createExclusivityChallenge({
        branch: challengeBranch,
        proposedPrice: price,
        ...(challengeBranch === 'same_variant'
          ? { variantName: challengeVariantName.trim(), variantAttributes: challengeVariantColor.trim() ? { رنگ: challengeVariantColor.trim() } : {} }
          : { variantNames: newNames }),
        proposal: challengeProposal,
      });
      success('درخواست چالش ثبت شد و برای بررسی کارشناس ارسال شد.');
      setChallenge(null);
      setChallengeProposal(null);
      setChallengeVariantName('');
      setChallengeVariantColor('');
      setChallengeNewNames('');
      setChallengePrice('');
      discardStoredDraft();
      onChallengeSubmitted();
    } catch (cause: unknown) {
      error(cause instanceof Error ? cause.message : 'ثبت درخواست چالش انجام نشد.');
    } finally {
      setChallengeSaving(false);
    }
  };

  const submitWarrantyRequest = async () => {
    if (!warrantyRequestName.trim() || description.trim().length < 30 || !firstImage) {
      error('نام گارانتی، توضیح کامل (حداقل ۳۰ کاراکتر) و تصویر محصول الزامی است.');
      return;
    }
    setRequestPending(true);
    try {
      const result = await supplierApi.requestWarranty({ name: warrantyRequestName.trim(), description: description.trim(), images: [firstImage] });
      if (result?.success !== true || !result.id?.trim() || result.status !== 'pending') throw new Error('ثبت درخواست گارانتی تأیید نشد.');
      setRequestedWarranty(result.status === 'pending' ? warrantyRequestName.trim() : '');
      success('درخواست گارانتی برای بررسی مدیر ثبت شد.');
      setRequestingWarranty(false);
      setWarranty(warrantyRequestName.trim());
      setWarrantyRequestName('');
    } catch (cause: unknown) {
      error(cause instanceof Error ? cause.message : 'ثبت درخواست گارانتی انجام نشد.');
    } finally { setRequestPending(false); }
  };

  // Suggestion UI actions (step 1): tapping a chip is a hand pick — it
  // counts as manual, so later title edits never auto-override it.
  const applySuggestionChip = (suggestion: SuggestedCategory) => {
    const selection: CategorySelection = { slug: suggestion.slug, title: suggestion.title, path: suggestion.path, pathDisplay: suggestion.pathDisplay, isLeaf: true };
    categoryRef.current = selection;
    autoSlugRef.current = null;
    setAutoAppliedSlug(null);
    setCategory(selection);
    setBrand('');
    clearFieldError('category');
    clearFieldError('brand');
  };
  // One tap to clear an auto-applied category. The dismissal is recorded
  // for the current title so the debounced effect does not re-apply the
  // same leaf; editing the title clears it and re-arms suggestion.
  const clearAutoSuggestion = () => {
    const current = categoryRef.current;
    if (!current) return;
    dismissedAutoRef.current = { title, slug: current.slug };
    categoryRef.current = null;
    autoSlugRef.current = null;
    setAutoAppliedSlug(null);
    setCategory(null);
    setBrand('');
    setSuggestions(null);
  };
  const autoHintVisible = autoAppliedSlug !== null && category?.slug === autoAppliedSlug;

  const inputClass = 'supply-input';
  const labelClass = 'supply-label';
  const brandReason = brandsLoading ? 'در حال دریافت برندها…' : noBrand ? 'کالا بدون برند است.' :
    !category?.isLeaf ? 'ابتدا دسته‌بندی را کامل کنید.' : undefined;
  const warrantyReason = uploading ? 'در حال بارگذاری تصویر…' : !firstImage ? 'برای این درخواست یک تصویر از کالا اضافه کنید.' :
    description.trim().length < 30 ? 'توضیحات کالا را به ۳۰ نویسه برسانید.' : !warrantyRequestName.trim() ? 'نام گارانتی را وارد کنید.' : undefined;

  // Shared by the live preview and the final review.
  const nicheTitle = allNiches.find((n) => n.id === selectedNicheIds[0])?.title ?? selectedNicheIds[0] ?? '—';
  const typeSelector = !published && (
    <fieldset className="supply-options proposal-kind">
      <legend className="merchant-line">آیا این کالا چند رنگ، سایز یا مدل دارد؟
        <HelpExplainer title="نوع محصول" text="اگر برای هر مدل قیمت یا موجودی جدا دارید، چند مدل را انتخاب کنید. تغییر نوع کالا مدل‌های قبلی را پاک می‌کند." />
      </legend>
      {(['simple', 'variable'] as const).map(kind => <label className="merchant-line" key={kind}>
        <input type="radio" name="productType" checked={typeChosen && productType === kind}
          onChange={() => { setProductType(kind); setTypeChosen(true); setStep2Error(null); }} />
        {kind === 'simple' ? 'خیر، یک مدل دارد' : 'بله، چند مدل دارد'}
      </label>)}
    </fieldset>
  );
  const reviewVariantCount = prices ? prices.models.filter(row => !row.removed).length : variants.filter((v) => v.selected !== false).length;
  const simpleReview = !admin && (published ? singleSKU(published) : productType === 'simple');
  const simpleSale = prices ? prices.models[0]?.options.salePrice : variants[0]?.salePrice;
  const reviewActiveCosts = prices ? (prices.models.length ? prices.models.filter(row => row.active && !row.removed)
    .map(row => Number(row.price || prices.price)) : [Number(prices.price)]).filter(n => Number.isSafeInteger(n) && n > 0) : variants.filter((v) => v.active && v.selected !== false).map((v) => Number(v.cost)).filter((n) => Number.isSafeInteger(n) && n > 0);
  const reviewMinCost = reviewActiveCosts.length > 0 ? Math.min(...reviewActiveCosts) : null;
  const warrantySent = !!requestedWarranty && requestedWarranty === warranty && !warranties.some(item => item.name === warranty);
  const previewPrice = central || reviewMinCost === null ? '' :
    (reviewActiveCosts.some(cost => cost !== reviewMinCost) ? 'از ' : '') + fa(reviewMinCost) + ' تومان';
  const StepIcon = STEP_ICONS[step - 1];
  const descChars = Array.from(description.trim());
  const descPreview = descChars.slice(0, 120).join('') + (descChars.length > 120 ? '…' : '');
  if (brandPage) return <SupplierBrandPage back={() => {
    history.replaceState(history.state, '', location.pathname + location.search);
    setBrandPage(false);
    setBrandRetry(n => n + 1);
  }} />;
  const reviewRow = (label: string, value: React.ReactNode, editStep: WizardStep) => (
    <div className="supply-review-row">
      <span className="merchant-meta">{label}</span>
      <span>{value}</span>
      {editStep !== step && <button type="button" aria-label={`ویرایش ${label}`} onClick={() => changeStep(editStep)}>ویرایش</button>}
    </div>
  );

  return (
    <>
      {confirmDiscard && <SupplierDialog titleId={fieldId('discard-title')} descriptionId={fieldId('discard-description')} onDismiss={() => setConfirmDiscard(false)}>
        <h3 id={fieldId('discard-title')}>پیش‌نویس پاک شود؟</h3>
        <p id={fieldId('discard-description')}>اطلاعات و تصاویر این پیش‌نویس از فرم حذف می‌شود.</p>
        <div className="merchant-line">
          <PanelAction autoFocus onClick={() => setConfirmDiscard(false)}>ادامهٔ ویرایش</PanelAction>
          <PanelAction secondary onClick={clearDraft}>پاک کردن پیش‌نویس</PanelAction>
        </div>
      </SupplierDialog>}
      {challenge && (
        <SupplierDialog titleId={fieldId('challenge-title')} onDismiss={challengeSaving ? undefined : () => setChallenge(null)}>
          <SupplyDialogTitle id={fieldId('challenge-title')} title="این کالا قبلاً ثبت شده است" onClose={() => setChallenge(null)} busy={challengeSaving}
            help="می‌توانید برای همین کالا قیمت کمتر یا یک تنوع تازه پیشنهاد کنید. درخواست باز در بخش «در انتظار بررسی» و نتیجه در «کالاهای من» نمایش داده می‌شود." />
          <div className="supply-form">
            <p>{challenge.message}</p>
            {challenge.publicProductId && <a href={`/product/${encodeURIComponent(challenge.publicProductId)}`} target="_blank" rel="noreferrer" className="merchant-line">
              <ExternalLink size={16} aria-hidden />مشاهدهٔ صفحهٔ عمومی این کالا
            </a>}
            <div role="group" aria-label="نوع درخواست بررسی کالا" className="merchant-tabs">
              <button type="button" aria-pressed={challengeBranch === 'same_variant'} onClick={() => setChallengeBranch('same_variant')}>همین تنوع با قیمت کمتر</button>
              <button type="button" aria-pressed={challengeBranch === 'new_variants'} onClick={() => setChallengeBranch('new_variants')}>تنوع تازه برای همین کالا</button>
            </div>
          {challengeBranch === 'same_variant' ? (
            <div className="supply-pair">
              <div>
                <label htmlFor={fieldId('challenge-name')} className={labelClass}>نام تنوع موجود</label>
                <input id={fieldId('challenge-name')} type="text" value={challengeVariantName} onChange={(e) => setChallengeVariantName(e.target.value)} placeholder="مثال: نارنجی" className={inputClass} />
              </div>
              <div>
                <label htmlFor={fieldId('challenge-color')} className={labelClass}>رنگ تنوع، در صورت وجود</label>
                <input id={fieldId('challenge-color')} type="text" value={challengeVariantColor} onChange={(e) => setChallengeVariantColor(e.target.value)} placeholder="مثال: نارنجی" className={inputClass} />
              </div>
            </div>
          ) : (
            <div>
              <label htmlFor={fieldId('challenge-new-names')} className={labelClass}>نام تنوع‌های جدید، هر نام در یک خط</label>
              <textarea id={fieldId('challenge-new-names')} value={challengeNewNames} onChange={(e) => setChallengeNewNames(e.target.value)} placeholder="مثال: طلایی&#10;نقره‌ای" rows={3} className={inputClass} />
            </div>
          )}
          <div>
            <label htmlFor={fieldId('challenge-price')} className={labelClass}>قیمت پیشنهادی (تومان)</label>
            <input id={fieldId('challenge-price')} type="text" inputMode="numeric" value={formatSep(challengePrice)} onChange={(e) => setChallengePrice(parseSep(e.target.value))} placeholder="قیمت پیشنهادی شما" className={inputClass} />
          </div>
            <PanelAction pending={challengeSaving} onClick={submitChallenge}>ارسال برای بررسی کارشناس</PanelAction>
          </div>
        </SupplierDialog>
      )}
    <div className="supply-proposal supply-form" data-first-step={step === 1 && !published || undefined} data-stock-edit={quickStock || undefined} inert={saving} aria-busy={saving}>
      <header className="supply-between proposal-title">
        <div className="merchant-line">
          <h2 tabIndex={-1}>{quickStock ? 'تغییر موجودی' : published ? 'ویرایش کالا' : 'ثبت کالای جدید'}</h2>
        {published ? <p role="status" className="merchant-meta">{quickStock ? 'موجودی با ذخیره روی سایت اعمال می‌شود.' : admin ? 'ذخیرهٔ نهایی، تغییرات را مستقیم منتشر می‌کند.' : 'موجودی و وضعیت فروش فوری اعمال می‌شوند. مشخصات و افزایش قیمت بالاتر از سقف نیاز به تأیید دارند.'}</p> : !draftKey ? <p>ذخیرهٔ پیش‌نویس در دسترس نیست.</p> : draftStatus === 'error' ?
          <PanelIssue retry={savePendingDraft}>پیش‌نویس در این مرورگر ذخیره نشد.</PanelIssue> :
          <p className="merchant-line merchant-meta" title="ذخیرهٔ محلی در همین مرورگر" role="status">
            {draftStatus === 'saved' && <CheckCheck size={16} aria-hidden />}
            {draftStatus === 'saved' ? 'پیش‌نویس ذخیره شد' : draftStatus === 'saving' ? 'در حال ذخیره…' : 'ذخیرهٔ خودکار در این مرورگر'}
          </p>}
        </div>
        {returnAction}
      </header>
      {published?.target.correction?.rejection_reason && <p>علت رد درخواست · {published.target.correction.rejection_reason}</p>}
      <div className="supplier-step-list">
      {step === 1 && !published && <h3>مراحل ثبت کالا</h3>}
      <ol aria-label="مراحل پیشنهاد کالا" className="supply-progress">
        {STEP_NAMES.map((label, index) => {
          const position = (index + 1) as WizardStep;
          return <li key={label} aria-current={position === step ? 'step' : undefined}>
            {published && position !== step && firstImage ? (
              <button type="button" onClick={() => {
                if (position === 4 && step === 2) {
                  const issue = editIssue();
                  if (issue) { blockStep2(issue); return; }
                }
                if (position === 4 && step === 3 && !requirePreparation()) return;
                changeStep(position);
              }}>
                <b>{fa(position)}</b>{position === 2 ? central ? 'مشخصات' : 'قیمت و موجودی' : label}
              </button>
            ) : position < step ? (
              <button type="button" aria-label={`بازگشت به مرحلهٔ ${STEP_LABELS[index]}`} onClick={() => changeStep(position)}>
                <b><Check size={16} aria-hidden /></b>{label}
              </button>
            ) : <span><b>{fa(position)}</b>{published && position === 2 ? central ? 'مشخصات' : 'قیمت و موجودی' : label}</span>}
          </li>;
        })}
      </ol>
      {step === 1 && !published && <p className="supplier-notice"><strong>عکس اصلی</strong>برای عکس اول یک تصویر روشن از تمام کالا با پس‌زمینه ساده انتخاب کنید.</p>}
      </div>
      <input hidden ref={photoPicker} id="product-image-input" aria-label="افزودن تصاویر محصول" type="file"
        accept="image/jpeg,image/png,image/webp" multiple disabled={uploading} onChange={onFiles} />
      <ProductEditorWorkspace heading={fieldId('step')} preview={
        <SupplierProposalPreview title={title} category={category?.pathDisplay} price={previewPrice} images={images}
          review={step === 4} uploading={uploading} error={photoError}
          onUpload={() => photoPicker.current?.click()}
          onRemove={removeImage} onCover={index => setImages(current => [current[index], ...current.filter((_, i) => index !== i)])} />
      }>
          <div className="supply-between">
            <div className="merchant-line">
              <StepIcon size={20} aria-hidden />
              <h3 id={fieldId('step')} ref={stepHeading} tabIndex={-1}>{quickStock ? 'تعداد قابل فروش' : published && step === 2 ? central ? 'مشخصات' : compactEdit ? 'قیمت و موجودی' : 'مشخصات، قیمت و موجودی' : STEP_LABELS[step - 1]}</h3>
            </div>
            <span className="merchant-meta">مرحلهٔ {fa(step)} از {fa(STEP_LABELS.length)}</span>
          </div>
      {step === 1 && (
        <div className="supply-form">
          <div>
            <label htmlFor={fieldId('title')} className={labelClass}>نام کالا</label>
            <input id={fieldId('title')} ref={refFor('title')} type="text" placeholder="مثال: ساعت هوشمند اولترا ۴…" value={title} onChange={(e) => { const nextTitle = e.target.value; setTitle(nextTitle); clearFieldError('title'); if (dismissedAutoRef.current && dismissedAutoRef.current.title !== nextTitle) dismissedAutoRef.current = null; }} className={inputClass} {...invalidProps('title')} />
            {fieldError('title')}
            {suggestions?.verdict === 'chips' && suggestions.top.length > 0 && (
              <div>
                <p className="merchant-meta">دستهٔ پیشنهادی:</p>
                <div className="merchant-line">
                  {suggestions.top.map((suggestion) => (
                    <button key={suggestion.slug} type="button" onClick={() => applySuggestionChip(suggestion)} className="merchant-button merchant-secondary">
                      {suggestion.pathDisplay}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="supply-form proposal-identity">
            <div>
              <p id={fieldId('category-label')} className="sr-only">دسته‌بندی کالا</p>
              <div ref={refFor('category')} tabIndex={-1} role="group" aria-labelledby={fieldId('category-label')} {...invalidProps('category')} className="supply-form">
                <SupplierCategoryPicker value={category} reloadSignal={categoryReloadSignal} onCategoriesLoaded={setPickerCategories} onSelect={(cat) => { categoryRef.current = cat; autoSlugRef.current = null; setAutoAppliedSlug(null); setCategory(cat); setBrand(''); clearFieldError('category'); clearFieldError('brand'); }} />
              </div>
              {autoHintVisible && category && (
                <p className="merchant-line supplier-notice">
                  <span>دسته بر اساس نام کالا پیشنهاد شد.</span>
                  <button type="button" onClick={clearAutoSuggestion} className="underline">حذف</button>
                </p>
              )}
              {fieldError('category')}
            </div>
            {typeSelector}
            <div>
              <div className="supply-between">
                <label htmlFor={fieldId('brand')} className={labelClass}>برند محصول</label>
                <label className="merchant-line"><input type="checkbox" checked={noBrand} onChange={(e) => { setNoBrand(e.target.checked); clearFieldError('brand'); }} />بدون برند</label>
              </div>
              {(brandsError || optionsError) && <PanelIssue retry={() => setBrandRetry(n => n + 1)}>فهرست برندها دریافت نشد.</PanelIssue>}
              {brandsLoading ? <PanelLoading rows={1} label="دریافت برندها…" /> : <ProposalSelect id={fieldId('brand')} ref={refFor('brand')}
                aria-label="برند محصول" onOpen={admin ? undefined : () => refreshOptions(n => n + 1)} disabled={!!brandReason} title={brandReason} value={brand}
                onPick={next => { setBrand(next); setNoBrand(false); clearFieldError('brand'); }} className={inputClass} {...invalidProps('brand')}>
                <option value="">انتخاب برند همین دسته</option>
                {published && brand && !brands.some(b => b.titleFa === brand) && <option value={brand}>{brand}</option>}
                {brands.map((b) => <option key={b.id} value={b.titleFa}>{b.titleFa}{b.titleEn && b.titleEn !== b.titleFa ? ` (${b.titleEn})` : ''}</option>)}
              </ProposalSelect>}
              {!brandsLoading && !brandsError && !optionsError && category?.isLeaf && !brands.length && !noBrand &&
                <p className="merchant-meta">برندی برای این دسته ثبت نشده است.</p>}
              {fieldError('brand')}
              {!admin && <a className="merchant-line underline" href="#request-brand" onClick={() => savePendingDraft()}>درخواست برند جدید</a>}
            </div>
            <fieldset className="proposal-topic">
              <legend className="merchant-line">
                موضوع کالا
                <HelpExplainer title="موضوع کالا" text="موضوع از نزدیک‌ترین شاخهٔ دسته‌بندی کالا مشخص می‌شود." />
              </legend>
              {nichesResource.loading ? <PanelLoading rows={1} label="در حال دریافت موضوع‌های کالا…" />
                : (allNiches.length === 0 || (category?.isLeaf && !visibleNiches.length)) && <div role="alert" className="supply-between">
                  <p>{nichesResource.error ? 'دریافت موضوع‌های کالا انجام نشد.' : 'هنوز موضوعی برای ثبت کالا در دسترس نیست.'}</p>
                  <PanelAction secondary onClick={() => { clearFieldError('niche'); void nichesResource.reload(); }}>دریافت دوبارهٔ موضوع‌ها</PanelAction>
                </div>}

              <div ref={refFor('niche')} tabIndex={-1} {...invalidProps('niche')} className="supply-options">
                {visibleNiches.map((niche) => {
                  const isSelected = selectedNicheIds.includes(niche.id);
                  return (
                    <label key={niche.id} className="merchant-line">
                      <input type="radio" name={fieldId('niche')} value={niche.id} checked={isSelected} onChange={() => { setSelectedNicheIds([niche.id]); clearFieldError('niche'); }} />
                      {niche.title}
                    </label>
                  );
                })}
              </div>
              {fieldError('niche')}
            </fieldset>
          </div>
          <div className="supply-rule">
            <label htmlFor={fieldId('description')} className={labelClass}>توضیحات کامل محصول</label>
            <textarea id={fieldId('description')} ref={refFor('description')} value={description} onChange={(e) => { setDescription(e.target.value); clearFieldError('description'); }} placeholder="ویژگی‌ها، کاربردها و مزایای کالا" rows={3} className={inputClass} aria-describedby={fieldId('description-help')} {...invalidProps('description')} />
            {fieldError('description')}
            <p id={fieldId('description-help')} className="merchant-meta">{fa(Array.from(description.trim()).length)} نویسه · حداقل ۳۰</p>
          </div>
        </div>
      )}

      {quickStock && published && prices && <QuickStock source={published} prices={prices}
        onChange={next => { setStep2Error(null); setPrices(next); }} onExpand={() => setStockOnly(false)} />}
      {step === 2 && !quickStock && (
        <div className={compactEdit ? 'supply-form revision-main' : 'supply-form'}>
          {typeSelector}
          {published && prices && <>
            {step2Error && <p tabIndex={-1} ref={step2AlertRef} role="alert">{step2Error}</p>}
            {!central && <label className="merchant-line"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />فروش فعال است</label>}
            {!central && <SupplierRevisionFields uploading={uploading} upload={uploadImages} source={published} prices={prices} onChange={next => { setStep2Error(null); setPrices(next); }} />}
          </>}
          <ProductSection compact={compactEdit} title="گارانتی" summary={faText(warranty || 'بدون گارانتی')}>
          <div>
            <div className="supply-between">
              <label htmlFor={fieldId('warranty')} className="merchant-line"><ShieldCheck size={20} aria-hidden />شرایط گارانتی</label>
              {!admin && <button type="button" className="merchant-line" aria-haspopup="dialog" onClick={() => setRequestingWarranty(true)}>
                <Plus size={16} aria-hidden />درخواست گارانتی جدید
              </button>}
            </div>
            <ProposalSelect aria-label="شرایط گارانتی" id={fieldId('warranty')} value={warranty} onPick={next => setWarranty(next)} className={inputClass}>
              {published && <option value="">بدون گارانتی</option>}
              {[...new Set([defaultWarranty, ...warranties.map(w => w.name), requestedWarranty, warranty].filter(Boolean))].map(name =>
                <option key={name} value={name}>{faText(name)}</option>)}
            </ProposalSelect>
            {warrantySent && <p role="status" className="merchant-meta">درخواست گارانتی برای بررسی مدیر ارسال شد.</p>}
          </div>
          </ProductSection>
          {published && prices ? <>
            <ProductSection compact={compactEdit} title="ویژگی‌های کالا" invalid={!!step2Error && invalidSpecs}
              summary={specs.length ? fa(specs.length) + ' ویژگی' : 'افزودن'}>
            <fieldset className="supply-form supply-rule">
              <legend className={compactEdit ? 'sr-only' : undefined}>ویژگی‌های کالا</legend>
              {specs.map((pair, index) => <div className="supply-between" key={index}>
                <div className="supply-pair">
                  {pair.map((value, col) => <label key={col} className="supply-field">
                    {(col ? 'مقدار ویژگی ' : 'نام ویژگی ') + fa(index + 1)}
                    <input className={inputClass} value={value} onChange={event => setSpecs(specs.map((entry, i) =>
                      i === index ? entry.map((item, j) => col === j ? event.target.value : item) : entry))} />
                  </label>)}
                </div>
                <button type="button" onClick={() => setSpecs(specs.filter((_, i) => i !== index))}>حذف ویژگی</button>
              </div>)}
              <PanelAction secondary onClick={() => setSpecs([...specs, ['', '']])}>افزودن ویژگی</PanelAction>
            </fieldset>
            </ProductSection>
          </> : <>
          {step2Error && <p ref={step2AlertRef} role="alert">{step2Error}</p>}
          {typeChosen && <SupplierProductDefinitionEditor categorySlug={category?.isLeaf===false?null:category?.slug??null} productType={productType} schema={productSchema} onSchema={(s) => { setProductSchema(s); setStep2Error(null); }} rows={variants} onRows={(r) => { setVariants(r); setStep2Error(null); }} brand={brand} noBrand={noBrand} onBrand={value=>{setBrand(value);setNoBrand(false)}} onNoBrand={setNoBrand} sessionToken={sessionToken} hideBrand compactSimple />}
          </>}
          {typeChosen && <ProductSection compact={compactEdit} title="وزن و ابعاد" invalid={!!fieldErrors.weightDims}
            summary={parsePosInt(weightGrams) && [lengthCm, widthCm, heightCm].every(dimensionInMm)
              ? formatPositiveIntegerInput(weightGrams) + ' گرم · ' + [lengthCm, widthCm, heightCm].map(dimensionValue).join(' × ') + ' سانتی‌متر'
              : 'نیاز به تکمیل'}>
          <fieldset className="supply-form supply-rule">
            <legend className="merchant-line">وزن و ابعاد مشترک کالا
              <HelpExplainer title="وزن و ابعاد مشترک" text="برای هر مدلی که وزن یا اندازهٔ متفاوتی دارد، مقدار مخصوص آن را در بخش مدل‌ها وارد کنید." />
            </legend>
            <div className="supply-pair">
              <div>
                <label htmlFor={fieldId('weight')} className={labelClass}>وزن (گرم)</label>
                <input id={fieldId('weight')} ref={refFor('weightDims')} type="text" inputMode="numeric" value={formatPositiveIntegerInput(weightGrams)} onChange={(e) => { setWeightGrams(e.target.value); clearFieldError('weightDims'); }} className={inputClass} {...invalidProps('weightDims')} />
              </div>
              <div>
                <label htmlFor={fieldId('length')} className={labelClass}>طول (سانتی‌متر)</label>
                <input id={fieldId('length')} type="text" inputMode={dimensionInput} value={dimensionValue(lengthCm)} onChange={(e) => { setLengthCm(e.target.value); clearFieldError('weightDims'); }} className={inputClass} {...invalidProps('weightDims')} />
              </div>
              <div>
                <label htmlFor={fieldId('width')} className={labelClass}>عرض (سانتی‌متر)</label>
                <input id={fieldId('width')} type="text" inputMode={dimensionInput} value={dimensionValue(widthCm)} onChange={(e) => { setWidthCm(e.target.value); clearFieldError('weightDims'); }} className={inputClass} {...invalidProps('weightDims')} />
              </div>
              <div>
                <label htmlFor={fieldId('height')} className={labelClass}>ارتفاع (سانتی‌متر)</label>
                <input id={fieldId('height')} type="text" inputMode={dimensionInput} value={dimensionValue(heightCm)} onChange={(e) => { setHeightCm(e.target.value); clearFieldError('weightDims'); }} className={inputClass} {...invalidProps('weightDims')} />
              </div>
            </div>
            {fieldError('weightDims')}

          </fieldset>
          </ProductSection>}
        </div>
      )}

      {step === 3 && (
        <div className="supply-form">
          {!central && <div className="supply-pair supply-rule">
            <div>
              <label htmlFor={fieldId('prep-days')} className={labelClass}>آماده‌سازی (روز)</label>
              <input id={fieldId('prep-days')} type="text" inputMode="numeric" value={formatSep(prepDays)} ref={refFor('preparation')} {...invalidProps('preparation')}
                onChange={(e) => { setPrepDays(parseSep(e.target.value)); clearFieldError('preparation'); }} className={inputClass} />
              {fieldError('preparation')}
            </div>
            <div>
              <label htmlFor={fieldId('fulfillment')} className={labelClass}>روش ارسال</label>
              <ProposalSelect aria-label="روش ارسال" id={fieldId('fulfillment')} value={fulfillment} onPick={next => setFulfillment(next)} className={inputClass}>
                <option value="warehouse">ارسال از انبار مرکزی</option>
                <option value="supplier_direct">{admin ? 'ارسال مستقیم از تأمین‌کننده' : 'ارسال مستقیم از من'}</option>
              </ProposalSelect>
            </div>
          </div>}
          {published && !central && <label className="supply-field">مهلت تأمین
            <ProposalSelect aria-label="مهلت تأمین" value={supplyOption} onPick={setSupplyOption}>
              {!supplyOption && <option value="">تعیین نشده</option>}
              <option value="3hour_local">۳ ساعت (محلی)</option>
              <option value="1day">۱ روز</option>
              <option value="3day">۳ روز</option>
            </ProposalSelect>
          </label>}
          {!central && (!published || fulfillment === 'supplier_direct') && <div className="supply-form" ref={refFor('origin')} tabIndex={-1}>
            {(warehouses.length > 0 || warehouseId) && (
              <>
                <label htmlFor={fieldId('origin')} className={labelClass}>انبار مبدأ موجودی</label>
                <ProposalSelect aria-label="انبار مبدأ موجودی" id={fieldId('origin')} value={selectedWarehouse?.id ?? warehouseId} onPick={next => { setWarehouseId(next); clearFieldError('origin'); }} className={inputClass} {...invalidProps('origin')}>
                  {(!published || !published.target.product.originSupplierWarehouseId) &&
                    <option value="">{!published && initialStock > 0 ? 'تعیین مبدأ هنگام انتشار' : 'بدون تعیین مبدأ'}</option>}
                  {warehouseId && !selectedWarehouse && <option value={warehouseId}>انبار انتخاب‌شده در دسترس نیست</option>}
                  {warehouses.map(w => (
                  <option key={w.id} value={w.id}>{w.name} — {w.cityName}{w.isDefault ? ' (پیش‌فرض)' : ''}</option>
                  ))}
                </ProposalSelect>

              </>
            )}
            <SupplierResourceState loading={warehousesResource.loading} error={warehousesResource.error} retry={() => { clearFieldError('origin'); void warehousesResource.reload(); }} />
            {!warehousesResource.loading && !warehousesResource.error && warehouses.length === 0 && (initialStock > 0 || !!fieldErrors.origin) && (
              <div className="supply-form">
                {!fieldErrors.origin && <p>برای ثبت موجودی اولیه، یک انبار مبدأ فعال لازم است.</p>}
                {onOpenWarehouses
                  ? <button type="button" onClick={onOpenWarehouses} className="merchant-button merchant-secondary">رفتن به انبارهای من</button>
                  : <p>از مدیر حساب بخواه انبار مبدأ را ثبت کند.</p>}
              </div>
            )}
            {fieldError('origin')}
          </div>}
          <details open={Boolean(packLengthCm || packWidthCm || packHeightCm)} className="supply-detail">
            <summary>ابعاد بسته‌بندی (اختیاری)</summary>
            <div className="merchant-fields">
              <div>
                <label htmlFor={fieldId('pack-length')} className={labelClass}>طول بسته (سانتی‌متر)</label>
                <input id={fieldId('pack-length')} ref={refFor('packaging')} type="text" inputMode={dimensionInput} value={dimensionValue(packLengthCm)} onChange={(e) => { setPackLengthCm(e.target.value); clearFieldError('packaging'); }} className={inputClass} {...invalidProps('packaging')} />
              </div>
              <div>
                <label htmlFor={fieldId('pack-width')} className={labelClass}>عرض بسته (سانتی‌متر)</label>
                <input id={fieldId('pack-width')} type="text" inputMode={dimensionInput} value={dimensionValue(packWidthCm)} onChange={(e) => { setPackWidthCm(e.target.value); clearFieldError('packaging'); }} className={inputClass} {...invalidProps('packaging')} />
              </div>
              <div>
                <label htmlFor={fieldId('pack-height')} className={labelClass}>ارتفاع بسته (سانتی‌متر)</label>
                <input id={fieldId('pack-height')} type="text" inputMode={dimensionInput} value={dimensionValue(packHeightCm)} onChange={(e) => { setPackHeightCm(e.target.value); clearFieldError('packaging'); }} className={inputClass} {...invalidProps('packaging')} />
              </div>
            </div>
            {fieldError('packaging')}

          </details>
        </div>
      )}

      {step === 4 && (
        <div className="supply-form">
          <label className="merchant-line">
            <input type="checkbox" id={fieldId('original')} checked={isOriginal} onChange={e => setIsOriginal(e.target.checked)} />
            این محصول اصل و اورجینال است
          </label>
          <div className="supply-form supply-rule">
            <h4>{admin ? 'بازبینی پیش از انتشار' : 'اطلاعات ارسالی برای مدیر'}</h4>
            {reviewRow('نام کالا', title.trim() || '—', 1)}
            {reviewRow('دسته‌بندی', category?.pathDisplay ?? '—', 1)}
            {reviewRow('برند', noBrand ? 'بدون برند' : brand.trim() || '—', 1)}
            {reviewRow('توضیحات', descPreview || '—', 1)}
            {reviewRow('موضوع', nicheTitle, 1)}
            {activeChanged && reviewRow('وضعیت فروش', active ? 'فعال' : 'غیرفعال', 2)}
            {!central && simpleReview && <>
              {reviewRow('قیمت پیشنهادی شما', previewPrice || '—', 2)}
              {reviewRow('موجودی کالا', fa(initialStock) + ' عدد', 2)}
              {simpleSale && reviewRow('قیمت تخفیف‌دار', fa(Number(simpleSale)) + ' تومان', 2)}
            </>}
            {!central && published && prices && !usesModelPrices(published, prices) && reviewRow('قیمت پیشنهادی شما', fa(Number(prices.price)) + ' تومان', 2)}
            {!simpleReview && published && prices && prices.models.filter(row => changedModels.has(row.id)).map(row => <React.Fragment key={row.id}>
              {reviewRow(row.name, row.removed ? 'حذف مدل' : [
                !published.models.some(item => item.id === row.id) ? 'مدل جدید' : '',
                row.isDefault ? 'پیش‌فرض' : '', fa(row.images.length) + ' تصویر', row.active ? 'فعال' : 'غیرفعال', row.price ? fa(Number(row.price)) + ' تومان' : 'قیمت کالا',
                row.options.salePrice ? 'حراج ' + fa(Number(row.options.salePrice)) + ' تومان' : '',
                published.target.product.schemaVersion === 2 ? fa(Number(row.stock)) + ' عدد' : ''].filter(Boolean).join(' · '), 2)}
            </React.Fragment>)}
            {admin && prices && edits.some(line => line.operation === 'stock') && reviewRow('علت اصلاح موجودی', prices.reason, 2)}
            {!central && !simpleReview && reviewRow('تنوع‌ها', `${fa(reviewVariantCount)} تنوع • ${fa(initialStock)} موجودی • ${previewPrice || '—'}`, 2)}
            {!published && !simpleReview && variants.filter(row => row.selected !== false && row.active).map(row =>
              <React.Fragment key={row.id}>{reviewRow(row.name, [
                fa(Number(row.cost)) + ' تومان', fa(Number(row.stock)) + ' عدد',
                row.salePrice ? 'حراج ' + fa(Number(row.salePrice)) + ' تومان' : '',
              ].filter(Boolean).join(' · '), 2)}</React.Fragment>)}
            {reviewRow('گارانتی', faText(warranty) + (warrantySent ? ' · درخواست ارسال شد' : ''), 2)}
            {published && !central && supplyOption && reviewRow('مهلت تأمین', supplyOption === '3day' ? '۳ روز' : supplyOption === '3hour_local' ? '۳ ساعت (محلی)' : '۱ روز', 3)}
            {!central && reviewRow('آماده‌سازی', `${formatSep(prepDays)} روز`, 3)}
            {!central && reviewRow('روش ارسال', fulfillment === 'supplier_direct' ? 'ارسال مستقیم از تأمین‌کننده' : 'ارسال از انبار مرکزی', 3)}
            {!central && (!published || fulfillment === 'supplier_direct') && (initialStock > 0 || selectedWarehouse) && reviewRow('انبار مبدأ موجودی', selectedWarehouse?.name ?? 'تعیین هنگام انتشار', 3)}
            {reviewRow('وزن و ابعاد', weightGrams ? `${formatSep(weightGrams)} گرم • ${dimensionValue(lengthCm)}×${dimensionValue(widthCm)}×${dimensionValue(heightCm)} سانتی‌متر` : '—', 2)}
            {reviewRow('بسته‌بندی', packLengthCm && packWidthCm && packHeightCm ? `${dimensionValue(packLengthCm)}×${dimensionValue(packWidthCm)}×${dimensionValue(packHeightCm)} سانتی‌متر` : '—', 3)}
            {reviewRow('اصل بودن', isOriginal ? 'اصل و اورجینال' : 'غیر اصل', 4)}
            {reviewRow('تصاویر', images.length ? fa(images.length) + ' تصویر' : 'بدون تصویر', 4)}
          </div>
        </div>
      )}
      <div className="proposal-actions">
        {submitError && <p role="alert">{submitError}</p>}
        {step > 1 && <PanelAction secondary onClick={goBack} disabled={saving} title={saving ? 'در حال ثبت…' : undefined}>بازگشت</PanelAction>}
        {step < 4 ? (
          <>
            {!imageReason && <span className="merchant-meta" id={fieldId('next')}>مرحلهٔ بعد، {step === 1 ? central ? 'مشخصات' : 'مشخصات و قیمت' : STEP_LABELS[step]}</span>}
            <PanelAction onClick={goNext} pending={saving} reason={imageReason} aria-describedby={fieldId('next')} arrow>ادامه</PanelAction>
          </>
        ) : (
          <PanelAction onClick={submit} pending={saving} reason={imageReason || (published && !edits.length && !activeChanged ? 'هنوز تغییری ثبت نکرده‌اید.' : undefined)}>
            {admin ? 'ذخیره و انتشار تغییرات' : published ? 'ذخیرهٔ تغییرات' : 'فرستادن برای بررسی مدیر'}
          </PanelAction>
        )}
      </div>
      </ProductEditorWorkspace>
      <div className="merchant-meta proposal-draft">
        {draftStatus !== 'empty' && <button type="button" aria-haspopup="dialog" onClick={() => setConfirmDiscard(true)}>پاک کردن پیش‌نویس</button>}
      </div>
      {requestingWarranty && (
        <SupplierDialog titleId={fieldId('warranty-dialog-title')} onDismiss={requestPending ? undefined : () => setRequestingWarranty(false)}>
          <SupplyDialogTitle id={fieldId('warranty-dialog-title')} title="درخواست گارانتی جدید" onClose={() => setRequestingWarranty(false)} busy={requestPending}
            help="توضیحات و تصویر کالا همراه نام گارانتی برای بررسی مدیر ارسال می‌شوند." />
          <div className="supply-form">
            <label className="supply-field">نام گارانتی جدید
              <input disabled={requestPending} title={requestPending ? 'در حال ارسال درخواست…' : undefined} value={warrantyRequestName} onChange={e => setWarrantyRequestName(e.target.value)} />
            </label>
            {firstImage ? <div className="merchant-line">
              <MerchantImage src={firstImage} alt="تصویر پیوست درخواست" className="size-16 object-contain" />
              <span>{faText(title)}</span>
            </div> : <>
              <input type="file" hidden ref={warrantyPicker} accept="image/jpeg,image/png,image/webp" onChange={onFiles} />
              <PanelAction secondary pending={uploading} onClick={() => warrantyPicker.current?.click()}>
                <ImagePlus size={20} aria-hidden />{photoError ? 'تلاش دوباره' : 'افزودن تصویر کالا'}
              </PanelAction>
              {photoError && <p role="alert">{photoError}</p>}
            </>}
            <PanelAction pending={requestPending} reason={warrantyReason} onClick={submitWarrantyRequest}>ارسال برای بررسی مدیر</PanelAction>
            <PanelAction secondary onClick={() => setRequestingWarranty(false)} disabled={requestPending} title={requestPending ? 'در حال ارسال…' : undefined}>انصراف</PanelAction>
          </div>
        </SupplierDialog>
      )}
    </div>
    </>
  );
};
