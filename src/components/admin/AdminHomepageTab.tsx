import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, History, Monitor, Pencil, Plus, RefreshCw } from 'lucide-react';
import { CENTRAL_SHOP_PATH } from '../../utils/platformHost';
import { catalogApi, type CategoryDto } from '../../services/catalogApi';
import { isContentTextValid, useContentLimits } from '../../services/contentPolicy';
import { ContentCounter } from '../common/ContentCounter';
import {
  homepageApi, homepageNumber, homepageSectionLabel, homepageSectionTypes, homepageSelection, homepageSelectionKey, homepageTileLayout,
  isEditableHomepageSection, sortHomepageSections, type HomepageSection, type HomepageSectionHistory,
} from '../../services/homepageApi';
import { toPersianDigits } from '../../utils/formatters';
import { AdminHomepagePreview } from './AdminHomepagePreview';
import { HomepageItemPicker } from './HomepageItemPicker';
import { SupplierDialog } from '../supplier/SupplierDialog';

const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-35';
const field = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900';

const countCap = (type: string) => type === 'product_carousel' ? 16 : type === 'product_grid' ? 24 : 50;
const supportsCount = (type: string) => type !== 'promo_banner' && type !== 'tile_grid';
const isProductSection = (type: string) => type === 'product_carousel' || type === 'product_grid';
type HomepagePublication = { kind: 'section'; section: HomepageSection; create: boolean }
  | { kind: 'order'; sections: HomepageSection[]; title: string; direction: -1 | 1 };

interface SectionEditProps {
  section: HomepageSection;
  busy: boolean;
  categories: CategoryDto[];
  onSave: (section: HomepageSection) => void;
  onCancel: () => void;
  onDraft?: (section: HomepageSection) => void;
}

function SectionEdit({ section, busy, categories, onSave, onCancel, onDraft }: SectionEditProps) {
  const type = section.sectionType;
  const { bannerTitle } = useContentLimits();
  const [title, setTitle] = useState(section.title ?? '');
  const validTitle = isContentTextValid(title, bannerTitle);
  const config = section.config ?? {};
  const form = useRef<HTMLFormElement>(null);
  const selectionKey = homepageSelectionKey(type);
  const [initialSelection] = useState(() => homepageSelection(config[selectionKey]));
  const [selected, setSelected] = useState(initialSelection ?? []);
  const [manual, setManual] = useState(initialSelection !== undefined);
  const category = typeof config.categorySlug === 'string' && config.categorySlug !== 'all' ? config.categorySlug : '';
  const hasOffset = type === 'store_carousel' || type === 'tile_grid';
  const hasBannerIndex = type === 'promo_banner';
  const readDraft = (element: HTMLFormElement, selection: string[], manualMode: boolean) => {
    const values = new FormData(element);
    const nextConfig = { ...config };
    if (isProductSection(type)) {
      const categorySlug = String(values.get('categorySlug') ?? '');
      if (categorySlug) nextConfig.categorySlug = categorySlug;
      else delete nextConfig.categorySlug;
    }
    if (supportsCount(type)) {
      const limit = homepageNumber(values.get('limit'), 1, countCap(type));
      if (limit === undefined) delete nextConfig.limit;
      else nextConfig.limit = limit;
    }
    if (hasOffset) nextConfig.offset = homepageNumber(values.get('offset'), 0, 999) ?? 0;
    if (hasBannerIndex) {
      const position = homepageNumber(values.get('index'), 1, 1000);
      if (position === undefined) delete nextConfig.index;
      else nextConfig.index = position - 1;
    }
    if (type === 'tile_grid') nextConfig.layout = homepageTileLayout(values.get('layout')) ?? 'quad';
    if (values.get('surface') === 'tinted') nextConfig.surface = 'tinted';
    else delete nextConfig.surface;
    if (isProductSection(type)) {
      if (values.has('includeUnavailable')) nextConfig.includeUnavailable = true;
      else delete nextConfig.includeUnavailable;
      const layout = values.get('productLayout');
      if (layout) nextConfig.productLayout = layout;
      else delete nextConfig.productLayout;
    }
    if (type === 'store_carousel') {
      if (values.get('storeLayout') === 'rail') nextConfig.storeLayout = 'rail';
      else delete nextConfig.storeLayout;
    }
    if (type === 'promo_banner' || type === 'secondary_slider') {
      if (values.get('bannerLayout') === 'wide') nextConfig.bannerLayout = 'wide';
      else delete nextConfig.bannerLayout;
    }
    if (manualMode) nextConfig[selectionKey] = selection;
    else delete nextConfig[selectionKey];
    return { ...section, title: String(values.get('title') ?? '').trim(), config: nextConfig, isActive: values.has('isActive') };
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!validTitle || (manual && !selected.length)) return;
    onSave(readDraft(event.currentTarget, selected, manual));
  };

  return (
    <form ref={form} onSubmit={submit} onChange={event => {
      const control = event.target;
      if ((control instanceof HTMLInputElement || control instanceof HTMLSelectElement) && control.name && control.name !== 'selectionMode') {
        onDraft?.(readDraft(event.currentTarget, selected, manual));
      }
    }} className="space-y-3 border-t border-slate-200 bg-slate-50 p-3 sm:p-4">
      <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold text-slate-700">
          عنوان نمایشی
          <input name="title" autoFocus value={title} onChange={event => setTitle(event.target.value)} aria-invalid={!validTitle} className={field} placeholder="عنوان پیش‌فرض بخش" />
          <ContentCounter value={title} limit={bannerTitle} />
        </label>
        <label className="grid gap-1 text-sm font-semibold text-slate-700">محتوای بخش
          <select name="selectionMode" value={manual ? 'manual' : 'auto'} className={field} onChange={event => {
            const next = event.target.value === 'manual';
            setManual(next);
            if (form.current) onDraft?.(readDraft(form.current, selected, next));
          }}><option value="auto">انتخاب خودکار</option><option value="manual">انتخاب دستی و ترتیب دلخواه</option></select>
        </label>
        {isProductSection(type) && <label hidden={manual} className={manual ? 'hidden' : 'grid gap-1 text-sm font-semibold text-slate-700'}>
          دسته‌بندی کالا
          <select name="categorySlug" defaultValue={category} className={field}>
            <option value="">همهٔ دسته‌ها</option>
            {category && !categories.some(item => item.slug === category) && <option value={category}>{category}</option>}
            {categories.map(item => <option key={item.slug} value={item.slug}>{item.title}</option>)}
          </select>
        </label>}
        <label className="grid gap-1 text-sm font-semibold text-slate-700">پس‌زمینهٔ بخش
          <select name="surface" defaultValue={config.surface === 'tinted' ? 'tinted' : ''} className={field}>
            <option value="">هم‌رنگ صفحه</option><option value="tinted">زمینهٔ سبز ملایم</option>
          </select>
        </label>
        {isProductSection(type) && <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <input type="checkbox" name="includeUnavailable" defaultChecked={config.includeUnavailable === true} />
          نمایش کالاهای ناموجود
        </label>}
        {isProductSection(type) && <label className="grid gap-1 text-sm font-semibold text-slate-700">چیدمان کالاها
          <select name="productLayout" defaultValue={typeof config.productLayout === 'string' ? config.productLayout : ''} className={field}>
            <option value="">پیش‌فرض بخش</option><option value="grid">شبکه‌ای</option><option value="carousel">ردیف افقی</option>
          </select>
        </label>}
        {type === 'store_carousel' && <label className="grid gap-1 text-sm font-semibold text-slate-700">چیدمان ویترین‌ها
          <select name="storeLayout" defaultValue={config.storeLayout === 'rail' ? 'rail' : ''} className={field}>
            <option value="">شبکه‌ای</option><option value="rail">ردیف افقی</option>
          </select>
        </label>}
        {(type === 'promo_banner' || type === 'secondary_slider') && <label className="grid gap-1 text-sm font-semibold text-slate-700">چیدمان بنر
          <select name="bannerLayout" defaultValue={config.bannerLayout === 'wide' ? 'wide' : ''} className={field}>
            <option value="">معمولی</option><option value="wide">تصویر تمام‌عرض</option>
          </select>
        </label>}
        {supportsCount(type) && <label className="grid gap-1 text-sm font-semibold text-slate-700">
          حداکثر تعداد نمایش
          <input type="number" name="limit" min="1" max={countCap(type)} defaultValue={homepageNumber(config.limit, 1, countCap(type)) ?? ''} className={field} placeholder="تعداد پیش‌فرض" />
        </label>}
        {hasOffset && <label hidden={manual} className={manual ? 'hidden' : 'grid gap-1 text-sm font-semibold text-slate-700'}>
          تعداد مواردی که از ابتدای فهرست رد می‌شوند
          <input type="number" name="offset" min="0" max="999" defaultValue={homepageNumber(config.offset, 0, 999) ?? 0} className={field} />
        </label>}
        {hasBannerIndex && <label hidden={manual} className={manual ? 'hidden' : 'grid gap-1 text-sm font-semibold text-slate-700'}>
          شمارهٔ بنر در جایگاه تبلیغاتی
          <input type="number" name="index" min="1" max="1000" defaultValue={homepageNumber(config.index, 0, 999) === undefined ? '' : Number(config.index) + 1} className={field} placeholder="همهٔ بنرهای تبلیغاتی" />
        </label>}
        {type === 'tile_grid' && <label className="grid gap-1 text-sm font-semibold text-slate-700">
          تعداد کاشی‌ها
          <select name="layout" defaultValue={homepageTileLayout(config.layout) ?? 'quad'} className={field}>
            <option value="double">دو کاشی</option><option value="triple">سه کاشی</option><option value="quad">چهار کاشی</option>
          </select>
        </label>}
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-700">
          <input name="isActive" type="checkbox" defaultChecked={section.isActive} className="size-4 accent-brand" />
          نمایش در صفحهٔ اصلی
        </label>
        {manual && <HomepageItemPicker type={type} initial={initialSelection ?? emptySelection} selected={selected} onChange={selection => {
          setSelected(selection);
          if (form.current) onDraft?.(readDraft(form.current, selection, true));
        }} />}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !validTitle || (manual && !selected.length)} className="inline-flex min-h-11 items-center rounded-lg bg-brand-deep px-4 text-sm font-bold text-white hover:bg-brand disabled:opacity-50">بررسی برای انتشار</button>
        <button type="button" disabled={busy} onClick={onCancel} className={action}>انصراف</button>
      </div>
    </form>
  );
}

interface SectionListProps {
  sections: HomepageSection[];
  busy?: boolean;
  editing?: string | null;
  categories?: CategoryDto[];
  onEdit?: (section: HomepageSection) => void;
  onMove?: (section: HomepageSection, direction: -1 | 1) => void;
  onSave?: (section: HomepageSection) => void;
  onCancel?: () => void;
  onDraft?: (section: HomepageSection) => void;
}

const emptySelection: string[] = [];

export function AdminHomepageSectionsListView({ sections, editing, categories = [], busy = false, onEdit, onMove, onSave, onCancel, onDraft }: SectionListProps) {
  const ordered = sortHomepageSections(sections);
  const available = ordered.filter(section => isEditableHomepageSection(section.sectionType));
  const retired = ordered.filter(section => !isEditableHomepageSection(section.sectionType));

  return (
    <>
      {available.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">بخشی برای صفحه اصلی ثبت نشده است.</p>}
      {available.length > 0 && <ol className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {available.map((section, index) => {
          const label = homepageSectionLabel(section.sectionType);
          const title = section.title?.trim() || label;
          const open = editing === section.id;
          return (
            <li key={section.id}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 sm:flex-nowrap sm:px-4">
                <span className="w-6 shrink-0 text-center text-sm font-bold tabular-nums text-slate-500" aria-label={'جایگاه ' + toPersianDigits(index + 1)}>{toPersianDigits(index + 1)}</span>
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <h3 className="text-sm font-extrabold text-slate-900">{title}</h3>
                  <p className="mt-0.5 text-xs leading-5 text-slate-600">{section.title ? `${label} · ` : ''}{homepageSectionTypes[section.sectionType as keyof typeof homepageSectionTypes].description}</p>
                </div>
                <span className={'rounded-md px-2 py-1 text-xs font-bold ' + (section.isActive ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600')}>
                  {section.isActive ? 'نمایان' : 'پنهان'}
                </span>
                {onEdit && onMove && <div className="flex w-full justify-end gap-1 sm:w-auto">
                  <button type="button" className={action + ' size-11 px-0'} aria-label={'بالا بردن ' + title} disabled={busy || !!editing || index === 0} onClick={() => onMove(section, -1)}><ArrowUp size={16} aria-hidden="true" /></button>
                  <button type="button" className={action + ' size-11 px-0'} aria-label={'پایین بردن ' + title} disabled={busy || !!editing || index === available.length - 1} onClick={() => onMove(section, 1)}><ArrowDown size={16} aria-hidden="true" /></button>
                  <button type="button" className={action} aria-label={'ویرایش ' + title} aria-expanded={open} disabled={busy || (!!editing && !open)} onClick={() => onEdit(section)}><Pencil size={15} aria-hidden="true" /> ویرایش</button>
                </div>}
              </div>
              {open && onSave && onCancel && <SectionEdit key={section.id} section={section} categories={categories} busy={busy} onSave={onSave} onCancel={onCancel} onDraft={onDraft} />}
            </li>
          );
        })}
      </ol>}
      {retired.length > 0 && <details className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
        <summary className="min-h-11 cursor-pointer py-2 font-bold">بخش‌های بازنشسته</summary>
        <ul className="space-y-1 px-2 pb-1">
          {retired.map(section => <li key={section.id}>{homepageSectionLabel(section.sectionType)}</li>)}
        </ul>
      </details>}
    </>
  );
}

export function AdminHomepageTab() {
  const [sections, setSections] = useState<HomepageSection[] | null>(null);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState<HomepageSection | null>(null);
  const [draft, setDraft] = useState<HomepageSection>();
  const [pending, setPending] = useState<HomepagePublication | null>(null);
  const [preview, setPreview] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRows, setHistoryRows] = useState<HomepageSectionHistory[] | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const confirmTitle = useId();
  const confirmDetail = useId();
  const editorOpener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void homepageApi.getAdminSections(controller.signal).then(setSections).catch(() => {
      if (!controller.signal.aborted) setError('خطا در دریافت بخش‌های صفحه اصلی');
    });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    let active = true;
    void catalogApi.getCategories().then(items => { if (active) setCategories(items); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const closeEditor = () => {
    setEditing(null);
    setCreating(null);
    setDraft(undefined);
    requestAnimationFrame(() => editorOpener.current?.focus());
  };

  const prepareSection = (section: HomepageSection) => {
    setError('');
    setMessage('');
    setDraft(section);
    setPending({ kind: 'section', section, create: !!creating });
  };

  const publishChange = async () => {
    if (busy || !pending) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (pending.kind === 'order') {
        await homepageApi.reorderSections(pending.sections.map(item => item.id));
        setSections(pending.sections);
        setMessage('ترتیب بخش‌ها منتشر شد.');
      } else {
        const { section, create } = pending;
        const { title, isActive, config } = section;
        if (create) {
          const { id } = await homepageApi.createSection({ sectionType: section.sectionType, title, isActive, config, sortOrder: section.sortOrder });
          if (!id) throw new Error('شناسهٔ بخش جدید دریافت نشد.');
          setSections(items => [...(items ?? []), { ...section, id }]);
        } else {
          await homepageApi.updateSection(section.id, { title, isActive, config });
          setSections(items => items?.map(item => item.id === section.id ? section : item) ?? null);
        }
        setMessage(isActive ? 'تغییرات بخش منتشر شد.' : 'بخش به‌صورت پنهان ذخیره شد.');
        closeEditor();
      }
      setPending(null);
    } catch {
      setError('اعمال تغییر انجام نشد. دوباره تلاش کنید.');
    } finally {
      setBusy(false);
    }
  };

  const previewSections = (pending?.kind === 'order' ? pending.sections : sections ?? []).map(item => item.id === draft?.id ? draft : item);
  if (creating) previewSections.push(draft ?? creating);

  const moveSection = (section: HomepageSection, direction: -1 | 1) => {
    const ordered = sortHomepageSections(sections ?? []);
    const editable = ordered.filter(item => isEditableHomepageSection(item.sectionType));
    const from = editable.findIndex(item => item.id === section.id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= editable.length) return;
    [editable[from], editable[to]] = [editable[to], editable[from]];
    let next = 0;
    const reordered = ordered.map((item, index) => ({
      ...(isEditableHomepageSection(item.sectionType) ? editable[next++] : item),
      sortOrder: (index + 1) * 10,
    }));
    setError('');
    setMessage('');
    setPending({ kind: 'order', sections: reordered, title: section.title?.trim() || homepageSectionLabel(section.sectionType), direction });
  };

  const dismissConfirmation = () => {
    if (busy) return;
    setError('');
    setPending(null);
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    setHistoryBusy(true);
    setHistoryError('');
    try {
      const page = await homepageApi.getHistory({ limit: 50 });
      setHistoryRows(page.history);
    } catch {
      setHistoryRows(null);
      setHistoryError('تاریخچهٔ تغییرات دریافت نشد. دوباره تلاش کنید.');
    } finally {
      setHistoryBusy(false);
    }
  };

  return (
    <section aria-labelledby="homepage-sections-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="homepage-sections-title" className="text-base font-extrabold text-slate-900">ترتیب و نمایش بخش‌ها</h2>
          <p className="mt-1 text-sm text-slate-600">بخش‌های پس از اسلایدر اصلی، دسته‌بندی‌ها و پیشنهادهای ویژه.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" aria-expanded={preview} className={action} onClick={() => setPreview(value => !value)}><Monitor size={16} aria-hidden="true" />{preview ? 'بستن پیش‌نمایش' : 'پیش‌نمایش صفحه'}</button>
          <button type="button" className={action} onClick={() => void openHistory()}><History size={16} aria-hidden="true" />تاریخچهٔ تغییرات</button>
          <a href={CENTRAL_SHOP_PATH} target="_blank" rel="noopener" className={action}>مشاهدهٔ فروشگاه <ExternalLink size={15} aria-hidden="true" /></a>
        </div>
      </div>
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{message}</p>}
      {error && !pending && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm font-bold text-rose-800">{error}</p>}
      {sections === null ? error ? (
        <button type="button" className={action} onClick={() => { setError(''); setAttempt(value => value + 1); }}><RefreshCw size={16} aria-hidden="true" /> تلاش دوباره</button>
      ) : <p role="status" className="p-3 text-sm text-slate-600">در حال بارگذاری…</p> : (
        <div className={`grid min-w-0 items-start gap-3 ${preview ? 'lg:grid-cols-[minmax(0,1fr)_minmax(20rem,0.85fr)]' : ''}`}>
          {preview && <div className="min-w-0 lg:order-2 lg:sticky lg:top-20"><AdminHomepagePreview sections={previewSections} editing={draft ?? creating ?? undefined} /></div>}
          <div className="min-w-0 space-y-3">
            <div className="flex justify-end">
              <button type="button" disabled={busy || !!editing || !!creating} className={action} onClick={() => {
                editorOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                setCreating({ id: 'homepage-new', sectionType: 'product_grid', sortOrder: Math.max(0, ...sections.map(item => item.sortOrder)) + 10, isActive: true });
                setError('');
                setMessage('');
              }}><Plus size={16} aria-hidden="true" /> افزودن بخش</button>
            </div>
            {creating && <div className="rounded-xl border border-brand-border bg-white">
              <label className="block space-y-1 px-3 py-2 text-sm font-bold">نوع بخش جدید
                <select disabled={busy} value={creating.sectionType} className={field} onChange={event => {
                  setCreating({ ...creating, sectionType: event.target.value });
                  setDraft(undefined);
                }}>
                  {Object.entries(homepageSectionTypes).map(([type, item]) => <option key={type} value={type}>{item.label}</option>)}
                </select>
              </label>
              <SectionEdit key={creating.sectionType} section={creating} categories={categories} busy={busy} onSave={prepareSection} onCancel={closeEditor} onDraft={setDraft} />
            </div>}
            <AdminHomepageSectionsListView sections={sections} editing={editing} categories={categories} busy={busy || !!creating}
              onEdit={section => {
                if (editing === section.id) { closeEditor(); return; }
                editorOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                setEditing(section.id);
                setDraft(section);
                setError('');
                setMessage('');
              }} onMove={moveSection} onSave={prepareSection} onCancel={closeEditor} onDraft={setDraft} />
          </div>
        </div>
      )}
      {pending && <SupplierDialog titleId={confirmTitle} descriptionId={confirmDetail} onDismiss={dismissConfirmation}>
        <div className="space-y-3">
          <h3 id={confirmTitle} className="text-base font-extrabold text-slate-900">{pending.kind === 'order' ? 'تأیید تغییر ترتیب' : 'تأیید تغییر صفحهٔ اصلی'}</h3>
          <p id={confirmDetail} className="text-sm leading-7 text-slate-700">
            {pending.kind === 'order'
              ? <>بخش «{pending.title}» یک جایگاه {pending.direction < 0 ? 'بالاتر' : 'پایین‌تر'} می‌رود. ترتیب جدید در سایت نمایش داده می‌شود.</>
              : <>بخش «{pending.section.title?.trim() || homepageSectionLabel(pending.section.sectionType)}» پس از تأیید در صفحهٔ اصلی {pending.section.isActive ? 'نمایش داده می‌شود' : 'پنهان می‌شود'}.</>}
          </p>
          {error && <p role="alert" className="text-sm font-bold text-rose-800">{error}</p>}
          {busy && <p role="status" className="text-sm text-slate-700">در حال اعمال تغییر…</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" autoFocus disabled={busy} className={action} onClick={dismissConfirmation}>بازگشت</button>
            <button type="button" disabled={busy} onClick={() => void publishChange()}
              className="inline-flex min-h-11 items-center rounded-lg bg-brand-deep px-4 text-sm font-bold text-white hover:bg-brand disabled:opacity-50">تأیید و اعمال</button>
          </div>
        </div>
      </SupplierDialog>}
      {historyOpen && <SupplierDialog titleId="homepage-history-title" onDismiss={() => { if (!historyBusy) setHistoryOpen(false); }}>
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-2">
            <div>
              <h3 id="homepage-history-title" className="text-base font-extrabold text-slate-900">تاریخچهٔ تغییرات صفحهٔ اصلی</h3>
              <p className="mt-1 text-xs leading-5 text-slate-600">آخرین تغییرات ثبت‌شده، همراه با مسئول و وضعیت انتشار.</p>
            </div>
            <button type="button" className={action + ' size-11 px-0'} disabled={historyBusy} onClick={() => void openHistory()} aria-label="تازه‌سازی تاریخچه"><RefreshCw size={16} aria-hidden="true" /></button>
          </div>
          {historyBusy && <p role="status" className="p-3 text-sm text-slate-600">در حال دریافت تاریخچه…</p>}
          {historyError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm font-bold text-rose-800">{historyError}</p>}
          {!historyBusy && !historyError && historyRows?.length === 0 && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">هنوز تغییری ثبت نشده است.</p>}
          {!historyBusy && historyRows && historyRows.length > 0 && <ol className="max-h-[55vh] space-y-2 overflow-y-auto">
            {historyRows.map(row => <li key={row.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{homepageSectionLabel(row.sectionType)}{row.title ? ` · ${row.title}` : ''}</strong>
                <span className="rounded-md bg-white px-2 py-1 text-xs font-bold text-slate-600">{row.action === 'created' ? 'ایجاد' : row.action === 'deleted' ? 'حذف' : row.action === 'restored' ? 'بازیابی' : 'ویرایش'}</span>
              </div>
              <p className="mt-1 text-xs leading-5 text-slate-600">{row.changedBy || 'مدیر'} · {row.changedAt ? new Date(row.changedAt).toLocaleString('fa-IR') : 'زمان نامشخص'}</p>
            </li>)}
          </ol>}
        </div>
      </SupplierDialog>}
    </section>
  );
}
