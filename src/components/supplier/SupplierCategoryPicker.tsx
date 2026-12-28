import { ProposalSelect } from './ProposalSelect';
import React, { useEffect, useState } from 'react';
import { fa, PanelAction, PanelLoading } from '../common/MerchantUI';
import { SupplierEmptyState } from './SupplierPanel';
import { catalogApi, CategoryDto } from '../../services/catalogApi';
export interface CategorySelection {
  isLeaf?: boolean;
  slug: string;
  title: string;
  path: { id: string; title: string; slug: string }[];
  pathDisplay: string;
}


export const SupplierCategoryPicker: React.FC<{ value: CategorySelection | null; onSelect: (cat: CategorySelection | null) => void; onCategoriesLoaded?: (categories: CategoryDto[]) => void; reloadSignal?: number }> = ({ value, onSelect, onCategoriesLoaded, reloadSignal = 0 }) => {
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    setLoading(true); setError(false);
    // onCategoriesLoaded shares the tree this picker already fetched with the propose form's
    // category suggester, so categories are never fetched twice. Optional: existing callers
    // are unaffected.
    // G5 half A: self-healing — up to 2 auto-retries with a short backoff
    // before settling into the error state. A healthy endpoint still issues
    // exactly one GET /categories. The failure is logged (status/message)
    // instead of swallowed, and the manual «تلاش مجدد» button stays the
    // final fallback. reloadSignal lets the propose form re-attempt the
    // fetch once when it first needs categories (title typed, tree empty).
    const attempt = () => {
      catalogApi.getCategories().then(data => {
        if (active) { setCategories(data); onCategoriesLoaded?.(data); setLoading(false); }
      }).catch((err: any) => {
        if (!active) return;
        console.error('[SupplierCategoryPicker] categories load failed', { status: err?.status, message: err?.message || String(err) });
        if (attempts < 2) {
          attempts += 1;
          timer = setTimeout(attempt, 500 * attempts);
        } else {
          setError(true); setLoading(false);
        }
      });
    };
    attempt();
    return () => { active = false; if (timer !== undefined) clearTimeout(timer); };
  }, [retry, reloadSignal]);
  const selectedPath = value?.path ?? [];
  const levels: CategoryDto[][] = [];
  let parent: string | null = null;
  const visited = new Set<string>();
  for (let depth = 0; depth <= selectedPath.length; depth++) {
    const options = categories.filter(c => (c.parentId ?? null) === parent).sort((a,b) => a.title.localeCompare(b.title, 'fa'));
    if (!options.length) break;
    levels.push(options);
    const selected = options.find(c => c.id === selectedPath[depth]?.id);
    if (!selected || visited.has(selected.id)) break;
    visited.add(selected.id); parent = selected.id;
  }
  const pick = (depth: number, id: string) => {
    const item = categories.find(c => c.id === id);
    const path = selectedPath.slice(0, depth);
    if (item) path.push({id: item.id, title: item.title, slug: item.slug});
    const last = path[path.length - 1];
    onSelect(last ? {slug: last.slug, title: last.title, path, pathDisplay: path.map(c => c.title).join(' / '), isLeaf: !categories.some(c => c.parentId === last.id)} : null);
  };
  const reload = () => setRetry(n => n + 1);
  if (loading) return <PanelLoading rows={1} label="در حال بارگذاری دسته‌ها…" />;
  if (error) return <div role="alert" className="supply-between">دریافت دسته‌ها ناموفق بود.
    <PanelAction secondary onClick={reload}>تلاش مجدد</PanelAction>
  </div>;
  if (!levels.length) return <SupplierEmptyState title="دسته‌ای در دسترس نیست." description="برای پیشنهاد کالا، فهرست دسته‌ها را دوباره دریافت کنید."
    action={<PanelAction secondary onClick={reload}>دریافت دسته‌ها</PanelAction>} />;
  return <div className="supply-form" dir="rtl">
    <div className="supply-pair">
      {levels.map((options, depth) => {
        const label = depth === 0 ? 'دستهٔ اصلی' : `زیردستهٔ ${fa(depth)}`;
        return <label key={depth} className="supply-field">{label}
          <ProposalSelect aria-label={label} value={selectedPath[depth]?.id ?? ''} onPick={next => pick(depth, next)}>
            <option value="">انتخاب کنید</option>
            {options.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
          </ProposalSelect>
        </label>;
      })}
    </div>
    {value && <p role="status" className="merchant-meta">{value.pathDisplay} · {value.isLeaf ? 'دسته‌بندی کامل شد' : 'زیردسته را انتخاب کنید'}</p>}
  </div>;
};
