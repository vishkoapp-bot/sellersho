import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { adminApi } from '../../services/adminApi';
import { AdminContentLimits } from './AdminContentLimits';
import { ContentCounter } from '../common/ContentCounter';
import { CONTENT_LIMIT_PREFIX, DEFAULT_CONTENT_LIMITS, contentLimitsFrom, isContentTextValid, isPlainTextValid, type ContentLimits } from '../../services/contentPolicy';
import { siteContentApi, parseFaqItems, type FaqItem, type StaticPageContent } from '../../services/siteContentApi';
import { STATIC_PAGE_PATHS } from '../../utils/routing';
import type { StaticPageKey } from '../../context/storeContextTypes';

const card = 'min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';
const input = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-brand';
const button = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-bold text-slate-700 focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50';
const saveButton = 'min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50';

type FooterField = { key: string; label: string; type?: 'tel' | 'email' | 'multiline' };
const footerGroups: Array<{ title: string; fields: FooterField[] }> = [
  { title: 'معرفی و حقوق سایت', fields: [
    { key: 'footer.about_text', label: 'متن معرفی سلرشو', type: 'multiline' },
    { key: 'footer.copyright', label: 'متن حقوق سایت' },
  ] },
  { title: 'ارتباط با ما', fields: [
    { key: 'footer.phone', label: 'تلفن پشتیبانی', type: 'tel' },
    { key: 'footer.email', label: 'ایمیل پشتیبانی', type: 'email' },
  ] },
  { title: 'عنوان پیوندهای پایین صفحه', fields: [
    { key: 'footer.link_about', label: 'درباره سلرشو' },
    { key: 'footer.link_faq', label: 'پرسش‌های متداول' },
    { key: 'footer.link_terms', label: 'قوانین و مهلت تست' },
    { key: 'footer.link_privacy', label: 'حریم خصوصی' },
    { key: 'footer.link_license', label: 'مجوزها و نمادها' },
    { key: 'footer.link_supplier', label: 'همکاری تأمین‌کننده' },
    { key: 'footer.link_dropship', label: 'راه‌اندازی ویترین دراپ‌شیپینگ' },
    { key: 'footer.link_warehouse', label: 'ورود عملیات انبار' },
  ] },
];
const footerKeys = new Set(footerGroups.flatMap(group => group.fields.map(field => field.key)));

export function flattenSiteContent(content: Record<string, unknown>, prefix = ''): Array<{ key: string; value: string }> {
  return Object.entries(content).flatMap(([segment, value]) => {
    const key = prefix ? `${prefix}.${segment}` : segment;
    if (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0) {
      return flattenSiteContent(value as Record<string, unknown>, key);
    }
    return [{ key, value: typeof value === 'string' ? value : JSON.stringify(value) ?? '' }];
  });
}

export function AdminSiteContentListView({ content }: { content: Record<string, unknown> }) {
  const rows = flattenSiteContent(content);
  if (!rows.length) return <p className="text-sm text-slate-600">محتوایی ثبت نشده است.</p>;
  return <dl className="divide-y divide-slate-200 text-sm">
    {rows.map(row => <div key={row.key} className="space-y-1 py-2 [overflow-wrap:anywhere]">
      <dt className="font-bold text-slate-700"><bdi>{row.key}</bdi></dt>
      <dd className="whitespace-pre-wrap text-slate-600"><bdi>{row.value || '—'}</bdi></dd>
    </div>)}
  </dl>;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function CmsPanel<T>({ load, children }: { load: () => Promise<T>; children: (data: T) => ReactNode }) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let mounted = true;
    void load().then(result => { if (mounted) setData(result); }).catch(cause => {
      if (mounted) setError(errorMessage(cause, 'دریافت اطلاعات انجام نشد.'));
    });
    return () => { mounted = false; };
  }, [attempt, load]);
  if (error) return <div className="space-y-2">
    <p role="alert" className="text-sm text-rose-800">{error}</p>
    <button type="button" className={button} onClick={() => { setError(''); setAttempt(value => value + 1); }}>تلاش دوباره</button>
  </div>;
  if (data === undefined) return <p role="status" className="text-sm text-slate-600">در حال بارگذاری…</p>;
  return children(data);
}

function FooterEditor({ content, limits }: { content: Record<string, unknown>; limits: ContentLimits }) {
  const maxLength = (key: string) => key === 'footer.about_text' ? limits.longDescription
    : key === 'footer.copyright' ? limits.shortDescription : ['footer.phone', 'footer.email'].includes(key) ? 200 : limits.bannerTitle;
  const rows = flattenSiteContent(content);
  const [saved, setSaved] = useState<Record<string, string>>(() => Object.fromEntries(rows.filter(row => footerKeys.has(row.key)).map(row => [row.key, row.value])));
  const [draft, setDraft] = useState(saved);
  const [pending, setPending] = useState(false);
  const [savedMessage, setSavedMessage] = useState(false);
  const [error, setError] = useState('');
  const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== (saved[key] ?? '')));
  const unsaved = Object.keys(changes).length > 0;
  const legacy = Object.fromEntries(rows.filter(row => !footerKeys.has(row.key) && !row.key.startsWith(CONTENT_LIMIT_PREFIX)).map(row => [row.key, row.value]));

  const change = (key: string, value: string) => {
    setDraft(current => ({ ...current, [key]: value }));
    setSavedMessage(false);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!unsaved || pending) return;
    if (Object.entries(changes).some(([key, value]) => ['footer.phone', 'footer.email'].includes(key)
      ? !isPlainTextValid(value, 200) || value.includes('://')
      : !isContentTextValid(value, maxLength(key)))) {
      setError('متن یا طول یکی از فیلدهای پایین صفحه معتبر نیست.');
      return;
    }
    setPending(true);
    setError('');
    setSavedMessage(false);
    try {
      const response = await adminApi.updateAdminSiteContent(changes);
      if (response?.success !== true) throw new Error('تأیید ذخیره از سرور دریافت نشد.');
      siteContentApi.clearCache();
      setSaved(draft);
      setSavedMessage(true);
    } catch (cause) {
      setError(errorMessage(cause, 'ذخیره پایین صفحه انجام نشد.'));
    } finally {
      setPending(false);
    }
  };

  return <>
    {rows.length === 0 && <p className="text-sm text-slate-600">محتوایی ثبت نشده است.</p>}
    <form aria-label="پایین صفحهٔ سایت اصلی" onSubmit={save} className="space-y-4">
      <p className="text-xs leading-6 text-slate-600">فیلد خالی مقدار پیش‌فرض سایت را نمایش می‌دهد.</p>
      <fieldset disabled={pending} className="min-w-0 space-y-4">
        {footerGroups.map(group => <fieldset key={group.title} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-bold text-slate-800">{group.title}</legend>
          {group.fields.map(field => <label key={field.key} className={`min-w-0 space-y-1 text-sm text-slate-700 ${field.type === 'multiline' ? 'sm:col-span-2' : ''}`}>
            <span>{field.label}</span>
            {field.type === 'multiline'
              ? <textarea name={field.key} value={draft[field.key] ?? ''} onChange={event => change(field.key, event.target.value)} rows={3} className={input} />
              : <input name={field.key} value={draft[field.key] ?? ''} onChange={event => change(field.key, event.target.value)}
                type={field.type ?? 'text'} dir={field.type ? 'ltr' : 'auto'} className={input} />}
            <ContentCounter value={draft[field.key] ?? ''} limit={maxLength(field.key)} allowContact={field.type === 'email' || field.type === 'tel'} />
          </label>)}
        </fieldset>)}
        <button type="submit" disabled={!unsaved} className={saveButton}>{pending ? 'در حال ذخیره…' : 'ذخیره پایین صفحه'}</button>
      </fieldset>
      {savedMessage && <p role="status" className="text-sm text-emerald-800">پایین صفحه ذخیره شد.</p>}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </form>
    {Object.keys(legacy).length > 0 && <details className="rounded-lg border border-slate-200 px-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold text-slate-700">تنظیمات ذخیره‌شده بدون محل نمایش</summary>
      <AdminSiteContentListView content={legacy} />
    </details>}
  </>;
}

function FaqFields({ items, onChange, limits }: { items: FaqItem[]; limits: ContentLimits; onChange: (items: FaqItem[]) => void }) {
  const update = (index: number, key: 'q' | 'a', value: string) => {
    onChange(items.map((item, i) => i === index ? { ...item, [key]: value } : item));
  };
  return <div className="space-y-3">
    {items.map((item, index) => <fieldset key={index} className="min-w-0 space-y-2 rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-xs font-bold text-slate-700">پرسش {new Intl.NumberFormat('fa-IR').format(index + 1)}</legend>
      <label className="block space-y-1 text-sm">پرسش
        <input name={`question-${index}`} required value={item.q} onChange={event => update(index, 'q', event.target.value)} className={input} />
        <ContentCounter value={item.q} limit={limits.shortDescription} />
      </label>
      <label className="block space-y-1 text-sm">پاسخ
        <textarea rows={2} required value={item.a} onChange={event => update(index, 'a', event.target.value)} className={input} />
        <ContentCounter value={item.a} limit={limits.longDescription} />
      </label>
      <button type="button" className={button} onClick={() => onChange(items.filter((_, i) => i !== index))}>حذف این پرسش</button>
    </fieldset>)}
    <button type="button" className={button} disabled={items.length >= 100} onClick={() => onChange([...items, { q: '', a: '' }])}>افزودن پرسش</button>
  </div>;
}

function StaticPageEditor({ page, onSaved, limits }: { page: StaticPageContent; limits: ContentLimits; onSaved: (page: StaticPageContent) => void }) {
  const [draft, setDraft] = useState(page);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const changes = {
    title: draft.title !== page.title ? draft.title.trim() : undefined,
    content: draft.content !== page.content ? draft.content : undefined,
    sortOrder: draft.sortOrder !== page.sortOrder ? draft.sortOrder : undefined,
    isActive: draft.isActive !== page.isActive ? draft.isActive : undefined,
  };
  const unsaved = Object.values(changes).some(value => value !== undefined);
  const publicPath = Object.hasOwn(STATIC_PAGE_PATHS, page.key) ? STATIC_PAGE_PATHS[page.key as StaticPageKey] : undefined;
  const isFaq = page.key === 'faq';
  const faqItems = isFaq ? parseFaqItems(draft.content) : null;
  const change = (patch: Partial<StaticPageContent>) => {
    setDraft(current => ({ ...current, ...patch }));
    setSaved(false);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!unsaved || pending) return;
    if (!draft.title.trim() || !Number.isInteger(draft.sortOrder) || (changes.title !== undefined && !isContentTextValid(draft.title, limits.bannerTitle))) {
      setError('عنوان صفحه و ترتیب معتبر وارد کنید.');
      return;
    }
    if (changes.content !== undefined && !isFaq && !isPlainTextValid(draft.content, limits.longDescription)) {
      setError('متن صفحه را بدون کد و در محدودهٔ مجاز وارد کنید.');
      return;
    }
    if (isFaq && changes.content !== undefined && (!faqItems || faqItems.length > 100 || faqItems.some(item =>
      !item.q.trim() || !item.a.trim() || !isContentTextValid(item.q, limits.shortDescription) || !isContentTextValid(item.a, limits.longDescription)))) {
      setError('برای هر پرسش، متن پرسش و پاسخ را در محدودهٔ مجاز و بدون کد یا پیوند وارد کنید.');
      return;
    }
    setPending(true);
    setError('');
    setSaved(false);
    try {
      const response = await adminApi.updateAdminStaticPage(page.key, changes);
      if (response?.success !== true) throw new Error('تأیید ذخیره از سرور دریافت نشد.');
      siteContentApi.clearCache();
      const updated = { ...draft, title: draft.title.trim() };
      setDraft(updated);
      onSaved(updated);
      setSaved(true);
    } catch (cause) {
      setError(errorMessage(cause, 'ذخیره صفحه انجام نشد.'));
    } finally {
      setPending(false);
    }
  };

  return <details data-page={page.key} className="min-w-0 rounded-lg border border-slate-200 px-3">
    <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold text-slate-800 [overflow-wrap:anywhere]">
      {page.title || page.key}
      <span className="ms-2 text-xs font-normal text-slate-600">{page.isActive ? 'منتشرشده' : 'غیرفعال'}</span>
    </summary>
    <form onSubmit={save} className="space-y-3 pb-3">
      {publicPath && page.isActive && <a href={publicPath} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-bold text-brand-deep underline">مشاهده در سایت</a>}
      {!publicPath && <p className="text-xs text-slate-600">این صفحه از زبانه‌های راهنمای خرید قابل مشاهده است.</p>}
      <fieldset disabled={pending} className="min-w-0 space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
          <label className="min-w-0 space-y-1 text-sm">عنوان صفحه
            <input name="title" required value={draft.title} onChange={event => change({ title: event.target.value })} className={input} />
            <ContentCounter value={draft.title} limit={limits.bannerTitle} />
          </label>
          <label className="min-w-0 space-y-1 text-sm">ترتیب نمایش
            <input name="sortOrder" type="number" required min={-2147483648} max={2147483647}
              value={Number.isNaN(draft.sortOrder) ? '' : draft.sortOrder} onChange={event => change({ sortOrder: event.target.valueAsNumber })} className={input} />
          </label>
        </div>
        {isFaq && <p className="text-xs leading-6 text-slate-600">پرسش‌ها و پاسخ‌های منتشرشده در سایت اصلی و همهٔ ویترین‌هایی که بخش پرسش‌های متداول را فعال کرده‌اند نمایش داده می‌شود.</p>}
        {isFaq && faqItems !== null ? <FaqFields limits={limits} items={faqItems} onChange={items => change({ content: JSON.stringify(items) })} /> : (
          <label className="block space-y-1 text-sm">
            {isFaq ? 'پرسش‌های ذخیره‌شده (JSON)' : 'متن صفحه'}
            {isFaq && <span className="block text-xs text-rose-800">قالب ذخیره‌شده نیاز به اصلاح دارد.</span>}
            <textarea name="content" rows={6} value={draft.content} onChange={event => change({ content: event.target.value })} className={input} />
            {!isFaq && <ContentCounter value={draft.content} limit={limits.longDescription} allowContact />}
          </label>
        )}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="isActive" checked={draft.isActive} onChange={event => change({ isActive: event.target.checked })} />
          انتشار در راهنمای خرید
        </label>
        <button type="submit" disabled={!unsaved} className={saveButton}>{pending ? 'در حال ذخیره…' : 'ذخیره صفحه'}</button>
      </fieldset>
      {saved && <p role="status" className="text-sm text-emerald-800">صفحه ذخیره شد.</p>}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </form>
  </details>;
}

function StaticPagesEditor({ pages, limits }: { pages: StaticPageContent[]; limits: ContentLimits }) {
  const [items, setItems] = useState(pages);
  if (!items.length) return <p className="text-sm text-slate-600">صفحه‌ای برای ویرایش ثبت نشده است.</p>;
  return [...items].sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key)).map(page => (
    <StaticPageEditor key={page.key} limits={limits} page={page} onSaved={updated => setItems(current => current.map(item => item.key === updated.key ? updated : item))} />
  ));
}

export function AdminSiteContentTab() {
  const [limits, setLimits] = useState(DEFAULT_CONTENT_LIMITS);
  const loadContent = useCallback(async () => {
    const content = await adminApi.getAdminSiteContent();
    setLimits(contentLimitsFrom(content));
    return content;
  }, []);
  return <div className="space-y-3">
    <CmsPanel load={loadContent}>{content => <>
      <AdminContentLimits initial={limits} onSave={setLimits} />
      <section className={card} aria-labelledby="cms-footer-title">
        <h2 id="cms-footer-title" className="text-sm font-bold text-slate-900">پایین صفحهٔ سایت اصلی</h2>
        <FooterEditor content={content} limits={limits} />
      </section>
    </>}</CmsPanel>
    <section className={card} aria-labelledby="cms-pages-title">
      <h2 id="cms-pages-title" className="text-sm font-bold text-slate-900">صفحات راهنمای خرید و پرسش‌های متداول ویترین‌ها</h2>
      <CmsPanel load={adminApi.getAdminStaticPages}>{pages => <StaticPagesEditor pages={pages} limits={limits} />}</CmsPanel>
    </section>
  </div>;
}
