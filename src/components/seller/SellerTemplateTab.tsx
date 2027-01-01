import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { storeApi, StoreTemplate, SellerStoreTemplate } from '../../services/storeApi';
import { catalogApi } from '../../services/catalogApi';
import { mapBackendProduct } from '../../context/ProductContext';
import { isKnownTemplateId, TEMPLATE_ACCENTS, resolveTemplateAccent } from '../storefront/templates/TemplateRegistry';
import {
  blueprintFor,
  MODERN_MOBILE_IMAGE, TECH_MOBILE_IMAGE,
  canonicalSectionKey,
  DEFAULT_TEMPLATE_SECTIONS,
  heroSlidesOf,
  resolveTemplateConfig,
  sectionKey,
  storefrontProducts,
} from '../storefront/templates/templateTypes';
import { groupProductsByCategory } from '../storefront/templates/StoreSections';
import { useContentPolicy } from '../../services/contentPolicy';
import { cleanTemplateCustom, invalidTemplateSection, isCategorySlug, MAX_TEMPLATE_ITEMS, SLIDE_INTERVALS, slideInterval, storeLogo } from '../storefront/templates/templateContent';
import { resolveStorefrontTarget, storefrontScope } from '../storefront/templates/templateDestinations';
import { DestinationField, ImageField, TextField, TemplateFieldContext, inputCls, labelCls, PREVIEW_NOTE, SECTION_HELP, type DestinationGroup } from './TemplateEditorFields';
import { HelpExplainer } from '../common/HelpExplainer';
import type {
  TemplateBanner,
  TemplateCategoryOverride,
  TemplateConfig,
  TemplateCustom,
  TemplateHeroSlide,
  TemplateSection,
} from '../storefront/templates/templateTypes';
import { TemplatePreviewEmulator } from './TemplatePreviewEmulator';
import { PanelTitle, PanelLoading, PanelAction, PanelEmpty } from '../common/MerchantUI';
import { merchantMedia } from '../common/merchantMedia';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, LayoutTemplate, Plus, Trash2 } from 'lucide-react';

// «ظاهر فروشگاه» — professional template editor. The seller edits a DRAFT
// config (sections order/visibility + every section's content) and sees it
// live in the device emulator; nothing reaches the storefront until
// «ذخیره و انتشار». The draft autosaves to localStorage per store+template
// and is restored on load; publishing clears it.

type CustomBag = TemplateCustom & Record<string, unknown>;
type SavedAppearance = TemplateConfig & { templateProfiles?: Record<string, TemplateConfig> };

const draftStorageKey = (slug: string, templateId: string) => `tpl-draft:${slug}:${templateId}`;
const activeDraftKey = (slug: string) => `tpl-active-draft:${slug}`;

function readActiveDraft(slug: string): string | null {
  try { return window.localStorage.getItem(activeDraftKey(slug)); } catch { return null; }
}

function readStoredDraft(slug: string, templateId: string): TemplateConfig | null {
  try {
    const raw = window.localStorage.getItem(draftStorageKey(slug, templateId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as TemplateConfig) : null;
  } catch {
    return null;
  }
}

function clearStoredDraft(slug: string, templateId: string) {
  try {
    window.localStorage.removeItem(draftStorageKey(slug, templateId));
    window.localStorage.removeItem(activeDraftKey(slug));
  } catch {
    // storage unavailable: the in-memory draft still works.
  }
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

// ---------------------------------------------------------------------------
// Small form primitives (module level so inputs never lose focus on render).
// ---------------------------------------------------------------------------

const NumberField: React.FC<{
  label: string;
  value: number | undefined;
  min?: number;
  max?: number;
  onChange: (value: number | undefined) => void;
}> = ({ label, value, min, max = 50, onChange }) => (
  <label className="block">
    <span className={labelCls}>{label}</span>
    <input
      type="number"
      value={typeof value === 'number' ? value : ''}
      min={min}
      max={max}
      dir="ltr"
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === '') {
          onChange(undefined);
          return;
        }
        const n = Number(raw);
        if (!Number.isFinite(n)) return;
        let next = Math.floor(n);
        if (typeof min === 'number') next = Math.max(min, next);
        if (typeof max === 'number') next = Math.min(max, next);
        onChange(next);
      }}
      className={inputCls}
    />
  </label>
);

export const Switch: React.FC<{
  checked: boolean;
  onChange: (value: boolean) => void;
  ariaLabel?: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={() => onChange(!checked)}
    className="seller-visible"
  >
    {checked ? 'روشن' : 'خاموش'}
  </button>
);

function ListEditor<T>(props: {
  items: T[];
  onChange: (items: T[], editedIndex: number) => void;
  newItem: () => T;
  addLabel: string;
  emptyText: string;
  itemName: string;
  renderFields: (item: T, update: (patch: Partial<T>) => void, index: number) => React.ReactNode;
}) {
  const { items, onChange, newItem, addLabel, emptyText, itemName, renderFields } = props;
  return (
    <div className="space-y-2">
      {items.length === 0 && (
        <p className="rounded-lg border border-dashed border-slate-200 bg-white p-3 text-xs leading-5 text-slate-500">
          {emptyText}
        </p>
      )}
      {items.map((item, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500">{itemName} {new Intl.NumberFormat('fa-IR').format(i + 1)}</span>
            <button
              type="button"
              aria-label={'حذف ' + itemName + ' ' + new Intl.NumberFormat('fa-IR').format(i + 1)}
              onClick={() => onChange(items.filter((_, j) => j !== i), i)}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.5} />
              حذف
            </button>
          </div>
          {renderFields(item, (patch) =>
            onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)), i), i,
          )}
        </div>
      ))}
      <button
        type="button"
        disabled={items.length >= MAX_TEMPLATE_ITEMS}
        onClick={() => onChange([...items, newItem()], items.length)}
        className="flex w-full items-center min-h-11 justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white py-2 text-xs font-bold text-brand-deep hover:bg-brand-soft disabled:opacity-50"
      >
        <Plus className="h-4 w-4" strokeWidth={1.5} />
        {items.length >= MAX_TEMPLATE_ITEMS ? 'حداکثر ۱۲ مورد' : addLabel}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------

export const SellerTemplateTab: React.FC = () => {
  const { currentStore, products, categories, toPersianDigits, patchStore } = useStore();
  const { slug, id: storeId } = currentStore;
  const { limits, faqItems } = useContentPolicy();
  const [uploading, setUploading] = useState(false);
  const [catalogComplete, setCatalogComplete] = useState(currentStore.ownerType !== 'dropshipper');
  const [templates, setTemplates] = useState<StoreTemplate[]>([]);
  const [savedRecord, setSavedRecord] = useState<SellerStoreTemplate | null>(null);
  const [savedConfig, setSavedConfig] = useState<SavedAppearance>({});
  const [selectedId, setSelectedId] = useState<string>('tpl-modern-1');
  const [draft, setDraft] = useState<TemplateConfig | null>(null);
  const [draftPersistence, setDraftPersistence] = useState<'local' | 'memory'>('local');
  const [dirty, setDirty] = useState<boolean>(false);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [publishing, setPublishing] = useState<boolean>(false);
  const [previewSlide, setPreviewSlide] = useState<{ index: number }>();
  const [activeSection, setActiveSection] = useState('');
  const [previewVisible, setPreviewVisible] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);
  const editorScrollTop = useRef(0);

  useEffect(() => {
    const node = previewRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setPreviewVisible(entry.intersectionRatio >= 0.35), { threshold: 0.35 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [loading]);

  const togglePreview = () => {
    if (previewVisible) {
      window.scrollTo({ top: editorScrollTop.current });
      return;
    }
    editorScrollTop.current = window.scrollY;
    previewRef.current?.scrollIntoView({ block: 'start' });
  };

  // Preview data mirrors SellerStorefrontView: a dropshipper's
  // emulator is fed the store-scoped list (this store's prices),
  // never the unscoped central catalogue; while the scoped fetch
  // is in flight the emulator receives an empty list instead of
  // central-priced stand-ins.
  const [scopedProducts, setScopedProducts] = useState<ReturnType<typeof mapBackendProduct>[] | null>(null);
  useEffect(() => {
    if (currentStore?.ownerType !== 'dropshipper' || !slug) {
      setScopedProducts(null);
      return;
    }
    setScopedProducts(null);
    setCatalogComplete(false);
    let cancelled = false;
    // PERF-01: the template preview renders the whole assortment,
    // so this admin surface walks all pages (bounded requests).
    // Public surfaces never do this.
    catalogApi
      .fetchAllProductPages({ storeSlug: slug })
      .then(({ items, complete }) => {
        if (cancelled) return;
        // M-1: a partial walk still previews the pages it loaded;
        // a failed walk leaves the emulator empty (null), never
        // central-priced stand-ins.
        if (items.length > 0) setScopedProducts(items.map(mapBackendProduct));
        else if (complete) setScopedProducts([]);
        else setScopedProducts(null);
        setCatalogComplete(complete);
        if (!complete) console.warn('Failed to walk all store-scoped product pages.');
      })
      .catch((err) => { if (!cancelled) { console.warn('Failed to fetch store-scoped products:', err); setScopedProducts(null); } });
    return () => { cancelled = true; };
  }, [currentStore?.ownerType, slug]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError(null);
    setNotice(null);
    setDraft(null);
    setDirty(false);
    void Promise.all([storeApi.getStoreTemplates(signal), storeApi.getSellerStoreTemplate(slug, signal)])
      .then(([{ templates: list }, saved]) => {
        if (signal.aborted) return;
        if (!Array.isArray(list) || saved?.storeId !== storeId || typeof saved.templateId !== 'string') {
          throw new Error('Invalid storefront appearance response');
        }
        const config = (saved.templateConfig ?? {}) as SavedAppearance;
        const available = list.filter(template => isKnownTemplateId(template?.id));
        const id = isKnownTemplateId(saved.templateId) ? saved.templateId : available[0]?.id;
        if (!id) throw new Error('No supported storefront template');
        setTemplates(available);
        const activeDraft = readActiveDraft(slug);
        const previewId = available.some(template => template.id === activeDraft) ? activeDraft! : id;
        const stored = readStoredDraft(slug, previewId);
        setSavedRecord(saved);
        setSavedConfig(config);
        setSelectedId(stored ? previewId : id);
        setDraft(resolveTemplateConfig(stored ? previewId : id, stored || config));
        setDirty(!!stored);
        setExpandedKeys({});
        setActiveSection('');
        setPreviewSlide(undefined);
        if (stored) setNotice('پیش‌نویس ذخیره‌نشده‌ات برگردانده شد؛ برای دیده‌شدن در فروشگاه، آن را منتشر کن.');
      })
      .catch(() => {
        if (!signal.aborted) setError('بارگذاری تنظیمات ظاهر فروشگاه انجام نشد.');
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadAttempt, slug, storeId]);

  // Draft autosave: only unsaved work is persisted, so a publish/revert
  // (dirty=false) never resurrects a stale draft on the next load.
  useEffect(() => {
    if (!draft || !dirty) return;
    try {
      window.localStorage.setItem(draftStorageKey(slug, selectedId), JSON.stringify(draft));
      window.localStorage.setItem(activeDraftKey(slug), selectedId);
      setDraftPersistence('local');
    } catch {
      setDraftPersistence('memory');
    }
  }, [draft, dirty, slug, selectedId]);

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [dirty]);

  const accent = typeof draft?.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(draft.accentColor) ? draft.accentColor : '';
  const effectiveAccent = accent || resolveTemplateAccent(selectedId);
  const shownTemplateId = savedRecord && isKnownTemplateId(savedRecord.templateId) ? savedRecord.templateId : templates[0]?.id || selectedId;
  const currentName = templates.find((t) => t.id === shownTemplateId)?.name || shownTemplateId;
  const previewName = templates.find((t) => t.id === selectedId)?.name || selectedId;
  const sections: TemplateSection[] =
    draft && Array.isArray(draft.sections) ? (draft.sections as TemplateSection[]) : [];
  const custom: CustomBag = (draft?.custom || {}) as CustomBag;
  const previewProducts = currentStore.ownerType === 'dropshipper' ? scopedProducts ?? [] : products;
  const previewStore = useMemo(() => ({ ...currentStore, templateId: selectedId }), [currentStore, selectedId]);
  const groups = useMemo(() => groupProductsByCategory(storefrontProducts(currentStore, previewProducts), categories)
    .filter(group => isCategorySlug(group.slug)), [previewProducts, categories, currentStore]);
  const scope = useMemo(() => storefrontScope({ store: previewStore, config: draft ?? {}, products: previewProducts, hasFaq: !!faqItems.length }),
    [previewStore, draft, previewProducts, faqItems]);
  const destinations = useMemo<DestinationGroup[]>(() => [
    { label: 'صفحه‌های فروشگاه', options: [
      { value: 'page:home', label: 'صفحهٔ اصلی فروشگاه' },
      ...(scope.sections.has('products') ? [{ value: '#products', label: 'همه کالاها' }] : []),
      ...(scope.sections.has('about') ? [{ value: '#about', label: 'درباره فروشگاه' }] : []),
    ] },
    { label: 'بخش‌های فعال فروشگاه', options: DEFAULT_TEMPLATE_SECTIONS.flatMap(section => {
      const key = sectionKey(section);
      return scope.sections.has(key) && !['products', 'about'].includes(key) ? [{ value: '#' + key, label: section.label }] : [];
    }) },
    { label: 'دسته‌های فروشگاه', options: scope.sections.has('products')
      ? groups.map(group => ({ value: 'category:' + group.slug, label: group.title })) : [] },
    { label: 'کالاهای فروشگاه', options: [...scope.productMap.values()].flatMap(product => {
      const value = 'product:' + product.id;
      return resolveStorefrontTarget(value, scope) ? [{ value, label: product.title }] : [];
    }) },
  ], [scope, groups]);
  const invalidBlock = invalidTemplateSection(custom, limits);
  const invalidAliases: Record<string, string> = { heroSlides: 'hero', promo: 'banners', categoryGrid: 'categoryRail', allProducts: 'products' };
  const invalidText = invalidBlock === 'footer' ? { ...sections[0], key: 'footer', label: 'راهنمای پایین صفحه' } : invalidBlock && sections.find(section => {
    const key = sectionKey(section);
    return (invalidAliases[key] || key) === invalidBlock;
  });
  const revealInvalid = (section: TemplateSection) => {
    const key = sectionKey(section);
    setActiveSection(key);
    setExpandedKeys(previous => ({ ...previous, [key]: true }));
    requestAnimationFrame(() => {
      const block = document.getElementById('seller-template-section-' + key);
      const field = block?.querySelector<HTMLElement>('[aria-invalid="true"]');
      const details = field?.closest('details');
      if (details) details.open = true;
      field?.focus({ preventScroll: true });
      (field || block)?.scrollIntoView({ block: 'center' });
    });
  };
  const busy = publishing || uploading;

  const touch = (next: TemplateConfig) => {
    setDraft(next);
    setError(null);
    setNotice(null);
    setDirty(true);
  };

  const setCustom = (patch: Partial<TemplateCustom> & Record<string, unknown>) => {
    if (!draft) return;
    touch({ ...draft, custom: { ...((draft.custom || {}) as TemplateCustom), ...patch } });
  };

  const toggleSection = (idx: number) => {
    if (!draft) return;
    const next = sections.map((sec, i) =>
      i === idx ? { ...sec, enabled: sec.enabled === false } : sec,
    );
    touch({ ...draft, sections: next });
  };

  const moveSection = (idx: number, dir: -1 | 1) => {
    if (!draft) return;
    const j = idx + dir;
    if (j < 0 || j >= sections.length) return;
    if (sections[idx].orderable === false || sections[j].orderable === false) return;
    const next = [...sections];
    const [item] = next.splice(idx, 1);
    next.splice(j, 0, item);
    touch({ ...draft, sections: next });
  };

  const handlePublish = async () => {
    if (modern && [...(custom.picks ?? []), ...(custom.pins ?? [])].some(item => !item.link || !scope.publishedIds.has(item.link.slice(8)))) {
      setError('برای هر نقطهٔ خرید و انتخاب، یک کالای منتشرشده تعیین کن یا ردیف خالی را حذف کن.');
      return;
    }
    if (!draft || busy || invalidText || !isKnownTemplateId(selectedId)) return;
    setPublishing(true);
    setNotice(null);
    setError(null);
    try {
      const publishedProfile = (id: string, value: TemplateConfig) => {
        const profile = resolveTemplateConfig(id, value);
        const allowed = storefrontScope({ store: { ...currentStore, templateId: id }, config: profile, products: previewProducts, hasFaq: faqItems.length > 0 });
        const custom = cleanTemplateCustom(profile.custom, limits, destination =>
          Boolean(resolveStorefrontTarget(destination, allowed)) || (!catalogComplete && destination.startsWith('category:')));
        if (catalogComplete && custom.categoryOverrides) {
          custom.categoryOverrides = custom.categoryOverrides.filter(entry => allowed.categories.has(entry.slug));
        }
        return { ...profile, custom };
      };
      const compact = (profile: TemplateConfig) => ({
        accentColor: profile.accentColor, custom: profile.custom,
        sections: Array.isArray(profile.sections) ? profile.sections
          .filter(section => Object.hasOwn(SECTION_HELP, sectionKey(section)))
          .map(section => ({ key: sectionKey(section), enabled: section.enabled !== false })) : [],
      });
      const { templateProfiles, ...previous } = savedConfig;
      const profiles = Object.fromEntries(Object.entries({ ...templateProfiles, [shownTemplateId]: previous })
        .filter(([id]) => id !== selectedId && isKnownTemplateId(id))
        .map(([id, profile]) => [id, publishedProfile(id, profile)]));
      const publishedDraft = publishedProfile(selectedId, draft);
      const config: SavedAppearance = { ...publishedDraft, templateProfiles: profiles };
      const asRecord = { ...compact(publishedDraft), templateProfiles: Object.fromEntries(
        Object.entries(profiles).map(([id, profile]) => [id, compact(profile)]),
      ) };
      const published = await storeApi.publishSellerStoreTemplate(storeId, {
        templateId: selectedId,
        templateConfig: asRecord,
      });
      if (!published?.published || published.storeId !== storeId || published.templateId !== selectedId) {
        throw new Error('Invalid template publication response');
      }
      patchStore(storeId, { templateId: selectedId, templateConfig: asRecord });
      setSavedConfig(config);
      setDraft(publishedDraft);
      setSavedRecord({ storeId, templateId: selectedId, templateConfig: asRecord });
      setDirty(false);
      clearStoredDraft(slug, selectedId);
      setNotice('ظاهر فروشگاه منتشر شد.');
    } catch {
      setError('انتشار انجام نشد. لطفاً دوباره تلاش کنید.');
    } finally {
      setPublishing(false);
    }
  };

  const handleRevert = () => {
    setSelectedId(shownTemplateId);
    setExpandedKeys({});
    setActiveSection('');
    setPreviewSlide(undefined);
    setDraft(resolveTemplateConfig(shownTemplateId, savedConfig));
    setDirty(false);
    clearStoredDraft(slug, selectedId);
    setNotice('تغییرات ذخیره‌نشده کنار گذاشته شد و به نسخه منتشرشده برگشتی.');
    setError(null);
  };

  const handleSelectTemplate = (id: string) => {
    if (id === selectedId || busy) return;
    const stored = readStoredDraft(slug, id);
    const published = id === shownTemplateId ? savedConfig : savedConfig.templateProfiles?.[id];
    setSelectedId(id);
    setDraft(resolveTemplateConfig(id, stored || published));
    setDirty(!!stored || id !== shownTemplateId);
    setExpandedKeys({});
    setActiveSection('');
    setPreviewSlide(undefined);
    setNotice(id === shownTemplateId ? null : 'در حال ویرایش پیش‌نمایش قالب تازه هستی. فروشگاه پس از «ذخیره و انتشار» تغییر می‌کند.');
    setError(null);
    if (!stored && id === shownTemplateId) {
      try { window.localStorage.removeItem(activeDraftKey(slug)); } catch {}
    }
  };

  const handleAccentChange = (value: string) => {
    if (draft) touch({ ...draft, accentColor: value });
  };

  const handleResetAccent = () => {
    if (draft) touch({ ...draft, accentColor: '' });
    setNotice('به رنگ اصلی قالب برگشت.');
  };

  // ------------------------------------------------------------- field schema
  const slides: TemplateHeroSlide[] = Array.isArray(custom.heroSlides) ? custom.heroSlides : [];
  const banners: TemplateBanner[] = Array.isArray(custom.banners) ? custom.banners : [];
  const overrides = custom.categoryOverrides ?? [];
  const updateCategory = (slug: string, patch: Partial<TemplateCategoryOverride>) => {
    const entry = overrides.find(item => item.slug === slug);
    const edited = { ...entry, ...patch, slug };
    const remaining = overrides.filter(item => item.slug !== slug);
    if (edited.label || edited.image || edited.collectionLink !== undefined) remaining.push(edited);
    setCustom({ categoryOverrides: remaining });
  };

  const modern = selectedId === 'tpl-modern-1' || selectedId === 'tpl-tech-1';
  const mobileDefault = selectedId === 'tpl-tech-1' ? TECH_MOBILE_IMAGE : MODERN_MOBILE_IMAGE;
  const blueprint = blueprintFor(selectedId);
  const defaults = modern ? blueprint?.custom : undefined;
  const productSelect = (value: string, select: (link: string) => void) => {
    const options = destinations.find(group => group.label === 'کالاهای فروشگاه')?.options ?? [];
    return <label className="block"><span className={labelCls}>محصول فروشگاه</span>
      <select className={inputCls} value={value} onChange={event => select(event.target.value)}>
        <option value="">انتخاب محصول</option>
        {value && !options.some(option => option.value === value) && <option value={value}>محصول قبلی</option>}
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>;
  };
  const titleField = (key: 'storyHeading' | 'faqTitle' | 'timedTitle' | 'reviewsTitle' | 'footerTitle', label: string) =>
    modern && <TextField label={label} value={str(custom[key])} onChange={value => setCustom({ [key]: value })} />;

  const slidesEditor = (
    <ListEditor<TemplateHeroSlide>
      items={slides}
      itemName="اسلاید"
      onChange={(items, editedIndex) => {
        setCustom({ heroSlides: items });
        // Empty rows are omitted by the storefront. Count only the visible
        // slides through this row so editing a later slide previews it at once.
        const visible = heroSlidesOf({ custom: { heroSlides: items.slice(0, editedIndex + 1) } });
        setPreviewSlide({ index: Math.max(0, visible.length - 1) });
      }}
      newItem={() => ({})}
      addLabel="افزودن اسلاید"
      emptyText="اسلایدی ثبت نشده است؛ بدون اسلاید، بنر اصلی از تیتر و تصویر بنر ساخته می‌شود."
      renderFields={(item, update) => (
        <>
          <ImageField label="تصویر اسلاید" defaultImage={defaults?.heroImage} value={str(item.image)} onChange={(v) => update({ image: v })} />
          {modern && <ImageField label="تصویر موبایل اسلاید" defaultImage={mobileDefault} value={str(item.mobileImage)} onChange={mobileImage => update({ mobileImage })} />}
          <TextField label="تیتر اسلاید" value={str(item.title)} onChange={(v) => update({ title: v })} />
          <TextField label="زیرتیتر اسلاید" limitKey="bannerSubtitle" value={str(item.subtitle)} onChange={(v) => update({ subtitle: v })} />
          <DestinationField label="مقصد اسلاید" value={str(item.link)} onChange={(v) => update({ link: v })} />
        </>
      )}
    />
  );

  const bannersEditor = (
    <ListEditor<TemplateBanner>
      items={banners}
      itemName="بنر"
      onChange={(items) => setCustom({ banners: items })}
      newItem={() => ({})}
      addLabel="افزودن بنر"
      emptyText="بنری ثبت نشده است؛ این بخش تا وقتی بنری با تصویر ثبت نشود در فروشگاه نمایش داده نمی‌شود."
      renderFields={(item, update, index) => (
        <>
          <ImageField label="تصویر بنر تبلیغاتی" defaultImage={defaults?.banners?.[index]?.image} value={str(item.image)} onChange={(v) => update({ image: v })} />
          <TextField label="تیتر بنر" value={str(item.title)} onChange={(v) => update({ title: v })} />
          <DestinationField label="مقصد بنر" value={str(item.link)} onChange={(v) => update({ link: v })} />
        </>
      )}
    />
  );

  const heroFields = (
    <>
      <TextField label="تیتر بنر" value={str(custom.heroTitle)} onChange={(v) => setCustom({ heroTitle: v })} />
      <TextField multiline label="زیرتیتر بنر" limitKey="bannerSubtitle" value={str(custom.heroSubtitle)} onChange={(v) => setCustom({ heroSubtitle: v })} />
      <TextField label="متن دکمه" limitKey="button" value={str(custom.heroCtaText)} onChange={(v) => setCustom({ heroCtaText: v })} />
      <DestinationField label="مقصد دکمه" value={str(custom.heroCtaLink)} onChange={(v) => setCustom({ heroCtaLink: v })} />
      <ImageField label="تصویر بنر اصلی" defaultImage={defaults?.heroImage} value={str(custom.heroImage)} onChange={(v) => setCustom({ heroImage: v })} />
      {modern && <>
        <ImageField label="تصویر موبایل بنر اصلی" defaultImage={mobileDefault} value={custom.heroMobileImage ?? (custom.heroImage === defaults?.heroImage ? mobileDefault : '')}
          onChange={heroMobileImage => setCustom({ heroMobileImage })}/>
        <p className="text-xs leading-6">برای دسکتاپ تصویر افقی ۳ به ۱ با فضای خالی سمت راست و برای موبایل تصویر مربعی با فضای خالی در بالا انتخاب کن.</p>
      </>}
      <label className="block">
        <span className={labelCls}>پخش خودکار اسلایدها</span>
        <select className={inputCls} aria-label="پخش خودکار اسلایدها"
          value={custom.heroAutoplay ? slideInterval(custom.heroIntervalSeconds) : 0}
          onChange={event => {
            const seconds = Number(event.target.value);
            setCustom({ heroAutoplay: seconds > 0, heroIntervalSeconds: slideInterval(seconds) });
          }}>
          <option value="0">خاموش</option>
          {SLIDE_INTERVALS.map(seconds => <option key={seconds} value={seconds}>هر {toPersianDigits(seconds)} ثانیه</option>)}
        </select>
      </label>
      <p className="text-xs leading-6 text-slate-600">پخش خودکار با دو اسلاید یا بیشتر شروع می‌شود. مقصد هر اسلاید از مقصد دکمهٔ بنر جداست.</p>
      <div>
        <p className={labelCls}>اسلایدهای بنر</p>
        {slidesEditor}
      </div>
    </>
  );

  const renderSectionFields = (key: string): React.ReactNode => {
    switch (key) {
      case 'announcement':
        return (
          <>
            <TextField label="متن اطلاع‌رسانی" limitKey="announcement" value={str(custom.announcementText)} onChange={(v) => setCustom({ announcementText: v })} />
            <DestinationField label="مقصد اطلاع‌رسانی" value={str(custom.announcementLink)} onChange={(v) => setCustom({ announcementLink: v })} />
          </>
        );
      case 'hero':
      case 'heroSlides':
        return heroFields;
      case 'categoryGrid':
      case 'categoryRail': {
        return (
          <>
            <TextField label="تیتر دسته‌بندی‌ها" value={str(custom.categoriesTitle)} onChange={(v) => setCustom({ categoriesTitle: v })} />
            <NumberField label="تعداد دسته‌های برجسته" value={custom.categoriesCount} min={1} max={selectedId === 'tpl-fashion-1' && key === 'categoryRail' ? 3 : 12} onChange={(v) => setCustom({ categoriesCount: v })} />
            {groups.length > 0 && <details className="rounded-lg border border-slate-200 bg-white p-3">
              <summary className="min-h-11 cursor-pointer text-sm font-bold">عنوان و تصویر هر دسته</summary>
              {groups.map(group => {
                const entry = overrides.find(item => item.slug === group.slug);
                return <fieldset key={group.slug} disabled={!entry && overrides.length >= MAX_TEMPLATE_ITEMS} className="min-w-0 space-y-2 border-t border-slate-100 py-3 disabled:opacity-60">
                  <p className="text-xs font-bold">{group.title}</p>
                  <TextField label="عنوان نمایشی دسته" value={entry?.label ?? entry?.name ?? ''} onChange={label => updateCategory(group.slug, { label, name: undefined })} />
                  <ImageField label="تصویر دسته" value={entry?.image ?? ''} onChange={image => updateCategory(group.slug, { image })} />
                </fieldset>;
              })}
              {overrides.length >= MAX_TEMPLATE_ITEMS && <p className="text-xs leading-6 text-amber-800">می‌توانی تا ۱۲ دسته را شخصی‌سازی کنی.</p>}
            </details>}
            {selectedId === 'tpl-fashion-1' && catalogComplete && !groups.length && !scope.sections.has('banners') && <div><p className={labelCls}>کارت‌های مجموعه برای فروشگاه بدون کالا</p>{bannersEditor}</div>}
          </>
        );
      }
      case 'deals':
        return (
          <>
            <TextField label="تیتر پیشنهادها" value={str(custom.dealsTitle)} onChange={(v) => setCustom({ dealsTitle: v })} />
            <NumberField label="تعداد پیشنهادها" value={custom.dealsCount} min={1} onChange={(v) => setCustom({ dealsCount: v })} />
          </>
        );
      case 'timedDeals':
        if (modern) return <>{titleField('timedTitle','عنوان پیشنهاد زمان‌دار')}<p className="text-xs">زمان و محصولات از پیشنهادهای فعال فروشگاه خوانده می‌شوند.</p></>;
        return (
          <p className="rounded-lg bg-white border border-slate-200 p-3 text-xs leading-6 text-slate-500">
            این بخش از پیشنهادهای زمان‌دار فعال فروشگاه تغذیه می‌شود و محتوای جدا ندارد.
          </p>
        );
      case 'banners':
      case 'promo':
        return bannersEditor;
      case 'brands':
        return (
          <TextField label="تیتر برندها" value={str(custom.brandsTitle)} onChange={(v) => setCustom({ brandsTitle: v })} />
        );
      case 'featured':
        return (
          <>
            <TextField label="تیتر کالاهای منتخب" value={str(custom.featuredTitle)} onChange={(v) => setCustom({ featuredTitle: v })} />
            {modern && <ListEditor items={custom.picks ?? []} itemName="انتخاب" newItem={() => ({link:''})}
              onChange={picks => setCustom({picks})} addLabel="انتخاب محصول" emptyText="در حالت خودکار ابتدا کالاهای منتخب و سپس سایر محصولات فروشگاه نمایش داده می‌شوند."
              renderFields={(item,update) => productSelect(item.link, link => update({link}))}/>}
            <NumberField label="تعداد کالاهای منتخب" value={custom.featuredCount} min={1} onChange={(v) => setCustom({ featuredCount: v })} />
          </>
        );
      case 'bestsellers':
        return (
          <>
            <TextField label="تیتر پرفروش‌ترین‌ها" value={str(custom.bestSellersTitle)} onChange={(v) => setCustom({ bestSellersTitle: v })} />
            <NumberField label="تعداد پرفروش‌ترین‌ها" value={custom.bestsellersCount} min={1} onChange={(v) => setCustom({ bestsellersCount: v })} />
          </>
        );
      case 'discounted':
        return (
          <>
            <TextField label="تیتر کالاهای تخفیف‌دار" value={str(custom.discountedTitle)} onChange={(v) => setCustom({ discountedTitle: v })} />
            <NumberField label="تعداد کالاهای تخفیف‌دار" value={custom.discountedCount} min={1} onChange={(v) => setCustom({ discountedCount: v })} />
          </>
        );
      case 'topRated':
        return (
          <>
            <TextField label="تیتر پرامتیازترین‌ها" value={str(custom.topRatedTitle)} onChange={(v) => setCustom({ topRatedTitle: v })} />
            <NumberField label="تعداد پرامتیازترین‌ها" value={custom.topRatedCount} min={1} onChange={(v) => setCustom({ topRatedCount: v })} />
          </>
        );
      case 'trustStrip':
        if (modern) return <p className="text-xs">خدمات خرید و نشان‌های تأییدشدهٔ فروشگاه را نمایش می‌دهد.</p>;
        return <p className="text-xs leading-6 text-slate-600">نمایش نشان‌ها پس از تأیید پلتفرم امکان‌پذیر است.</p>;
      case 'about':
        if (modern) return <>
          {titleField('storyHeading','عنوان معرفی فروشگاه')}
          <TextField label="زیرعنوان معرفی" limitKey="bannerSubtitle" value={str(custom.storyCaption)} onChange={storyCaption => setCustom({storyCaption})}/>
          <ImageField label="تصویر معرفی فروشگاه" defaultImage={defaults?.storyPhoto} value={str(custom.storyPhoto)} onChange={storyPhoto => setCustom({storyPhoto})}/>
        </>;
        return <p className="text-xs leading-6 text-slate-600">با تغییر نام تأییدشدهٔ فروشگاه یا فهرست کالاها، متن معرفی هم به‌روز می‌شود.</p>;
      case 'testimonials':
        if (modern) return <>{titleField('reviewsTitle','عنوان نظر خریداران')}<p className="text-xs">فقط نظرهای تأییدشده نمایش داده می‌شوند.</p></>;
        return <p className="text-xs leading-6 text-slate-600">تا وقتی دیدگاهی تأیید نشده باشد، این بخش در فروشگاه دیده نمی‌شود.</p>;
      case 'faq':
        if (modern) return <>{titleField('faqTitle','عنوان پرسش‌ها')}<p className="text-xs">{toPersianDigits(faqItems.length)} پرسش منتشرشده</p></>;
        return <p className="text-xs leading-6 text-slate-600">{faqItems.length ? toPersianDigits(faqItems.length) + ' پرسش منتشرشده برای نمایش آماده است.' : 'در حال حاضر پرسش منتشرشده‌ای در دسترس نیست.'}</p>;
      case 'lookbook':
        return (
          <>
            <TextField label="تیتر کالکشن" value={str(custom.lookbookTitle)} onChange={(v) => setCustom({ lookbookTitle: v })} />
            <TextField label="زیرتیتر کالکشن" limitKey="bannerSubtitle" value={str(custom.lookbookSubtitle)} onChange={(v) => setCustom({ lookbookSubtitle: v })} />
            <ImageField label="تصویر کالکشن" defaultImage={defaults?.lookbookImage} value={str(custom.lookbookImage)} onChange={(v) => setCustom({ lookbookImage: v })} />
            {modern && <ListEditor items={custom.pins ?? []} itemName="نقطه خرید"
              newItem={() => ({link:'', x:(custom.pins?.length ? '56' : '39'), y:'68'})}
              onChange={pins => setCustom({pins})} addLabel="افزودن نقطه خرید" emptyText="برای خرید از روی تصویر یک محصول انتخاب کن و جای علامت را روی عکس مشخص کن."
              renderFields={(item,update) => <>
                {productSelect(item.link, link => update({link}))}
                {custom.lookbookImage && <button type="button" className="relative block w-full" aria-label="تعیین موقعیت روی تصویر"
                  onClick={e => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (!e.detail || !rect.width || !rect.height) return;
                    update({x:String(Math.round((e.clientX-rect.left)*100/rect.width)), y:String(Math.round((e.clientY-rect.top)*100/rect.height))});
                  }}>
                  <img src={custom.lookbookImage} alt="" className="block w-full"/>
                  <span className="absolute grid size-6 place-items-center rounded-full bg-white text-black shadow" style={{left:item.x+'%',top:item.y+'%',transform:'translate(-50%,-50%)'}}>+</span>
                </button>}
                <NumberField label="درصد از چپ" value={Number(item.x)} min={0} max={100} onChange={n => update({x:String(n ?? 0)})}/>
                <NumberField label="درصد از بالا" value={Number(item.y)} min={0} max={100} onChange={n => update({y:String(n ?? 0)})}/>
              </>}/>}
            <DestinationField label="مقصد کالکشن" value={str(custom.lookbookLink)} onChange={(v) => setCustom({ lookbookLink: v })} />
          </>
        );
      case 'collections':
        return <>
          <TextField label="تیتر مجموعه‌ها" value={str(custom.collectionsTitle)} onChange={(v) => setCustom({ collectionsTitle: v })} />
          {groups.map(group => {
            const entry = overrides.find(item => item.slug === group.slug);
            return <fieldset key={group.slug} disabled={!entry && overrides.length >= MAX_TEMPLATE_ITEMS} className="min-w-0 disabled:opacity-60">
              <DestinationField label={'مقصد مجموعهٔ ' + group.title} value={entry?.collectionLink ?? ('category:' + group.slug)}
                onChange={link => updateCategory(group.slug, { collectionLink: link === 'category:' + group.slug ? undefined : link })} />
            </fieldset>;
          })}
          <p className="text-xs leading-6 text-slate-600">هر مجموعه با دست‌کم دو تصویر متفاوت از کالاهای همان دسته شکل می‌گیرد.</p>
        </>;
      case 'campaign':
        return (
          <p className="rounded-lg bg-white border border-slate-200 p-3 text-xs leading-6 text-slate-500">
            از کمپین فعال فروشگاه (بخش تبلیغات) تغذیه می‌شود.
          </p>
        );
      case 'products':
      case 'allProducts':
        return (
          <TextField label="تیتر همه کالاها" value={str(custom.productsTitle)} onChange={(v) => setCustom({ productsTitle: v })} />
        );
      default:
        return null;
    }
  };


  return (
    <div className="merchant-stack seller-appearance">
      <PanelTitle title="ظاهر فروشگاه" subtitle="قالب را انتخاب کن و قبل از انتشار، نتیجه را ببین." help="قالب، رنگ و محتوای هر فروشگاه جداست. تغییرات را پیش از انتشار در پیش‌نمایش ببین. تا وقتی ذخیره و انتشار را نزنی، مشتری همان نسخهٔ قبلی را می‌بیند." />
      <div className="space-y-3">
        {!loading && draft && <div>
          <h3 className="text-base font-bold text-slate-900">قالب منتشرشده: {currentName}</h3>
          {selectedId !== shownTemplateId && <p className="mt-1 text-sm font-bold text-brand-deep">در پیش‌نمایش: {previewName}</p>}
          {dirty && <span className="merchant-tag">پیش‌نویس منتشر نشده است</span>}
        </div>}
        {loading && <PanelLoading label="در حال بارگذاری تنظیمات ظاهر فروشگاه…" rows={4} media />}
        {error && !draft && <p role="alert" className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">{error}</p>}
        {error && !loading && !draft && (
          <button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white">تلاش مجدد</button>
        )}
        {notice && <p role="status" className="rounded-lg bg-brand-soft border border-brand-border p-3 text-xs text-brand-deep">{notice}</p>}
        {!loading && !error && templates.length === 0 && (
          <PanelEmpty title="قالبی برای نمایش وجود ندارد." detail="قالب‌های در دسترس این فروشگاه اینجا نمایش داده می‌شوند."
            action={<PanelAction secondary onClick={() => setLoadAttempt(attempt => attempt + 1)}>بررسی دوباره</PanelAction>} />
        )}
        {!loading && draft && templates.length > 0 && (
          <details className="group rounded-lg border border-slate-200 px-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg text-sm font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand">
              انتخاب قالب
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
            </summary>

            <div className="grid grid-cols-2 gap-2 pb-3 md:grid-cols-3 xl:grid-cols-5">
              {templates.map((meta) => {
                const id = meta.id;
                const preset = TEMPLATE_ACCENTS[id as keyof typeof TEMPLATE_ACCENTS];
                const tagline = blueprintFor(id)?.tagline || meta.description;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectTemplate(id)}
                    disabled={busy}
                    aria-pressed={selectedId === id}
                    className={`rounded-2xl border p-3 text-start focus-visible:ring-2 focus-visible:ring-brand ${selectedId === id ? 'border-brand-deep bg-brand-soft' : 'border-slate-200'}`}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-1">
                      <span className="block text-xs font-bold text-slate-900">{meta.name || id}</span>
                      {shownTemplateId === id ? (
                        <span className="rounded-lg border border-brand-border bg-brand-soft px-2 py-1 text-xs font-bold text-brand-deep">قالب فعلی</span>
                      ) : null}
                    </span>
                    {tagline ? <span className="mt-1 block text-xs leading-5 text-slate-500">{tagline}</span> : null}
                    {/^\/templates\/(?:modern|fashion|tech|electronic|digikala)-thumb\.svg$/.test(meta.thumbnailUrl) ? <img src={id === 'tpl-tech-1' ? '/templates/tech/hero.webp' : meta.thumbnailUrl === '/templates/modern-thumb.svg' ? '/templates/modern/hero.webp' : meta.thumbnailUrl} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} className="mt-2 h-16 w-full rounded-lg object-contain bg-slate-100" /> : null}
                    {preset ? (
                      <span className="mt-2 inline-block h-4 w-4 rounded-lg border border-slate-200" style={{ backgroundColor: preset }} />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </details>
        )}
      </div>

      {!loading && draft && (
        <div className="seller-editor">
          <TemplateFieldContext.Provider value={{ limits, slug, setUploading, destinations }}>
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <div className="merchant-sheet space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="seller-template-accent" className="flex items-center gap-1 text-sm font-bold text-slate-700">
                  رنگ فروشگاه
                  <HelpExplainer title="رنگ فروشگاه" text="این رنگ، رنگ اصلی فروشگاه توست و روی دکمه‌ها و بخش‌های فروشگاهت دیده می‌شود. اگر رنگی انتخاب نکنی، رنگ اصلی قالب استفاده می‌شود. لوگو کنار نام فروشگاه در سربرگ قالب نمایش داده می‌شود؛ برای نتیجهٔ بهتر یک تصویر مربعی انتخاب کن." />
                </label>
                <input
                  id="seller-template-accent"
                  type="color"
                  value={/^#[0-9a-fA-F]{6}$/.test(effectiveAccent) ? effectiveAccent : merchantMedia.storeAccent}
                  onChange={(e) => handleAccentChange(e.target.value)}
                  className="h-8 w-12 rounded-lg border border-slate-200 bg-white p-1"
                />
                <button type="button" onClick={handleResetAccent} className="ms-auto min-h-11 rounded-lg px-2 text-xs font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">بازگشت به رنگ پیش‌فرض</button>
              </div>
              <p className="text-xs leading-5 text-slate-500">
                {accent ? 'رنگ انتخابی تو روی فروشگاهت اعمال می‌شود.' : 'رنگ فعلی، رنگ اصلی قالب است.'}
              </p>
              <div className="mt-3 border-t border-slate-100 pt-3">
                <ImageField logo label="لوگوی فروشگاه" value={storeLogo(currentStore, custom)} onChange={logo => setCustom({ logo })} />
                {modern && <details className="mt-3 rounded-lg border border-slate-200 p-3">
                  <summary className="cursor-pointer text-sm font-bold">منو، محصول، سبد خرید و پایین صفحه</summary>
                  {([['showSearch','جستجوی ویترین'],['showMenuImage','اولین بنر در منوی دسکتاپ'],['showRelated','کالاهای مشابه در صفحه محصول'],
                    ['showCartOffers','پیشنهاد محصول در سبد خرید'],['showGuide','راهنمای پایین صفحه']] as const).map(([key,label]) =>
                    <div key={key} className="my-3 flex items-center justify-between gap-2 text-xs">
                      {label}<Switch ariaLabel={label} checked={custom[key] !== false} onChange={() => setCustom({[key]:custom[key] === false})}/>
                    </div>)}
                  {selectedId === 'tpl-tech-1' && <ImageField label="تصویر ورود به حساب" defaultImage={defaults?.loginPhoto} value={str(custom.loginPhoto)} onChange={loginPhoto => setCustom({loginPhoto})}/>}
                  <p className="text-xs leading-6">رنگ انتخابی روی صفحهٔ کالا، حساب و سبد هم اعمال می‌شود. قیمت، ثبت سفارش، پرداخت، ورود و اطلاعات حساب از سامانه خوانده می‌شوند.</p>
                </details>}
                {modern && <div id="seller-template-section-footer">{titleField('footerTitle','عنوان راهنمای پایین صفحه')}</div>}
              </div>

            </div>

            <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
              <div>
                <h3 className="flex items-center gap-1 text-base font-bold text-slate-900">
                  بخش‌های فروشگاه
                  <HelpExplainer title="بخش‌های فروشگاه" text="هر بخش را باز کن تا محتوایش را ویرایش کنی. از پیکان‌ها برای جابه‌جایی و از کلید کنار نام برای نمایش بخش استفاده کن. فقط متن ساده وارد کن؛ پیوند، اطلاعات تماس و کد در متن مجاز نیست. مقصد هر بخش را از فهرست همین فروشگاه انتخاب کن." />
                </h3>

              </div>
              {sections.length === 0 && (
                <p className="rounded-lg border border-dashed p-5 text-xs leading-6 text-slate-500">بخشی برای این قالب تعریف نشده است.</p>
              )}
              <label className="grid gap-1 px-2 py-3 text-sm font-bold">رفتن به بخش
                <select className="w-full rounded-lg border border-brand-border bg-white px-3" value="" onChange={event => {
                  const target = document.getElementById("seller-template-section-" + event.target.value);
                  target?.focus({ preventScroll: true });
                  target?.scrollIntoView({ block: "start" });
                }}><option value="" disabled>انتخاب بخش فروشگاه</option>{sections.map(sec => <option key={sectionKey(sec)} value={canonicalSectionKey(sectionKey(sec))}>{sec.label}</option>)}</select>
              </label>
              {sections.map((sec, idx) => {
                const key = canonicalSectionKey(sectionKey(sec));
                const expanded = !!expandedKeys[key];
                const enabled = sec.enabled !== false;
                return (
                  <div tabIndex={-1} id={'seller-template-section-' + key} key={`${key}-${idx}`} className="seller-block">
                    <div className="seller-block-controls">
                      {sec.orderable !== false && <div className="merchant-line">
                        <button
                          type="button"
                          onClick={() => moveSection(idx, -1)}
                          title={idx === 0 ? 'اولین بخش است' : sections[idx - 1].orderable === false ? 'بخش قبلی جای ثابتی دارد' : 'انتقال به بالا'}
                          disabled={idx === 0 || sections[idx - 1].orderable === false}
                          aria-label={`انتقال به بالا، ${sec.label}`}
                          className="grid size-11 place-items-center rounded-lg text-slate-600 hover:bg-brand-soft disabled:opacity-30"
                        >
                          <ArrowUp className="h-4 w-4" strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSection(idx, 1)}
                          title={idx === sections.length - 1 ? 'آخرین بخش است' : sections[idx + 1].orderable === false ? 'بخش بعدی جای ثابتی دارد' : 'انتقال به پایین'}
                          disabled={idx === sections.length - 1 || sections[idx + 1].orderable === false}
                          aria-label={`انتقال به پایین، ${sec.label}`}
                          className="grid size-11 place-items-center rounded-lg text-slate-600 hover:bg-brand-soft disabled:opacity-30"
                        >
                          <ArrowDown className="h-4 w-4" strokeWidth={1.5} />
                        </button>
                      </div>}
                      <div className="seller-block-name">
                        <span className="merchant-meta">{toPersianDigits(idx + 1)}</span>
                        <strong>{sec.label}</strong>
                        {SECTION_HELP[key] && <HelpExplainer title={sec.label} text={SECTION_HELP[key]} />}
                        {sec.orderable === false && <span className="merchant-meta">جای ثابت در فروشگاه</span>}
                      </div>
                      <Switch checked={enabled} onChange={() => toggleSection(idx)} ariaLabel={`نمایش بخش ${sec.label}`} />
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSection(expanded ? '' : key);
                          setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
                        }}
                        aria-expanded={expanded}
                        aria-label={expanded ? `بستن ویرایش ${sec.label}` : `ویرایش ${sec.label}`}
                        className="grid size-11 shrink-0 scroll-my-32 place-items-center rounded-lg text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        {expanded ? <ChevronUp className="h-4 w-4" strokeWidth={1.5} /> : <ChevronDown className="h-4 w-4" strokeWidth={1.5} />}
                      </button>
                    </div>

                    {expanded && (
                      <div className="space-y-3 border-t border-slate-100 bg-slate-50/70 p-3">

                        {!enabled ? <p className="merchant-meta">برای دیدن این بخش، نمایش آن را روشن کن.</p>
                          : key === activeSection && <p className="merchant-meta" role="status">{PREVIEW_NOTE}</p>}
                        {renderSectionFields(key)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
          </TemplateFieldContext.Provider>

          <div ref={previewRef} id="seller-appearance-preview" className="min-w-0 scroll-mt-24 xl:sticky xl:top-20">
            <TemplatePreviewEmulator
              templateId={selectedId}
              activeSection={activeSection}
              previewSlide={previewSlide}
              store={previewStore}
              faqItems={faqItems}
              products={previewProducts}
              categories={categories}
              accentColor={effectiveAccent}
              config={{ ...draft, accentColor: effectiveAccent }}
            />
          </div>
        </div>
      )}

      {!loading && draft && (
        <div className="merchant-savebar seller-publish">
          <div id="seller-appearance-status" className="min-w-0">
            {publishing ? <span role="status" className="merchant-meta">در حال انتشار تغییرات…</span> : invalidText ? (
              <div role="alert" className="flex flex-wrap items-center gap-x-2 text-xs font-bold text-rose-700">
                <span>قبل از انتشار، متن این بخش را اصلاح کن.</span>
                <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => revealInvalid(invalidText)}>اصلاح «{invalidText.label}»</button>
              </div>
            ) : error ? <span role="alert" className="text-xs font-bold text-rose-700">{error}</span> : uploading ? <span role="status" className="text-xs font-bold text-brand-deep">در حال بارگذاری تصویر…</span> : dirty ? (
              <span role="status" className="flex items-center gap-2 text-xs font-bold text-amber-800">
                <span className="h-2 w-2 rounded-lg bg-amber-500" />
                {draftPersistence === 'local'
                  ? 'پیش‌نویس منتشر نشده است و در این دستگاه ذخیره شد.'
                  : 'پیش‌نویس در این دستگاه ذخیره نشد. برای حفظ تغییرات در فروشگاه، منتشر کن.'}
              </span>
            ) : (
              <span className="text-xs font-bold text-brand-deep">تغییری برای انتشار نداری</span>
            )}
          </div>
          <div className="ms-auto flex max-w-full flex-wrap gap-1 sm:gap-2">
            <button type="button" aria-controls="seller-appearance-preview" onClick={togglePreview}
              className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-bold text-brand-deep hover:bg-brand-soft sm:px-3 xl:hidden">
              {previewVisible ? 'بازگشت به ویرایش' : 'دیدن پیش‌نمایش'}
            </button>
            <button
              type="button"
              onClick={handleRevert}
              aria-describedby="seller-appearance-status"
              disabled={!dirty || busy}
              className="min-h-11 rounded-lg bg-slate-100 px-2 text-xs font-bold text-slate-700 hover:bg-slate-200 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40 sm:px-4"
            >
              بازگردانی
            </button>
            <PanelAction aria-describedby="seller-appearance-status" pending={publishing} onClick={handlePublish} disabled={!dirty || busy || !!invalidText}>
              ذخیره و انتشار
            </PanelAction>
          </div>
        </div>
      )}

    </div>
  );
};
