import React, { useState, useEffect, useId, useRef, useCallback } from 'react';
import { supplierApi } from '../../services/supplierApi';
import { catalogApi, CategoryDto, NicheDto } from '../../services/catalogApi';
import { suggestCategories, decideAutoApply, tokenize } from '../../services/categorySuggest';
import type { SuggestedCategory, SuggestResult } from '../../services/categorySuggest';
import { getApiBase, ApiError } from '../../services/apiClient';
import { useToast } from '../../context/ToastContext';
import { useStore } from '../../context/StoreContext';
import { SupplierCategoryPicker, CategorySelection } from './SupplierCategoryPicker';
import { SupplierProductDefinitionEditor } from './SupplierProductDefinitionEditor';
import { SupplierDialog } from './SupplierDialog';
import { SupplierResourceState } from './SupplierResourceState';
import { useSupplierResource } from './useSupplierResource';
import type { ProductSchema } from '../../types/productSchema';
import { buildProductMatrix, serializeProductDraft, DraftProductSKU, selectionKey, ensureCanonicalUuid } from '../../services/productModel';
import { Plus, Trash2, Loader2, ImagePlus, ExternalLink, AlertTriangle } from 'lucide-react';

// Live propose form (Jl form block): supplier's new-product proposal.
// Field order, labels, hints, validations and payload mirror live's Jl.
const formatSep = (raw: string): string => {
  const digits = raw.replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch))).replace(/[^0-9]/g, '');
  if (digits === '') return '';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '٬').replace(/\d/g, (ch) => '۰۱۲۳۴۵۶۷۸۹'[parseInt(ch, 10)]);
};

const toLatinDigits = (raw: string): string =>
  raw.replace(/[۰-۹٠-٩]/g, (ch) => String(ch.charCodeAt(0) - (ch >= '۰' ? 0x06f0 : 0x0660)));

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

// Niche picking is data-driven, not hardcoded: each niche carries its own
// categorySlug in the DB (e.g. fashion → women-style, men-essentials,
// leather). Score the visible niches by token overlap between the niche
// title and the category path titles — leaf title counts double — so
// «تیشرت زنانه» (path … / لباس زنانه / تی شرت زنانه) picks «استایل زنانه»
// instead of the old hardcoded «کیف و اکسسوری چرم طبیعی». Returns null
// when nothing matches; the caller falls back to the first visible niche.
export function pickNicheForCategory(pathTitles: string[], niches: NicheDto[]): NicheDto | null {
  if (niches.length === 0) return null;
  const leafTokens = new Set(tokenize(pathTitles[pathTitles.length - 1] ?? ''));
  const ancestorTokens = new Set(pathTitles.slice(0, -1).flatMap((t) => tokenize(t)));
  let best: NicheDto | null = null;
  let bestScore = 0;
  for (const niche of niches) {
    const titleTokens = new Set(tokenize(niche.title));
    let score = 0;
    titleTokens.forEach((tok) => {
      if (leafTokens.has(tok)) score += 2;
      else if (ancestorTokens.has(tok)) score += 1;
    });
    if (score > bestScore) { bestScore = score; best = niche; }
  }
  return bestScore > 0 ? best : null;
}

const DEFAULT_CATEGORY: CategorySelection = {
  slug: 'digital',
  title: 'کالای دیجیتال',
  path: [{ id: 'cat-digital', title: 'کالای دیجیتال', slug: 'digital' }],
  pathDisplay: 'کالای دیجیتال',
};

// ---- Wizard: draft autosave + per-step validation (SPEC launch-readiness/ux-wizard) ----

const DRAFT_KEY = 'sellersho:supplier-propose-draft:v1';
const DRAFT_VERSION = 1;

type WizardStep = 1 | 2 | 3 | 4;
const STEP_LABELS = ['کالا و دسته', 'ویژگی‌ها و قیمت', 'ارسال و بسته‌بندی', 'تصویر و بازبینی'];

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
  cost: string;
  category: CategorySelection | null;
  selectedNicheIds: string[];
  description: string;
  stock: string;
  prepDays: string;
  fulfillment: string;
  warehouseId: string;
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
  imageLink: string;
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

function proposeDraftKey(supplierId?: string, token?: string): string | undefined {
  if (!supplierId || !token) return undefined;
  try {
    // Only used to partition local drafts. Authorization remains server-side.
    const { userId } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof userId === 'string' && userId) return `${DRAFT_KEY}:${JSON.stringify([supplierId, userId])}`;
  } catch { /* do not fall back to a shared draft */ }
  return undefined;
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
  if (!input.title.trim()) errors.push({ field: 'title', message: 'لطفاً نام کالا را وارد کنید.' });
  if (input.brand.trim().length > 100) errors.push({ field: 'brand', message: 'نام برند نمی‌تواند بیشتر از ۱۰۰ نویسه باشد.' });
  if (!input.category || input.category.isLeaf === false) errors.push({ field: 'category', message: 'دسته‌بندی کالا را انتخاب کنید.' });
  if (!input.noBrand && !input.brand.trim()) errors.push({ field: 'brand', message: 'برند کالا را وارد کنید یا گزینه «بدون برند» را انتخاب کنید.' });
  if (Array.from(input.description.trim()).length < 30) errors.push({ field: 'description', message: 'توضیحات محصول باید حداقل ۳۰ نویسه باشد.' });
  if (input.nichesReady && input.selectedNicheIds.length !== 1) errors.push({ field: 'niche', message: 'حداقل یک موضوع (نیچ) برای این کالا انتخاب کن.' });
  return errors;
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
}): ProposeStepError[] {
  const errors: ProposeStepError[] = [];
  // G5 half B: shared parsePosInt — the local bare-Number copy used to
  // reject exactly what the inputs display (Persian digits, separators,
  // unit suffixes).
  const posInt = parsePosInt;
  if (posInt(input.weightGrams) === undefined || posInt(input.lengthCm) === undefined || posInt(input.widthCm) === undefined || posInt(input.heightCm) === undefined) {
    errors.push({ field: 'weightDims', message: 'وزن (گرم) و هر سه بُعد کالا (سانتی‌متر) الزامی است؛ بدون آن‌ها پیشنهاد تأیید نمی‌شود.' });
  }
  const packParts = [input.packLengthCm, input.packWidthCm, input.packHeightCm];
  const packFilled = packParts.filter((p) => p.trim() !== '').length;
  if (packFilled > 0 && packFilled < 3) {
    errors.push({ field: 'packaging', message: 'ابعاد بسته‌بندی را کامل وارد کنید: طول، عرض و ارتفاع (سانتی‌متر).' });
  } else if (packFilled === 3 && (posInt(input.packLengthCm) === undefined || posInt(input.packWidthCm) === undefined || posInt(input.packHeightCm) === undefined)) {
    errors.push({ field: 'packaging', message: 'ابعاد بسته‌بندی باید عددهای صحیح مثبت باشند (سانتی‌متر).' });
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
  supplierId?: string;
  sessionToken?: string;
  onOpenWarehouses?: () => void;
  onSubmitted: () => void;
  onChallengeSubmitted: () => void;
}

export const SupplierProposeForm: React.FC<ProposeFormProps> = props => {
  const draftKey = proposeDraftKey(props.supplierId, props.sessionToken);
  return <ProposalWizard key={draftKey} {...props} draftKey={draftKey} />;
};

const defaultWarranty = '۱۸ ماه گارانتی شرکتی';

function ProposalWizard({ warranties, sessionToken, onOpenWarehouses, onSubmitted, onChallengeSubmitted, draftKey }: ProposeFormProps & { draftKey?: string }) {
  const { toPersianDigits } = useStore();
  const { success, error } = useToast();

  const [restoredDraft] = useState(() => readDraftFromStorage(draftKey));
  const [step, setStep] = useState<WizardStep>(() => {
    const s = restoredDraft?.step;
    return s === 1 || s === 2 || s === 3 || s === 4 ? s : 1;
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const step2AlertRef = useRef<HTMLParagraphElement | null>(null);
  const pendingDraft = useRef<ProposeDraftV1 | null>(null);

  const [title, setTitle] = useState(restoredDraft?.title ?? '');
  const [brand, setBrand] = useState(restoredDraft?.brand ?? '');
  const [noBrand, setNoBrand] = useState(restoredDraft?.noBrand ?? false);
  const [cost, setCost] = useState(restoredDraft?.cost ?? '');
  const [warranty, setWarranty] = useState(restoredDraft?.warranty ?? defaultWarranty);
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
    const ids = restoredDraft?.selectedNicheIds;
    return Array.isArray(ids) && ids.length === 1 && typeof ids[0] === 'string' ? ids : [];
  });
  const [description, setDescription] = useState(restoredDraft?.description ?? '');
  const [stock, setStock] = useState(restoredDraft?.stock ?? '100');
  const [prepDays, setPrepDays] = useState(restoredDraft?.prepDays ?? '1');
  const [fulfillment, setFulfillment] = useState(restoredDraft?.fulfillment ?? 'warehouse');
  const [warehouseId, setWarehouseId] = useState(restoredDraft?.warehouseId ?? '');
  const warehousesResource = useSupplierResource(supplierApi.getOriginWarehouseOptions);
  const [productType, setProductType] = useState<'simple' | 'variable'>(restoredDraft?.productType === 'variable' ? 'variable' : 'simple');
  const [productSchema,setProductSchema]=useState<ProductSchema>(() => {
    const s = restoredDraft?.productSchema;
    return s && Array.isArray(s.attributes) ? s : {version:2,type:'simple',attributes:[]};
  });
  const [variants,setVariants]=useState<DraftProductSKU[]>(() => {
    const rows = restoredDraft?.variants;
    return Array.isArray(rows) && rows.length > 0 ? rows.map(normalizeDraftRow) : buildProductMatrix({version:2,type:'simple',attributes:[]},[]);
  });
  const initialStock = variants.reduce((total, row) => row.active && row.selected !== false ? total + (Number(row.stock) || 0) : total, 0);
  const warehouses = warehousesResource.error ? [] : warehousesResource.data ?? [];
  const defaultWarehouse = warehouses.find(warehouse => warehouse.isDefault) ?? (warehouses.length === 1 ? warehouses[0] : undefined);
  const selectedWarehouse = warehouseId ? warehouses.find(warehouse => warehouse.id === warehouseId) : initialStock > 0 ? defaultWarehouse : undefined;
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
    return Array.isArray(list) ? list.filter((u) => typeof u === 'string') : [];
  });
  const firstImage = images[0];
  const imageUploadGeneration = useRef(0);
  const [imageLink, setImageLink] = useState(restoredDraft?.imageLink ?? '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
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

  useEffect(() => {
    if (!category?.isLeaf || !category.slug) { setStep1Brands([]); setBrandsLoading(false); return; }
    let active = true;
    setBrandsLoading(true);
    catalogApi.getProductAttributes(category.slug).then((data) => { if (active) setStep1Brands(data.brands); }).catch(() => { if (active) setStep1Brands([]); }).finally(() => { if (active) setBrandsLoading(false); });
    return () => { active = false; };
  }, [category?.slug, category?.isLeaf]);

  const discardStoredDraft = useCallback(() => {
    pendingDraft.current = null;
    if (!draftKey) return;
    try { localStorage.removeItem(draftKey); } catch { /* storage unavailable */ }
  }, [draftKey]);
  const savePendingDraft = useCallback(() => {
    if (!draftKey || !pendingDraft.current) return;
    try { localStorage.setItem(draftKey, JSON.stringify(pendingDraft.current)); } catch { /* storage unavailable */ }
  }, [draftKey]);

  // Flush the latest change on navigation as well as during editing.
  useEffect(() => {
    const pristine = step === 1 && title === '' && brand === '' && !noBrand && category === null && description === '' && cost === '' && warranty === defaultWarranty && stock === '100' && prepDays === '1' && fulfillment === 'warehouse' && warehouseId === '' && productType === 'simple' && productSchema.attributes.length === 0 && variants.length === 1 && variants[0]?.cost === '' && variants[0]?.stock === '' && weightGrams === '' && lengthCm === '' && widthCm === '' && heightCm === '' && packLengthCm === '' && packWidthCm === '' && packHeightCm === '' && isOriginal && images.length === 0 && imageLink === '';
    if (pristine) {
      discardStoredDraft();
      return;
    }
    pendingDraft.current = { version: DRAFT_VERSION, savedAt: new Date().toISOString(), step, title, brand, noBrand, warranty, cost, category, selectedNicheIds, description, stock, prepDays, fulfillment, warehouseId, productType, productSchema, variants, weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm, isOriginal, images, imageLink };
    const timer = window.setTimeout(savePendingDraft, 500);
    return () => clearTimeout(timer);
  }, [step, title, brand, noBrand, warranty, cost, category, selectedNicheIds, description, stock, prepDays, fulfillment, warehouseId, productType, productSchema, variants, weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm, isOriginal, images, imageLink, discardStoredDraft, savePendingDraft]);

  useEffect(() => {
    window.addEventListener('pagehide', savePendingDraft);
    return () => {
      window.removeEventListener('pagehide', savePendingDraft);
      savePendingDraft();
    };
  }, [savePendingDraft]);

  // Niche filter is data-driven: each niche carries its own categorySlug
  // in the DB. Show only the niches of the top category; when none match,
  // show all, with the note below.
  const topSlug = category?.path[0]?.slug ?? category?.slug ?? '';
  const pathTitles = category?.path.map((p) => p.title) ?? [];
  const nichesForTop = topSlug ? allNiches.filter((n) => n.categorySlug === topSlug) : [];
  const visibleNiches = nichesForTop.length > 0 ? nichesForTop : allNiches;
  const showNoMappingNote = !!topSlug && allNiches.length > 0 && nichesForTop.length === 0;
  const hasValidNiche = !nichesResource.loading && selectedNicheIds.length === 1 && visibleNiches.some(n => n.id === selectedNicheIds[0]);

  // A hand-picked niche is never auto-overridden; a restored draft counts
  // as hand-picked. When the category changes and the pick was auto (or is
  // no longer visible), re-pick the best-scoring visible niche.
  const [nicheManual, setNicheManual] = useState(() => {
    const ids = restoredDraft?.selectedNicheIds;
    return Array.isArray(ids) && ids.length > 0;
  });

  useEffect(() => {
    if (visibleNiches.length === 0 || !topSlug) return;
    const current = selectedNicheIds[0];
    if (nicheManual && current && visibleNiches.some((n) => n.id === current)) return;
    const best = pickNicheForCategory(pathTitles, visibleNiches);
    const next = best?.id ?? visibleNiches[0].id;
    if (next !== current) {
      setSelectedNicheIds([next]);
      setNicheManual(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topSlug, allNiches.length]);

  const toggleNiche = (id: string) => {
    setNicheManual(true);
    setSelectedNicheIds([id]);
  };

  const formId = useId();
  const fieldId = (field: string) => `${formId}-${field}`;
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const focusStepHeading = useRef(false);
  useEffect(() => {
    if (!focusStepHeading.current) return;
    focusStepHeading.current = false;
    stepHeading.current?.focus();
  }, [step]);
  const changeStep = (next: WizardStep) => {
    if (next === step) return;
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
  const fieldError = (field: string) => fieldErrors[field] ? <p id={fieldId(`error-${field}`)} role="alert" className="mt-1 text-xs text-rose-700">{fieldErrors[field]}</p> : null;
  const invalidClass = (field: string) => fieldErrors[field] ? ' border-rose-400' : '';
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
  const goNext = () => {
    if (step === 1) {
      const errs = validateProposeStep1({ title, brand, noBrand, category, description, selectedNicheIds, nichesReady: visibleNiches.length > 0 });
      if (errs.length > 0) { applyFieldErrors(errs); return; }
      if (!requireNiche()) return;
      changeStep(2);
      return;
    }
    if (step === 2) {
      const measurements = validateProposeStep3({ weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm }).filter(item => item.field === 'weightDims');
      if (measurements.length) { applyFieldErrors(measurements); return; }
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
      const errs = validateProposeStep3({ weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm });
      if (errs.length > 0) {
        if (errs[0].field === 'weightDims') changeStep(2);
        applyFieldErrors(errs);
        return;
      }
      if (!requireWarehouse()) return;
      changeStep(4);
    }
  };
  const clearDraft = () => {
    setConfirmDiscard(false);
    imageUploadGeneration.current++;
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
    setImageLink('');
    setSelectedNicheIds(visibleNiches.length > 0 ? [visibleNiches[0].id] : []);
    setNicheManual(false);
    categoryRef.current = null;
    autoSlugRef.current = null;
    dismissedAutoRef.current = null;
    setAutoAppliedSlug(null);
    setSuggestions(null);
  };

  const uploadImages = async (files: File[]) => {
    if (images.length + files.length > 8) {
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
    setUploading(true);
    try {
      const uploaded: string[] = [];
      for (const file of files) {
        const form = new FormData();
        form.append('image', file);
        const res = await fetch(`${getApiBase()}/upload/product-image`, {
          method: 'POST',
          headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {},
          body: form,
          signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error((data as { error?: string }).error || 'خطا در آپلود تصویر');
        }
        const data = await res.json();
        if (data.success && data.imageUrl) uploaded.push(data.imageUrl);
        else throw new Error((data as { error?: string }).error || 'خطا در آپلود تصویر');
      }
      if (generation !== imageUploadGeneration.current) return;
      setImages(current => [...current, ...uploaded]);
      success(`${toPersianDigits(uploaded.length)} تصویر با موفقیت بارگذاری شد.`);
    } catch (cause: unknown) {
      const name = (cause as { name?: string })?.name;
      error(name === 'AbortError' ? 'آپلود بیش از حد طول کشید. لطفاً دوباره تلاش کنید.' : cause instanceof Error ? cause.message : 'خطا در برقراری ارتباط با سرور آپلود.');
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
    if (saving || uploading) return;
    if (!title.trim()) { error('لطفاً نام کالا را وارد کنید.'); return; }
    if (brand.trim().length > 100) { error('نام برند نمی‌تواند بیشتر از ۱۰۰ نویسه باشد.'); return; }
    if (!category || category.isLeaf === false) { error('دسته‌بندی کالا را انتخاب کنید.'); return; }
    if (Array.from(description.trim()).length < 30) { error('توضیحات محصول باید حداقل ۳۰ نویسه باشد.'); return; }
    if (!noBrand && !brand.trim()) { error('برند کالا را وارد کنید یا گزینه «بدون برند» را انتخاب کنید.'); return; }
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
      applyFieldErrors(validateProposeStep3({ weightGrams, lengthCm, widthCm, heightCm, packLengthCm, packWidthCm, packHeightCm }).filter(item => item.field === 'weightDims'));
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
      barcode: '',
      warranty,
      imageUrl: images[0] || imageLink.trim() || '',
      imageUrls: images.length > 0 ? images : imageLink.trim() ? [imageLink.trim()] : [],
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
      preparationDays: Number(prepDays) || 1,
      isOriginal,
    };
    setSaving(true);
    try {
      await supplierApi.proposeProduct(payload);
      setChallenge(null);
      setChallengeProposal(null);
      success(`کالای «${title}» برای بررسی مدیر فرستاده شد.`);
      setTitle('');
      setBrand('');
      setNoBrand(false);
      setCost('');
      setWarranty(defaultWarranty);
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
      setImageLink('');
      setSelectedNicheIds(visibleNiches.length > 0 ? [visibleNiches[0].id] : []);
      setNicheManual(false);
      discardStoredDraft();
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
        error(cause instanceof Error ? cause.message : 'ثبت پیشنهاد انجام نشد.');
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
    try {
      await supplierApi.requestWarranty({ name: warrantyRequestName.trim(), description: description.trim(), images: [firstImage] });
      success('درخواست گارانتی برای بررسی مدیر ثبت شد.');
      setRequestingWarranty(false);
      setWarranty(warrantyRequestName.trim());
      setWarrantyRequestName('');
    } catch (cause: unknown) {
      error(cause instanceof Error ? cause.message : 'ثبت درخواست گارانتی انجام نشد.');
    }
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

  const inputClass = 'w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand';
  const labelClass = 'mb-1.5 block text-sm font-semibold text-slate-700';
  const focusClass = 'focus-visible:ring-2 focus-visible:ring-brand';

  // ---- Step 4 review summary (read-only) ----
  const nicheTitle = allNiches.find((n) => n.id === selectedNicheIds[0])?.title ?? selectedNicheIds[0] ?? '—';
  const reviewVariantCount = variants.filter((v) => v.selected !== false).length;
  const reviewActiveCosts = variants.filter((v) => v.active && v.selected !== false).map((v) => Number(v.cost)).filter((n) => Number.isSafeInteger(n) && n > 0);
  const reviewMinCost = reviewActiveCosts.length > 0 ? Math.min(...reviewActiveCosts) : null;
  const descChars = Array.from(description.trim());
  const descPreview = descChars.slice(0, 120).join('') + (descChars.length > 120 ? '…' : '');
  const reviewRow = (label: string, value: React.ReactNode, editStep: WizardStep) => (
    <div className="flex items-start justify-between gap-2 text-xs">
      <span className="text-slate-500 shrink-0">{label}</span>
      <span className="text-slate-800 flex-1 text-left break-words">{value}</span>
      {editStep !== step && <button type="button" aria-label={`ویرایش ${label}`} onClick={() => changeStep(editStep)} className={`min-h-9 shrink-0 rounded-lg px-2 font-bold text-brand-deep ${focusClass}`}>ویرایش</button>}
    </div>
  );

  return (
    <>
      {confirmDiscard && <SupplierDialog titleId={fieldId('discard-title')} descriptionId={fieldId('discard-description')} onDismiss={() => setConfirmDiscard(false)}>
        <h3 id={fieldId('discard-title')} className="text-base font-extrabold text-slate-900">پیش‌نویس پاک شود؟</h3>
        <p id={fieldId('discard-description')} className="mt-2 text-sm leading-7 text-slate-700">اطلاعات و تصاویر این پیش‌نویس از فرم حذف می‌شود.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" autoFocus onClick={() => setConfirmDiscard(false)} className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-brand">ادامهٔ ویرایش</button>
          <button type="button" onClick={clearDraft} className="min-h-11 rounded-xl bg-rose-700 px-3 text-sm font-bold text-white hover:bg-rose-800 focus-visible:ring-2 focus-visible:ring-rose-700">پاک کردن پیش‌نویس</button>
        </div>
      </SupplierDialog>}
      {challenge && (
        <div className="bg-white rounded-2xl p-3.5 border shadow-sm space-y-3" style={{ borderColor: '#5d44f8' }}>
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: '#5d44f8' }} strokeWidth={1.5} />
            <div className="space-y-1">
              <h4 className="text-xs font-bold text-slate-800">این کالا قبلاً توسط تأمین‌کننده دیگری ثبت شده است</h4>
              <p className="text-[11px] leading-5 text-slate-500">{challenge.message}</p>
              <p className="text-[11px] leading-5 text-slate-500">اگر فکر می‌کنی می‌توانی همین کالا را عرضه کنی، درخواست چالش ثبت کن تا کارشناس بررسی کند. ثبت درخواست به‌معنای تأیید نیست؛ نتیجهٔ بررسی در بخش «درخواست‌های من» همین صفحه نمایش داده می‌شود.</p>
              {challenge.publicProductId && (
                <a href={`/product/${encodeURIComponent(challenge.publicProductId)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-bold hover:underline" style={{ color: '#5d44f8' }}>
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>مشاهده صفحه عمومی این کالا</span>
                </a>
              )}
            </div>
          </div>
          <div role="group" aria-label="نوع درخواست بررسی کالا" className="grid gap-2 sm:grid-cols-2">
            <button type="button" aria-pressed={challengeBranch === 'same_variant'} onClick={() => setChallengeBranch('same_variant')} className={`min-h-11 rounded-xl border px-3 text-sm font-bold ${focusClass} ${challengeBranch === 'same_variant' ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>همین تنوع با قیمت کمتر</button>
            <button type="button" aria-pressed={challengeBranch === 'new_variants'} onClick={() => setChallengeBranch('new_variants')} className={`min-h-11 rounded-xl border px-3 text-sm font-bold ${focusClass} ${challengeBranch === 'new_variants' ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>تنوع تازه برای همین کالا</button>
          </div>
          {challengeBranch === 'same_variant' ? (
            <div className="grid grid-cols-2 gap-2">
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
            <label htmlFor={fieldId('challenge-price')} className={labelClass}>قیمت پیشنهادی تو (تومان)</label>
            <input id={fieldId('challenge-price')} type="text" inputMode="numeric" value={formatSep(challengePrice)} onChange={(e) => setChallengePrice(parseSep(e.target.value))} placeholder="قیمت عمده پیشنهادی" className={inputClass} />
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={challengeSaving} onClick={submitChallenge} className="flex-1 min-h-[44px] rounded-xl text-white text-xs font-bold disabled:opacity-50" style={{ backgroundColor: '#5d44f8' }}>{challengeSaving ? 'در حال ثبت…' : 'ثبت درخواست چالش برای بررسی کارشناس'}</button>
            <button type="button" onClick={() => setChallenge(null)} className="min-h-[44px] px-3 rounded-xl bg-slate-100 text-slate-600 text-xs font-bold">انصراف</button>
          </div>
        </div>
      )}
    <div className="space-y-5 rounded-2xl border border-brand-border bg-white p-4 shadow-sm sm:p-5">
      <div className="space-y-4 border-b border-slate-100 pb-4">
        <ol aria-label="مراحل پیشنهاد کالا" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {STEP_LABELS.map((label, index) => {
            const position = (index + 1) as WizardStep;
            const current = position === step;
            const itemClass = 'flex min-h-11 w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-start text-xs leading-5';
            const content = <><span aria-hidden="true" className="font-extrabold tabular-nums">{toPersianDigits(position)}</span><span>{label}</span></>;
            return <li key={label} aria-current={current ? 'step' : undefined} className="min-w-0">
              {position < step ? (
                <button type="button" aria-label={`بازگشت به مرحلهٔ ${label}`} onClick={() => changeStep(position)} className={`${itemClass} font-bold text-brand-deep hover:bg-brand-soft ${focusClass}`}>{content}</button>
              ) : <span className={`${itemClass} ${current ? 'bg-brand-soft font-extrabold text-brand-deep' : 'bg-slate-50 text-slate-600'}`}>{content}</span>}
            </li>;
          })}
        </ol>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-slate-500">مرحلهٔ {toPersianDigits(step)} از ۴</p>
            <h3 ref={stepHeading} tabIndex={-1} className={`w-fit scroll-mt-24 rounded-sm text-lg font-extrabold text-slate-900 ${focusClass}`}>{STEP_LABELS[step - 1]}</h3>
          </div>
          <button type="button" aria-haspopup="dialog" onClick={() => setConfirmDiscard(true)} className="min-h-11 rounded-lg px-2 text-xs font-bold text-rose-700 hover:bg-rose-50 focus-visible:ring-2 focus-visible:ring-rose-700">پاک کردن پیش‌نویس</button>
        </div>
      </div>

      {step === 1 && (
        <div className="space-y-3">
          <div>
            <label htmlFor={fieldId('title')} className={labelClass}>نام کالا</label>
            <input id={fieldId('title')} ref={refFor('title')} type="text" placeholder="مثال: ساعت هوشمند اولترا ۴…" value={title} onChange={(e) => { const nextTitle = e.target.value; setTitle(nextTitle); clearFieldError('title'); if (dismissedAutoRef.current && dismissedAutoRef.current.title !== nextTitle) dismissedAutoRef.current = null; }} className={inputClass + invalidClass('title')} {...invalidProps('title')} />
            {fieldError('title')}
            {suggestions?.verdict === 'chips' && suggestions.top.length > 0 && (
              <div className="mt-1.5">
                <p className="text-[10px] text-slate-600 mb-1">دستهٔ پیشنهادی:</p>
                <div className="flex flex-wrap gap-1.5">
                  {suggestions.top.map((suggestion) => (
                    <button key={suggestion.slug} type="button" onClick={() => applySuggestionChip(suggestion)} className="px-2 py-1 rounded-lg text-[10px] font-bold bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100">
                      {suggestion.pathDisplay}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <div>
              <p id={fieldId('category-label')} className={labelClass}>دسته‌بندی کالا</p>
              <div ref={refFor('category')} tabIndex={-1} role="group" aria-labelledby={fieldId('category-label')} {...invalidProps('category')} className={focusClass}>
                <SupplierCategoryPicker value={category} reloadSignal={categoryReloadSignal} onCategoriesLoaded={setPickerCategories} onSelect={(cat) => { categoryRef.current = cat; autoSlugRef.current = null; setAutoAppliedSlug(null); setCategory(cat); setBrand(''); clearFieldError('category'); clearFieldError('brand'); }} />
              </div>
              {autoHintVisible && category && (
                <p className="text-[11px] leading-5 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-2.5 py-1.5 mt-1.5 flex items-center justify-between gap-2">
                  <span>دستهٔ پیشنهادی بر اساس نام کالا: {category.pathDisplay} — اگر درست نیست، عوضش کن.</span>
                  <button type="button" onClick={clearAutoSuggestion} className="shrink-0 font-bold underline">حذف</button>
                </p>
              )}
              {fieldError('category')}
            </div>
            <div>
              <label htmlFor={fieldId('brand')} className={labelClass}>برند محصول</label>
              <select id={fieldId('brand')} ref={refFor('brand')} aria-label="برند محصول" disabled={brandsLoading || noBrand || !category?.isLeaf} value={brand} onChange={(e) => { setBrand(e.target.value); setNoBrand(false); clearFieldError('brand'); }} className={inputClass + invalidClass('brand')} {...invalidProps('brand')}>
                <option value="">انتخاب برند همین دسته</option>
                {step1Brands.map((b) => <option key={b.id} value={b.titleFa}>{b.titleFa}{b.titleEn && b.titleEn !== b.titleFa ? ` (${b.titleEn})` : ''}</option>)}
              </select>
              {fieldError('brand')}
              <label className="mt-1.5 flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={noBrand} onChange={(e) => { setNoBrand(e.target.checked); clearFieldError('brand'); }} />بدون برند</label>
            </div>
            <fieldset>
              <legend className={labelClass}>موضوع کالا (نیچ)</legend>
              <p className="mb-2 text-xs leading-5 text-slate-600">یک موضوع انتخاب کن تا فروشگاه‌ها بتوانند کالا را پیدا کنند.</p>
              {nichesResource.loading ? <p role="status" className="text-xs text-slate-600">در حال دریافت موضوع‌های کالا…</p>
                : allNiches.length === 0 && <div role="alert" className="space-y-2 rounded-xl bg-rose-50 p-3 text-xs text-rose-800">
                  <p>{nichesResource.error ? 'دریافت موضوع‌های کالا انجام نشد.' : 'هنوز موضوعی برای ثبت کالا در دسترس نیست.'}</p>
                  <button type="button" onClick={() => { clearFieldError('niche'); void nichesResource.reload(); }} className="min-h-11 rounded-lg bg-white px-3 font-bold focus-visible:ring-2 focus-visible:ring-brand">دریافت دوبارهٔ موضوع‌ها</button>
                </div>}
              {showNoMappingNote && (
                <p className="text-[10px] leading-5 bg-slate-50 border border-slate-200 text-slate-500 rounded-xl px-2.5 py-2 mb-1.5">برای این دسته نیچ تخصصی ثبت نشده است؛ همهٔ موضوع‌ها نمایش داده می‌شوند — یکی را انتخاب کن.</p>
              )}
              <div ref={refFor('niche')} tabIndex={-1} {...invalidProps('niche')} className={`flex flex-wrap gap-1.5 ${focusClass}`}>
                {visibleNiches.map((niche) => {
                  const isSelected = selectedNicheIds.includes(niche.id);
                  return (
                    <label key={niche.id} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-xs font-bold focus-within:ring-2 focus-within:ring-brand ${isSelected ? 'bg-brand-deep text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                      <input type="radio" name={fieldId('niche')} value={niche.id} checked={isSelected} className="sr-only" onChange={() => { toggleNiche(niche.id); clearFieldError('niche'); }} />
                      {niche.title}
                    </label>
                  );
                })}
              </div>
              {fieldError('niche')}
            </fieldset>
          </div>
          <div className="pt-2 border-t border-slate-100">
            <label htmlFor={fieldId('description')} className={labelClass}>توضیحات کامل محصول</label>
            <textarea id={fieldId('description')} ref={refFor('description')} value={description} onChange={(e) => { setDescription(e.target.value); clearFieldError('description'); }} placeholder="ویژگی‌ها، کاربردها و مزایای کالا" rows={3} className={inputClass + invalidClass('description')} aria-describedby={fieldId('description-help')} {...invalidProps('description')} />
            {fieldError('description')}
            <p id={fieldId('description-help')} className="mt-1 text-xs text-slate-600">{toPersianDigits(Array.from(description.trim()).length)} نویسه وارد شده. حداقل ۳۰ نویسه لازم است.</p>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <fieldset className="rounded-xl border p-3 space-y-2">
            <legend className="text-xs font-bold">نوع محصول</legend>
            <label className="inline-flex items-center gap-2 ml-4 text-xs"><input type="radio" name="productType" checked={productType === 'simple'} onChange={() => setProductType('simple')} />محصول تکی — یک قیمت و موجودی</label>
            <label className="inline-flex items-center gap-2 text-xs"><input type="radio" name="productType" checked={productType === 'variable'} onChange={() => setProductType('variable')} />محصول متغیر — قیمت و موجودی برای هر تنوع</label>
          </fieldset>
          <fieldset className="space-y-2 border-t border-slate-100 pt-3">
            <legend className="pe-2 text-sm font-extrabold text-slate-800">وزن و ابعاد مشترک کالا</legend>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label htmlFor={fieldId('weight')} className={labelClass}>وزن (گرم)</label>
                <input id={fieldId('weight')} ref={refFor('weightDims')} type="text" inputMode="numeric" value={formatPositiveIntegerInput(weightGrams)} onChange={(e) => { setWeightGrams(e.target.value); clearFieldError('weightDims'); }} placeholder="۱٬۲۰۰" className={inputClass + invalidClass('weightDims')} {...invalidProps('weightDims')} />
              </div>
              <div>
                <label htmlFor={fieldId('length')} className={labelClass}>طول (سانتی‌متر)</label>
                <input id={fieldId('length')} type="text" inputMode="numeric" value={formatPositiveIntegerInput(lengthCm)} onChange={(e) => { setLengthCm(e.target.value); clearFieldError('weightDims'); }} placeholder="۴۰" className={inputClass + invalidClass('weightDims')} {...invalidProps('weightDims')} />
              </div>
              <div>
                <label htmlFor={fieldId('width')} className={labelClass}>عرض (سانتی‌متر)</label>
                <input id={fieldId('width')} type="text" inputMode="numeric" value={formatPositiveIntegerInput(widthCm)} onChange={(e) => { setWidthCm(e.target.value); clearFieldError('weightDims'); }} placeholder="۳۰" className={inputClass + invalidClass('weightDims')} {...invalidProps('weightDims')} />
              </div>
              <div>
                <label htmlFor={fieldId('height')} className={labelClass}>ارتفاع (سانتی‌متر)</label>
                <input id={fieldId('height')} type="text" inputMode="numeric" value={formatPositiveIntegerInput(heightCm)} onChange={(e) => { setHeightCm(e.target.value); clearFieldError('weightDims'); }} placeholder="۲۰" className={inputClass + invalidClass('weightDims')} {...invalidProps('weightDims')} />
              </div>
            </div>
            {fieldError('weightDims')}
            <p className="text-xs leading-6 text-slate-600">این مقادیر برای همهٔ تنوع‌ها استفاده می‌شوند. اگر تنوعی اندازه یا وزن متفاوتی دارد، فقط همان مورد را در جدول تنوع‌ها وارد کنید.</p>
          </fieldset>
          {step2Error && <p ref={step2AlertRef} role="alert" className="text-[11px] leading-5 text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-2">{step2Error}</p>}
          <SupplierProductDefinitionEditor categorySlug={category?.isLeaf===false?null:category?.slug??null} productType={productType} schema={productSchema} onSchema={(s) => { setProductSchema(s); setStep2Error(null); }} rows={variants} onRows={(r) => { setVariants(r); setStep2Error(null); }} brand={brand} noBrand={noBrand} onBrand={value=>{setBrand(value);setNoBrand(false)}} onNoBrand={setNoBrand} sessionToken={sessionToken} hideBrand />
        </div>
      )}

      {step === 3 && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor={fieldId('warranty')} className={labelClass}>شرایط گارانتی</label>
              <select id={fieldId('warranty')} value={warranty} onChange={(e) => { if (e.target.value !== '__request__') setWarranty(e.target.value); else setRequestingWarranty(true); }} className={inputClass}>
                <option value={warranty}>{warranty}</option>
                {warranties.map((w) => <option key={w.id} value={w.name}>{w.name}</option>)}
                <option value="__request__">گارانتی من در لیست نیست</option>
              </select>
            </div>
            <div>
              <label htmlFor={fieldId('prep-days')} className={labelClass}>آماده‌سازی (روز)</label>
              <input id={fieldId('prep-days')} type="text" inputMode="numeric" value={formatSep(prepDays)} onChange={(e) => setPrepDays(parseSep(e.target.value))} placeholder="۱" className={inputClass} />
            </div>
            <div>
              <label htmlFor={fieldId('fulfillment')} className={labelClass}>روش ارسال</label>
              <select id={fieldId('fulfillment')} value={fulfillment} onChange={(e) => setFulfillment(e.target.value)} className={inputClass}>
                <option value="warehouse">ارسال از انبار مرکزی</option>
                <option value="supplier_direct">ارسال مستقیم از من</option>
              </select>
            </div>
          </div>
          <div className={`space-y-1.5 ${focusClass}`} ref={refFor('origin')} tabIndex={-1}>
            {(warehouses.length > 0 || warehouseId) && (
              <>
                <label htmlFor={fieldId('origin')} className={labelClass}>انبار مبدأ موجودی</label>
                <select id={fieldId('origin')} value={selectedWarehouse?.id ?? warehouseId} onChange={(e) => { setWarehouseId(e.target.value); clearFieldError('origin'); }} className={inputClass} {...invalidProps('origin')}>
                  <option value="">{initialStock > 0 ? 'تعیین مبدأ هنگام انتشار' : 'بدون تعیین مبدأ'}</option>
                  {warehouseId && !selectedWarehouse && <option value={warehouseId}>انبار انتخاب‌شده در دسترس نیست</option>}
                  {warehouses.map(w => (
                  <option key={w.id} value={w.id}>{w.name} — {w.cityName}{w.isDefault ? ' (پیش‌فرض)' : ''}</option>
                  ))}
                </select>
                <p className="text-xs leading-5 text-slate-600">انبار مبدأ، محل نگهداری موجودی اولیهٔ کالا است.</p>
              </>
            )}
            <SupplierResourceState loading={warehousesResource.loading} error={warehousesResource.error} retry={() => { clearFieldError('origin'); void warehousesResource.reload(); }} />
            {!warehousesResource.loading && !warehousesResource.error && warehouses.length === 0 && initialStock > 0 && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-950">
                {!fieldErrors.origin && <p>برای ثبت موجودی اولیه، یک انبار مبدأ فعال لازم است.</p>}
                {onOpenWarehouses
                  ? <button type="button" onClick={onOpenWarehouses} className={`min-h-11 rounded-lg bg-white px-3 font-bold ${focusClass}`}>رفتن به انبارهای من</button>
                  : <p>از مدیر حساب بخواه انبار مبدأ را ثبت کند.</p>}
              </div>
            )}
            {fieldError('origin')}
          </div>
          <details open={Boolean(packLengthCm || packWidthCm || packHeightCm)} className="rounded-xl border border-slate-200 px-3">
            <summary className={`min-h-11 cursor-pointer rounded-lg py-3 text-sm font-bold text-slate-700 ${focusClass}`}>ابعاد بسته‌بندی (اختیاری)</summary>
            <div className="grid gap-2 pb-2 sm:grid-cols-3">
              <div>
                <label htmlFor={fieldId('pack-length')} className={labelClass}>طول بسته (سانتی‌متر)</label>
                <input id={fieldId('pack-length')} ref={refFor('packaging')} type="text" inputMode="numeric" value={formatPositiveIntegerInput(packLengthCm)} onChange={(e) => { setPackLengthCm(e.target.value); clearFieldError('packaging'); }} placeholder="۴۵" className={inputClass + invalidClass('packaging')} {...invalidProps('packaging')} />
              </div>
              <div>
                <label htmlFor={fieldId('pack-width')} className={labelClass}>عرض بسته (سانتی‌متر)</label>
                <input id={fieldId('pack-width')} type="text" inputMode="numeric" value={formatPositiveIntegerInput(packWidthCm)} onChange={(e) => { setPackWidthCm(e.target.value); clearFieldError('packaging'); }} placeholder="۳۵" className={inputClass + invalidClass('packaging')} {...invalidProps('packaging')} />
              </div>
              <div>
                <label htmlFor={fieldId('pack-height')} className={labelClass}>ارتفاع بسته (سانتی‌متر)</label>
                <input id={fieldId('pack-height')} type="text" inputMode="numeric" value={formatPositiveIntegerInput(packHeightCm)} onChange={(e) => { setPackHeightCm(e.target.value); clearFieldError('packaging'); }} placeholder="۲۵" className={inputClass + invalidClass('packaging')} {...invalidProps('packaging')} />
              </div>
            </div>
            {fieldError('packaging')}
            <p className="pb-3 text-xs leading-6 text-slate-600">اگر بسته‌بندی ثابتی داری، اندازه‌اش را برای محاسبه هزینه پست وارد کن.</p>
          </details>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <input type="checkbox" id={fieldId('original')} checked={isOriginal} onChange={(e) => setIsOriginal(e.target.checked)} className="size-4 rounded accent-brand-deep" />
            <label htmlFor={fieldId('original')} className="flex-1 cursor-pointer text-sm font-bold text-slate-700">
              این محصول اصل و اورجینال است
              <span className="block text-slate-500 font-normal mt-0.5">(در غیر این صورت برچسب &quot;غیر اصل&quot; روی کارت محصول نمایش داده می‌شود)</span>
            </label>
          </div>
          <div className="space-y-2 border-t border-slate-100 pt-4">
            <h4 className="text-sm font-extrabold text-slate-800">تصاویر محصول</h4>
            {uploading && (
              <div role="status" className="flex items-center justify-center gap-2 rounded-xl border border-brand-border bg-brand-soft p-3">
                <div aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-brand-deep border-t-transparent motion-safe:animate-spin" />
                <span className="text-xs font-bold text-brand-deep">در حال آپلود تصویر در سرور…</span>
              </div>
            )}
            {images.length > 0 ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {images.map((src, i) => (
                    <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-white group">
                      {src ? (
                        <img src={src} alt={`تصویر ${i + 1}`} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-slate-50">
                          <ImagePlus className="w-6 h-6 text-slate-300"  strokeWidth={1.5}/>
                        </div>
                      )}
                      {i === 0 && (
                        <span className="absolute top-1 right-1 bg-amber-400 text-amber-950 text-[8px] font-bold px-1.5 py-0.5 rounded-full">شاخص</span>
                      )}
                      {i > 0 && (
                        <button type="button" onClick={() => setImages(current => {
                          const selected = current[i];
                          return selected ? [selected, ...current.filter((_, index) => index !== i)] : current;
                        })} aria-label={`انتخاب تصویر ${toPersianDigits(i + 1)} به‌عنوان شاخص`}
                          className="absolute inset-x-1 bottom-1 min-h-8 rounded-lg bg-white/95 px-1 text-[10px] font-bold text-brand-deep shadow-sm focus-visible:ring-2 focus-visible:ring-brand">
                          شاخص شود
                        </button>
                      )}
                      <button type="button" onClick={() => removeImage(i)} className="absolute top-1 left-1 p-2 min-h-[32px] min-w-[32px] rounded-lg bg-rose-500 text-white" title="حذف" aria-label={`حذف تصویر ${toPersianDigits(i + 1)}`}>
                        <Trash2 className="w-4 h-4"  strokeWidth={1.5}/>
                      </button>
                    </div>
                  ))}
                  {images.length < 8 && (
                    <label htmlFor="product-image-input" className={`flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-brand-border bg-brand-soft/40 text-brand-deep transition-colors hover:border-brand-deep focus-within:ring-2 focus-within:ring-brand ${uploading ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                      <ImagePlus className="w-5 h-5"  strokeWidth={1.5}/>
                      <span className="text-xs font-bold">افزودن</span>
                      <input id="product-image-input" aria-label="افزودن تصاویر محصول" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={uploading} onChange={onFiles} className="sr-only" />
                    </label>
                  )}
                </div>
                <p className="text-[10px] text-slate-400">{toPersianDigits(images.length)} تصویر بارگذاری شد • برای تغییر تصویر شاخص، روی «شاخص شود» بزنید.</p>
                {images.length === 1 && (
                  <p className="text-[10px] leading-5 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-2.5 py-2">گالری این کالا فعلاً تک‌تصویری است؛ چند زاویه و نمای نزدیک اضافه کنید تا خریدار بهتر ببیند.</p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <label htmlFor="product-image-input" className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 p-4 text-center transition-colors hover:border-brand focus-within:ring-2 focus-within:ring-brand ${uploading ? 'opacity-50 pointer-events-none cursor-not-allowed' : 'cursor-pointer'}`}>
                  <div className="flex items-center gap-2 text-brand-deep font-bold text-xs mb-1">
                    <ImagePlus className="w-4 h-4"  strokeWidth={1.5}/>
                    <span>انتخاب تصاویر محصول از دستگاه</span>
                  </div>
                  <span className="text-xs text-slate-600">تا ۸ تصویر JPG، PNG یا WEBP، هرکدام حداکثر ۲ مگابایت</span>
                  <input id="product-image-input" aria-label="انتخاب تصاویر محصول از دستگاه" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={uploading} onChange={onFiles} className="sr-only" />
                </label>
                <details open={Boolean(imageLink)} className="rounded-xl border border-slate-200 px-3">
                  <summary className={`min-h-11 cursor-pointer rounded-lg py-3 text-sm font-bold text-slate-700 ${focusClass}`}>استفاده از لینک تصویر</summary>
                  <input aria-label="نشانی اینترنتی تصویر محصول" type="url" value={imageLink} onChange={(e) => setImageLink(e.target.value)} placeholder="https://…" className={`${inputClass} mb-3 font-mono`} dir="ltr" />
                </details>
              </div>
            )}
          </div>
          <div className="divide-y divide-slate-100 border-t border-slate-100 pt-4 [&>div]:min-h-10 [&>div]:items-center">
            <h4 className="pb-2 text-sm font-extrabold text-slate-800">بازبینی پیشنهاد</h4>
            {reviewRow('نام کالا', title.trim() || '—', 1)}
            {reviewRow('دسته‌بندی', category?.pathDisplay ?? '—', 1)}
            {reviewRow('برند', noBrand ? 'بدون برند' : brand.trim() || '—', 1)}
            {reviewRow('توضیحات', descPreview || '—', 1)}
            {reviewRow('موضوع (نیچ)', nicheTitle, 1)}
            {reviewRow('تنوع‌ها', `${toPersianDigits(reviewVariantCount)} تنوع • ${toPersianDigits(initialStock)} موجودی • ${reviewMinCost !== null ? `${toPersianDigits(reviewMinCost)} تومان` : '—'}`, 2)}
            {reviewRow('گارانتی', warranty, 3)}
            {reviewRow('آماده‌سازی', `${formatSep(prepDays) || '۱'} روز`, 3)}
            {reviewRow('روش ارسال', fulfillment === 'supplier_direct' ? 'ارسال مستقیم از تأمین‌کننده' : 'ارسال از انبار مرکزی', 3)}
            {(initialStock > 0 || selectedWarehouse) && reviewRow('انبار مبدأ موجودی', selectedWarehouse?.name ?? 'تعیین هنگام انتشار', 3)}
            {reviewRow('وزن و ابعاد', weightGrams ? `${formatSep(weightGrams)} گرم • ${formatSep(lengthCm)}×${formatSep(widthCm)}×${formatSep(heightCm)} سانتی‌متر` : '—', 2)}
            {reviewRow('بسته‌بندی', packLengthCm && packWidthCm && packHeightCm ? `${formatSep(packLengthCm)}×${formatSep(packWidthCm)}×${formatSep(packHeightCm)} سانتی‌متر` : '—', 3)}
            {reviewRow('اصل بودن', isOriginal ? 'اصل و اورجینال' : 'غیر اصل', 4)}
            {reviewRow('تصاویر', images.length > 0 ? (
              <span className="inline-flex items-center gap-2">
                <img src={images[0]} alt="تصویر شاخص" className="w-8 h-8 rounded-lg object-cover border border-slate-200" />
                <span>{toPersianDigits(images.length)} تصویر</span>
              </span>
            ) : (imageLink.trim() ? 'لینک تصویر اینترنتی' : '—'), 4)}
          </div>
        </div>
      )}

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t border-slate-200 bg-white px-4 pt-3 sm:-mx-5 sm:-mb-5 sm:px-5" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>
        <div className="flex gap-2">
          {step > 1 && (
            <button type="button" onClick={goBack} className={`min-h-11 rounded-xl bg-slate-100 px-4 text-sm font-bold text-slate-700 ${focusClass}`}>بازگشت</button>
          )}
          {step < 4 ? (
            <button type="button" onClick={goNext} disabled={saving || uploading} className={`min-h-11 flex-1 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white disabled:opacity-50 ${focusClass}`}>ادامه</button>
          ) : (
            <button type="button" onClick={submit} disabled={saving || uploading} className={`min-h-11 flex-1 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white disabled:opacity-50 ${focusClass}`}>{saving ? 'در حال ارسال…' : 'فرستادن برای بررسی مدیر'}</button>
          )}
        </div>
      </div>
      {requestingWarranty && (
        <SupplierDialog titleId={fieldId('warranty-dialog-title')} onDismiss={() => setRequestingWarranty(false)}>
          <div className="space-y-3">
            <h3 id={fieldId('warranty-dialog-title')} className="text-base font-bold">گارانتی من در لیست نیست</h3>
            <input aria-label="نام گارانتی جدید" value={warrantyRequestName} onChange={(e) => setWarrantyRequestName(e.target.value)} placeholder="نام گارانتی پیشنهادی" className="w-full rounded-xl border p-2 text-xs" />
            <p className="text-[11px] text-slate-500">توضیحات کامل محصول از فرم پیشنهاد استفاده می‌شود و حداقل ۳۰ کاراکتر لازم است. تصویر محصول نیز باید بارگذاری شده باشد.</p>
            <div className="flex gap-2">
              <button type="button" onClick={submitWarrantyRequest} className="flex-1 rounded-xl bg-brand-deep p-2 text-xs font-bold text-white">ارسال برای بررسی مدیر</button>
              <button type="button" onClick={() => setRequestingWarranty(false)} className="rounded-xl bg-slate-100 p-2 text-xs">انصراف</button>
            </div>
          </div>
        </SupplierDialog>
      )}
    </div>
    </>
  );
};
