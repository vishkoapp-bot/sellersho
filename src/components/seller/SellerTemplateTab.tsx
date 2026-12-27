import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { storeApi, StoreTemplate, SellerStoreTemplate } from '../../services/storeApi';
import { catalogApi } from '../../services/catalogApi';
import { mapBackendProduct } from '../../context/ProductContext';
import { isKnownTemplateId, TEMPLATE_ACCENTS, resolveTemplateAccent } from '../storefront/templates/TemplateRegistry';
import {
  blueprintFor,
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
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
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
    dir="ltr"
    className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl"
  >
    <span className={checked ? 'relative h-6 w-11 rounded-full bg-brand' : 'relative h-6 w-11 rounded-full bg-slate-400'}>
      <span className={'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow motion-safe:transition-all ' + (checked ? 'left-[22px]' : 'left-0.5')} />
    </span>
  </button>
);

function ListEditor<T>(props: {
  items: T[];
  onChange: (items: T[], editedIndex: number) => void;
  newItem: () => T;
  addLabel: string;
  emptyText: string;
  itemName: string;
  renderFields: (item: T, update: (patch: Partial<T>) => void) => React.ReactNode;
}) {
  const { items, onChange, newItem, addLabel, emptyText, itemName, renderFields } = props;
  return (
    <div className="space-y-2">
      {items.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white p-3 text-[11px] leading-5 text-slate-500">
          {emptyText}
        </p>
      )}
      {items.map((item, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500">{itemName} {new Intl.NumberFormat('fa-IR').format(i + 1)}</span>
            <button
              type="button"
              aria-label={'حذف ' + itemName + ' ' + new Intl.NumberFormat('fa-IR').format(i + 1)}
              onClick={() => onChange(items.filter((_, j) => j !== i), i)}
              className="flex items-center gap-1 rounded-xl px-2 py-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              حذف
            </button>
          </div>
          {renderFields(item, (patch) =>
            onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)), i),
          )}
        </div>
      ))}
      <button
        type="button"
        disabled={items.length >= MAX_TEMPLATE_ITEMS}
        onClick={() => onChange([...items, newItem()], items.length)}
        className="flex w-full items-center min-h-11 justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white py-2 text-xs font-bold text-brand-deep hover:bg-brand-soft disabled:opacity-50"
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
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
  const invalidText = invalidBlock && sections.find(section => {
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
          <ImageField label="تصویر اسلاید" value={str(item.image)} onChange={(v) => update({ image: v })} />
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
      renderFields={(item, update) => (
        <>
          <ImageField label="تصویر بنر تبلیغاتی" value={str(item.image)} onChange={(v) => update({ image: v })} />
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
      <ImageField label="تصویر بنر اصلی" value={str(custom.heroImage)} onChange={(v) => setCustom({ heroImage: v })} />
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
            {groups.length > 0 && <details className="rounded-xl border border-slate-200 bg-white p-3">
              <summary className="min-h-8 cursor-pointer text-sm font-bold">عنوان و تصویر هر دسته</summary>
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
        return (
          <p className="rounded-xl bg-white border border-slate-200 p-3 text-[11px] leading-6 text-slate-500">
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
        return <p className="text-xs leading-6 text-slate-600">نمایش نشان‌ها پس از تأیید پلتفرم امکان‌پذیر است.</p>;
      case 'about':
        return <p className="text-xs leading-6 text-slate-600">با تغییر نام تأییدشدهٔ فروشگاه یا فهرست کالاها، متن معرفی هم به‌روز می‌شود.</p>;
      case 'testimonials':
        return <p className="text-xs leading-6 text-slate-600">تا وقتی دیدگاهی تأیید نشده باشد، این بخش در فروشگاه دیده نمی‌شود.</p>;
      case 'faq':
        return <p className="text-xs leading-6 text-slate-600">{faqItems.length ? toPersianDigits(faqItems.length) + ' پرسش منتشرشده برای نمایش آماده است.' : 'در حال حاضر پرسش منتشرشده‌ای در دسترس نیست.'}</p>;
      case 'lookbook':
        return (
          <>
            <TextField label="تیتر کالکشن" value={str(custom.lookbookTitle)} onChange={(v) => setCustom({ lookbookTitle: v })} />
            <TextField label="زیرتیتر کالکشن" limitKey="bannerSubtitle" value={str(custom.lookbookSubtitle)} onChange={(v) => setCustom({ lookbookSubtitle: v })} />
            <ImageField label="تصویر کالکشن" value={str(custom.lookbookImage)} onChange={(v) => setCustom({ lookbookImage: v })} />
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
          <p className="rounded-xl bg-white border border-slate-200 p-3 text-[11px] leading-6 text-slate-500">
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

  const blueprint = blueprintFor(selectedId);

  return (
    <div className="space-y-4 pb-24 lg:pb-0">
      <SupplierSectionHeading title="ظاهر فروشگاه" description="رنگ و بخش‌های فروشگاه را ویرایش کن، پیش‌نمایش را ببین و تغییرات را منتشر کن." icon={<LayoutTemplate />} help="رنگ و بخش‌های فروشگاه فروشگاه خودت را ویرایش می‌کنی؛ هر فروشگاه سایت جداگانهٔ خودش را دارد. پیش‌نمایش را ببین و وقتی راضی بودی منتشر کن." />
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        {!loading && draft && <div>
          <h3 className="text-base font-extrabold text-slate-900">قالب منتشرشده: {currentName}</h3>
          {selectedId !== shownTemplateId && <p className="mt-1 text-sm font-bold text-brand-deep">در پیش‌نمایش: {previewName}</p>}
          {blueprint && <p className="mt-1 text-sm leading-6 text-slate-600">{blueprint.tagline}</p>}
        </div>}
        {loading && <p role="status" className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">در حال بارگذاری تنظیمات ظاهر فروشگاه…</p>}
        {error && !draft && <p role="alert" className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">{error}</p>}
        {error && !loading && !draft && (
          <button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)} className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white">تلاش مجدد</button>
        )}
        {notice && <p role="status" className="rounded-xl bg-brand-soft border border-brand-border p-3 text-xs text-brand-deep">{notice}</p>}
        {!loading && !error && templates.length === 0 && (
          <p className="rounded-xl border border-dashed p-5 text-xs leading-6 text-slate-500">قالبی برای نمایش وجود ندارد.</p>
        )}
        {!loading && draft && templates.length > 0 && (
          <details className="group rounded-xl border border-slate-200 px-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl text-sm font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand">
              دیدن قالب‌ها و تغییر قالب
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
            </summary>
            <p className="mb-3 text-sm leading-6 text-slate-600">قالب را انتخاب و پیش‌نمایش کن. هر قالب رنگ، محتوا و چیدمان خودش را دارد و بعد از انتشار در فروشگاه نمایش داده می‌شود.</p>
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
                        <span className="rounded-full border border-brand-border bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand-deep">قالب فعلی</span>
                      ) : null}
                    </span>
                    {tagline ? <span className="mt-1 block text-[11px] leading-5 text-slate-500">{tagline}</span> : null}
                    {/^\/templates\/(?:modern|fashion|tech|electronic|digikala)-thumb\.svg$/.test(meta.thumbnailUrl) ? <img src={meta.thumbnailUrl} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} className="mt-2 h-16 w-full rounded-xl object-cover bg-slate-100" /> : null}
                    {preset ? (
                      <span className="mt-2 inline-block h-4 w-4 rounded-full border border-slate-200" style={{ backgroundColor: preset }} />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </details>
        )}
      </div>

      {!loading && draft && (
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          <TemplateFieldContext.Provider value={{ limits, slug, setUploading, destinations }}>
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <div className="space-y-1 rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="seller-template-accent" className="flex items-center gap-1 text-sm font-bold text-slate-700">
                  رنگ فروشگاه
                  <HelpExplainer title="رنگ فروشگاه" text="این رنگ، رنگ اصلی فروشگاه توست و روی دکمه‌ها و بخش‌های فروشگاهت دیده می‌شود. اگر رنگی انتخاب نکنی، رنگ اصلی قالب استفاده می‌شود. لوگو کنار نام فروشگاه در سربرگ قالب نمایش داده می‌شود؛ برای نتیجهٔ بهتر یک تصویر مربعی انتخاب کن." />
                </label>
                <input
                  id="seller-template-accent"
                  type="color"
                  value={/^#[0-9a-fA-F]{6}$/.test(effectiveAccent) ? effectiveAccent : '#164638'}
                  onChange={(e) => handleAccentChange(e.target.value)}
                  className="h-8 w-12 rounded-xl border border-slate-200 bg-white p-1"
                />
                <button type="button" onClick={handleResetAccent} className="ms-auto min-h-11 rounded-xl px-2 text-xs font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">بازگشت به رنگ پیش‌فرض</button>
              </div>
              <p className="text-[11px] leading-5 text-slate-500">
                {accent ? 'رنگ انتخابی تو روی فروشگاهت اعمال می‌شود.' : 'رنگ فعلی، رنگ اصلی قالب است.'}
              </p>
              <div className="mt-3 border-t border-slate-100 pt-3">
                <ImageField logo label="لوگوی فروشگاه" value={storeLogo(currentStore, custom)} onChange={logo => setCustom({ logo })} />
              </div>
              <p className="text-xs leading-6 text-slate-600">{PREVIEW_NOTE}</p>
            </div>

            <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
              <div>
                <h3 className="flex items-center gap-1 text-base font-extrabold text-slate-900">
                  بخش‌های فروشگاه
                  <HelpExplainer title="بخش‌های فروشگاه" text="هر بخش را باز کن تا محتوایش را ویرایش کنی. از پیکان‌ها برای جابه‌جایی و از کلید کنار نام برای نمایش بخش استفاده کن. فقط متن ساده وارد کن؛ پیوند، اطلاعات تماس و کد در متن مجاز نیست. مقصد هر بخش را از فهرست همین فروشگاه انتخاب کن." />
                </h3>
                <p className="mt-1 text-sm leading-6 text-slate-600">
                  هر بخش را باز کن تا محتوایش را ویرایش کنی.
                </p>
              </div>
              {sections.length === 0 && (
                <p className="rounded-xl border border-dashed p-5 text-xs leading-6 text-slate-500">بخشی برای این قالب تعریف نشده است.</p>
              )}
              <label className="grid gap-1 px-2 py-3 text-sm font-bold">رفتن به بخش
                <select className="w-full rounded-xl border border-brand-border bg-white px-3" value="" onChange={event => {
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
                  <div tabIndex={-1} style={{ scrollMarginTop: 96 }} id={'seller-template-section-' + key} key={`${key}-${idx}`} className={`overflow-hidden rounded-2xl border ${enabled ? 'border-slate-200' : 'border-slate-200 bg-slate-50/60'}`}>
                    <div className="flex items-center gap-2 p-3">
                      {sec.orderable !== false && <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          onClick={() => moveSection(idx, -1)}
                          disabled={idx === 0 || sections[idx - 1].orderable === false}
                          aria-label={`انتقال به بالا، ${sec.label}`}
                          className="grid size-11 place-items-center rounded-xl text-slate-600 hover:bg-brand-soft disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSection(idx, 1)}
                          disabled={idx === sections.length - 1 || sections[idx + 1].orderable === false}
                          aria-label={`انتقال به پایین، ${sec.label}`}
                          className="grid size-11 place-items-center rounded-xl text-slate-600 hover:bg-brand-soft disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>}
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[11px] font-black text-slate-500">
                        {toPersianDigits(idx + 1)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={'text-xs font-bold leading-6 ' + (enabled ? 'text-slate-800' : 'text-slate-500')}>{sec.label}</p>
                        {sec.orderable === false && <p className="mt-1 text-[11px] text-slate-500">جای ثابت در فروشگاه</p>}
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
                        className="grid size-11 shrink-0 scroll-my-32 place-items-center rounded-xl text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        {expanded ? <ChevronUp className="h-4 w-4" strokeWidth={1.5} /> : <ChevronDown className="h-4 w-4" strokeWidth={1.5} />}
                      </button>
                    </div>
                    <p className="px-3 pb-3 text-xs leading-6 text-slate-600">{SECTION_HELP[key]}</p>
                    {expanded && (
                      <div className="space-y-3 border-t border-slate-100 bg-slate-50/70 p-3">
                        <p className="rounded-xl bg-brand-soft px-3 py-2 text-xs leading-6 text-brand-deep">{PREVIEW_NOTE}</p>
                        {!enabled && <p className="text-xs leading-6 text-amber-800">برای دیدن این بخش، نمایش آن را روشن کن.</p>}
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
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-brand-border bg-white p-3 shadow-sm lg:bottom-3">
          {invalidText ? (
            <div role="alert" className="flex flex-wrap items-center gap-x-2 text-xs font-bold text-rose-700">
              <span>قبل از انتشار، متن این بخش را اصلاح کن.</span>
              <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => revealInvalid(invalidText)}>اصلاح «{invalidText.label}»</button>
            </div>
          ) : error ? <span role="alert" className="text-xs font-bold text-rose-700">{error}</span> : uploading ? <span role="status" className="text-xs font-bold text-brand-deep">در حال بارگذاری تصویر…</span> : dirty ? (
            <span role="status" className="flex items-center gap-1.5 text-xs font-bold text-amber-800">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              {draftPersistence === 'local'
                ? 'پیش‌نویس منتشر نشده است و در این دستگاه ذخیره شد.'
                : 'پیش‌نویس در این دستگاه ذخیره نشد. برای حفظ تغییرات در فروشگاه، منتشر کن.'}
            </span>
          ) : (
            <span className="text-[11px] font-bold text-brand-deep">همه تغییرات منتشر شده است</span>
          )}
          <div className="ms-auto flex max-w-full flex-wrap gap-1 sm:gap-2">
            <button type="button" aria-controls="seller-appearance-preview" onClick={togglePreview}
              className="inline-flex min-h-11 items-center rounded-xl px-1.5 text-xs font-bold text-brand-deep hover:bg-brand-soft sm:px-3 xl:hidden">
              {previewVisible ? 'بازگشت به ویرایش' : 'دیدن پیش‌نمایش'}
            </button>
            <button
              type="button"
              onClick={handleRevert}
              disabled={!dirty || busy}
              className="min-h-11 rounded-xl bg-slate-100 px-2 text-xs font-bold text-slate-700 hover:bg-slate-200 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40 sm:px-4"
            >
              بازگردانی
            </button>
            <button
              type="button"
              onClick={handlePublish}
              disabled={!dirty || busy || !!invalidText}
              className="min-h-11 rounded-xl bg-brand-deep px-2 text-xs font-bold text-white hover:bg-brand-deep/90 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 sm:px-4"
            >
              {publishing ? 'در حال انتشار…' : 'ذخیره و انتشار'}
            </button>
          </div>
        </div>
      )}

    </div>
  );
};
