import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { adminApi } from '../../services/adminApi';
import { apiRequest } from '../../services/apiClient';
import { catalogApi } from '../../services/catalogApi';
import { homepageBannerPosition, homepageSelectionKey, homepageSelectionLimit } from '../../services/homepageApi';
import { toPersianDigits } from '../../utils/formatters';
import { useCursorList } from '../common/useCursorList';
import { useStore } from '../../context/StoreContext';

type Choice = { id: string; title: string; detail?: string };
const icon = 'grid size-11 shrink-0 place-items-center rounded-lg text-slate-700 hover:bg-brand-soft disabled:opacity-30';

export function HomepageItemPicker({ type, initial, selected, onChange }: { type: string; initial: string[]; selected: string[]; onChange: (selection: string[]) => void }) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const { publicStores, stores } = useStore();
  const key = homepageSelectionKey(type);
  const noun = key === 'productIds' ? 'کالا' : key === 'storeIds' ? 'ویترین' : 'بنر';
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 240);
    return () => clearTimeout(timer);
  }, [query]);

  const fetchPage = useCallback(async (cursor: string, signal: AbortSignal) => {
    if (key === 'productIds') {
      const page = await catalogApi.getProductsPage({ search, suggest: true, limit: 12 }, { cursor, signal });
      return { items: page.items.map(({ id, title, supplierName }): Choice => ({ id, title, detail: supplierName })), nextCursor: page.nextCursor ?? '' };
    }
    if (key === 'storeIds') {
      const params = new URLSearchParams({ q: search, limit: '12', status: 'active', ownerType: 'dropshipper' });
      if (cursor) params.set('cursor', cursor);
      const page = await apiRequest<{ items: { id: string; name: string; ownerName: string }[]; nextCursor?: string }>(`/admin/stores?${params}`, { auth: true, signal });
      return { items: page.items.map(({ id, name, ownerName }): Choice => ({ id, title: name, detail: ownerName })), nextCursor: page.nextCursor ?? '' };
    }
    const items = (await adminApi.getAdminBanners())
      .filter(banner => banner.position === homepageBannerPosition(type) && (!search || banner.title.includes(search)))
      .map(({ id, title, isActive }): Choice => ({ id, title, detail: isActive ? undefined : 'غیرفعال' }));
    return { items, nextCursor: '' };
  }, [key, search, type]);
  const list = useCursorList(fetchPage, `فهرست ${noun} دریافت نشد.`);
  useEffect(() => {
    if (list.items.length > 0) setNames(previous => ({ ...previous, ...Object.fromEntries(list.items.map(({ id, title }) => [id, title])) }));
  }, [list.items]);

  useEffect(() => {
    if (key !== 'productIds' || !initial.length) return;
    const controller = new AbortController();
    void catalogApi.getProductsPage({ ids: initial, limit: initial.length }, { signal: controller.signal }).then(page => {
      if (!controller.signal.aborted) setNames(previous => ({ ...previous, ...Object.fromEntries(page.items.map(({ id, title }) => [id, title])) }));
    }).catch(() => {});
    return () => controller.abort();
  }, [initial, key]);

  const titleOf = (id: string) => names[id] ?? (key === 'storeIds' ? (publicStores ?? stores).find(store => store.id === id)?.name : undefined) ?? id;
  function move(index: number, direction: -1 | 1) {
    const next = [...selected];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    onChange(next);
  }

  return <div className="space-y-2 sm:col-span-2">
    <div className="flex items-baseline justify-between gap-2 text-sm"><h4 className="font-bold">{noun}های انتخاب‌شده</h4><span className="text-xs text-slate-600">{toPersianDigits(selected.length)} از {toPersianDigits(homepageSelectionLimit)}</span></div>
    {selected.length > 0 && <ol className="divide-y divide-brand-border rounded-lg border border-brand-border bg-white">
      {selected.map((id, index) => <li key={id} className="flex min-w-0 items-center gap-1 px-2 text-sm">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{titleOf(id)}</span>
        <button type="button" className={icon} aria-label={`بالا بردن ${titleOf(id)}`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={15} aria-hidden="true" /></button>
        <button type="button" className={icon} aria-label={`پایین بردن ${titleOf(id)}`} disabled={index === selected.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15} aria-hidden="true" /></button>
        <button type="button" className={icon} aria-label={`حذف ${titleOf(id)} از بخش`} onClick={() => onChange(selected.filter(item => item !== id))}><X size={15} aria-hidden="true" /></button>
      </li>)}
    </ol>}
    <label className="block text-xs font-bold text-slate-700">جست‌وجوی {noun}
      <input type="search" value={query} maxLength={100} onChange={event => setQuery(event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-base sm:text-sm" />
    </label>
    {list.loading && <p role="status" className="text-xs text-slate-600">در حال دریافت…</p>}
    {list.error && <div role="alert" className="text-xs text-rose-800">{list.error} <button type="button" className="min-h-11 px-2 font-bold underline" onClick={list.retry}>تلاش دوباره</button></div>}
    {!list.loading && !list.error && list.items.length === 0 && <p className="text-xs text-slate-600">موردی پیدا نشد.</p>}
    {list.items.length > 0 && <ul className="max-h-60 divide-y divide-brand-border overflow-y-auto rounded-lg border border-brand-border bg-white">
      {list.items.map(item => <li key={item.id} className="flex min-w-0 items-center justify-between gap-2 px-2.5 text-sm">
        <div className="min-w-0 leading-5 [overflow-wrap:anywhere]">{item.title}{item.detail && <small className="block text-slate-600">{item.detail}</small>}</div>
        {selected.includes(item.id) ? <span className="flex min-h-11 shrink-0 items-center px-1 text-xs text-brand-deep">انتخاب شد</span> : <button type="button" className={icon} disabled={selected.length >= homepageSelectionLimit}
          aria-label={`افزودن ${item.title} به بخش`} onClick={() => { setNames(previous => ({ ...previous, [item.id]: item.title })); onChange([...selected, item.id]); }}><Plus size={16} aria-hidden="true" /></button>}
      </li>)}
    </ul>}
    {list.loadMore && !list.error && <button type="button" onClick={list.loadMore} disabled={list.pending} className="min-h-11 rounded-lg px-2 text-xs font-bold text-brand-deep hover:bg-brand-soft disabled:opacity-50">نمایش موارد بیشتر</button>}
  </div>;
}
