import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Pencil, RefreshCw } from 'lucide-react';
import { catalogApi, type CategoryDto } from '../../services/catalogApi';
import {
  homepageApi, homepageNumber, homepageSectionLabel, homepageSectionTypes, homepageTileLayout,
  isEditableHomepageSection, sortHomepageSections, type HomepageSection,
} from '../../services/homepageApi';
import { toPersianDigits } from '../../utils/formatters';

const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-35';
const field = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900';

const countCap = (type: string) => type === 'product_carousel' ? 16 : type === 'product_grid' ? 24 : 50;
const supportsCount = (type: string) => type !== 'promo_banner' && type !== 'tile_grid';
const isProductSection = (type: string) => type === 'product_carousel' || type === 'product_grid';

interface SectionEditProps {
  section: HomepageSection;
  busy: boolean;
  categories: CategoryDto[];
  onSave: (section: HomepageSection) => void;
  onCancel: () => void;
}

function SectionEdit({ section, busy, categories, onSave, onCancel }: SectionEditProps) {
  const type = section.sectionType;
  const config = section.config ?? {};
  const category = typeof config.categorySlug === 'string' && config.categorySlug !== 'all' ? config.categorySlug : '';
  const hasOffset = type === 'store_carousel' || type === 'tile_grid';
  const hasBannerIndex = type === 'promo_banner';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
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
    onSave({ ...section, title: String(values.get('title') ?? '').trim(), config: nextConfig, isActive: values.has('isActive') });
  };

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-slate-200 bg-slate-50 p-3 sm:p-4">
      <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold text-slate-700">
          عنوان نمایشی
          <input name="title" autoFocus defaultValue={section.title || ''} maxLength={200} className={field} placeholder="عنوان پیش‌فرض بخش" />
        </label>
        {isProductSection(type) && <label className="grid gap-1 text-sm font-semibold text-slate-700">
          دسته‌بندی کالا
          <select name="categorySlug" defaultValue={category} className={field}>
            <option value="">همهٔ دسته‌ها</option>
            {category && !categories.some(item => item.slug === category) && <option value={category}>{category}</option>}
            {categories.map(item => <option key={item.slug} value={item.slug}>{item.title}</option>)}
          </select>
        </label>}
        {supportsCount(type) && <label className="grid gap-1 text-sm font-semibold text-slate-700">
          حداکثر تعداد نمایش
          <input type="number" name="limit" min="1" max={countCap(type)} defaultValue={homepageNumber(config.limit, 1, countCap(type)) ?? ''} className={field} placeholder="تعداد پیش‌فرض" />
        </label>}
        {hasOffset && <label className="grid gap-1 text-sm font-semibold text-slate-700">
          تعداد مواردی که از ابتدای فهرست رد می‌شوند
          <input type="number" name="offset" min="0" max="999" defaultValue={homepageNumber(config.offset, 0, 999) ?? 0} className={field} />
        </label>}
        {hasBannerIndex && <label className="grid gap-1 text-sm font-semibold text-slate-700">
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
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="inline-flex min-h-11 items-center rounded-lg bg-brand-deep px-4 text-sm font-bold text-white hover:bg-brand disabled:opacity-50">{busy ? 'در حال ذخیره…' : 'ذخیرهٔ تغییرات'}</button>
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
}

export function AdminHomepageSectionsListView({ sections, editing, categories = [], busy = false, onEdit, onMove, onSave, onCancel }: SectionListProps) {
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
              {open && onSave && onCancel && <SectionEdit key={section.id} section={section} categories={categories} busy={busy} onSave={onSave} onCancel={onCancel} />}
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
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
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
    requestAnimationFrame(() => editorOpener.current?.focus());
  };

  const saveSection = async (section: HomepageSection) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { title, isActive, config } = section;
      await homepageApi.updateSection(section.id, { title, isActive, config });
      setSections(items => items?.map(item => item.id === section.id ? section : item) ?? null);
      setMessage('تغییرات ذخیره شد.');
      closeEditor();
    } catch {
      setError('ذخیرهٔ بخش انجام نشد. دوباره تلاش کنید.');
    } finally {
      setBusy(false);
    }
  };

  const moveSection = async (section: HomepageSection, direction: -1 | 1) => {
    const ordered = sortHomepageSections(sections ?? []);
    const editable = ordered.filter(item => isEditableHomepageSection(item.sectionType));
    const from = editable.findIndex(item => item.id === section.id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= editable.length) return;
    [editable[from], editable[to]] = [editable[to], editable[from]];
    let next = 0;
    const reordered = ordered.map(item => isEditableHomepageSection(item.sectionType) ? editable[next++] : item);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await homepageApi.reorderSections(reordered.map(item => item.id));
      setSections(reordered.map((item, index) => ({ ...item, sortOrder: (index + 1) * 10 })));
      setMessage('ترتیب بخش‌ها ذخیره شد.');
    } catch {
      setError('ترتیب بخش‌ها ذخیره نشد. دوباره تلاش کنید.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="homepage-sections-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="homepage-sections-title" className="text-base font-extrabold text-slate-900">ترتیب و نمایش بخش‌ها</h2>
          <p className="mt-1 text-sm text-slate-600">بخش‌های پس از اسلایدر اصلی، دسته‌بندی‌ها و پیشنهادهای ویژه.</p>
        </div>
        <a href="/" target="_blank" rel="noopener" className={action}>مشاهدهٔ صفحهٔ اصلی <ExternalLink size={15} aria-hidden="true" /></a>
      </div>
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{message}</p>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm font-bold text-rose-800">{error}</p>}
      {sections === null ? error ? (
        <button type="button" className={action} onClick={() => { setError(''); setAttempt(value => value + 1); }}><RefreshCw size={16} aria-hidden="true" /> تلاش دوباره</button>
      ) : <p role="status" className="p-3 text-sm text-slate-600">در حال بارگذاری…</p> : (
        <AdminHomepageSectionsListView sections={sections} editing={editing} categories={categories} busy={busy}
          onEdit={section => {
            if (editing === section.id) { closeEditor(); return; }
            editorOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setEditing(section.id);
            setError('');
            setMessage('');
          }} onMove={(section, direction) => void moveSection(section, direction)} onSave={section => void saveSection(section)} onCancel={closeEditor} />
      )}
    </section>
  );
}
