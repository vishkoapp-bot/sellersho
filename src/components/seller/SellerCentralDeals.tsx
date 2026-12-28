import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { getCentralDealCandidates, getCentralDeals } from '../../utils/centralDeals';
import { topicSelectionNeedsCategories } from '../../data/sellerTopics';
import { useSellerTopics } from './useSellerTopics';
import { PanelEmpty, PanelIssue, PanelLoading, inputDigits } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';

const filterModes = [
  { id: 'my_niches', label: 'موضوع‌های فروشگاه' },
  { id: 'manual', label: 'انتخاب دستی' },
  { id: 'all', label: 'همه پیشنهادها' },
] as const;
const actionClass = 'min-h-11 rounded-lg border px-3 py-2 text-sm font-bold hover:bg-brand-bg focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60';
const neutralAction = ' border-slate-200 bg-white text-slate-700';

export function SellerCentralDeals() {
  const { currentStore, products, niches, updateCentralDealsFilter, formatPrice, toPersianDigits } = useStore();
  const [search, setSearch] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [limit, setLimit] = useState(12);
  const [saving, setSaving] = useState(false);
  const { error } = useToast();
  const save = async (filter: typeof filterModes[number]['id'], productIds?: string[]) => {
    if (saving) return;
    setSaving(true);
    try {
      await updateCentralDealsFilter(filter, productIds);
      if (!productIds) { setSearch(''); setSelectedOnly(false); setLimit(12); }
    } catch {
      error('ذخیرهٔ پیشنهادهای ویژه تأیید نشد. دوباره تلاش کن.');
    } finally {
      setSaving(false);
    }
  };
  const mode = currentStore.centralDealsFilter || 'my_niches';
  const ids = currentStore.centralDealsProductIds || [];
  const candidates = getCentralDealCandidates(products);
  const { topics, failed, loading, retry } = useSellerTopics(niches, mode === 'my_niches' && topicSelectionNeedsCategories(currentStore.selectedNicheIds, niches));
  const preview = getCentralDeals(products, currentStore, topics);
  // Live (manual mode): the list is the current candidates PLUS previously
  // picked products that are no longer central deals; those carry a stale
  // badge and are not counted in the preview status line.
  const staleProducts = products.filter((product) =>
    ids.includes(product.id) && !candidates.some((candidate) => candidate.id === product.id));
  const staleIds = new Set(staleProducts.map((product) => product.id));
  const visible = (mode === 'manual' ? [...candidates, ...staleProducts] : preview).filter((product) =>
    product.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) &&
    (mode !== 'manual' || !selectedOnly || ids.includes(product.id)));

  return (
    <div className="space-y-4 pt-2">
      <fieldset disabled={saving} className="min-w-0">
        <legend className="merchant-line">پیشنهادهای قابل نمایش در فروشگاه
          <HelpExplainer title="پیشنهادهای سراسری" text="کالاهای موجود با نشان پیشنهاد ویژه یا بیش از ۱۰٪ تخفیف را انتخاب کن. تغییرها خودکار ذخیره می‌شوند." />
        </legend>
        <div className="merchant-tabs">
          {filterModes.map(item => (
            <button key={item.id} type="button" aria-pressed={mode === item.id}
              onClick={() => void save(item.id)}
              className="text-sm">
              {item.label}
            </button>
          ))}
        </div>
      </fieldset>
      {saving && <span role="status">در حال ذخیرهٔ پیشنهادها…</span>}
      {loading && <PanelLoading label="بررسی موضوع‌ها" rows={1} />}
      {failed && <PanelIssue retry={retry}>دریافت موضوع‌ها انجام نشد.</PanelIssue>}
      <p role="status" className="merchant-meta">
        {mode === 'manual' && preview.length === 0
          ? 'با انتخاب دست‌کم یک پیشنهاد موجود، این بخش در فروشگاه نمایش داده می‌شود.'
          : `${toPersianDigits(preview.length)} کالا در فروشگاه نمایش داده می‌شود.`}
      </p>
      <div className="space-y-2">
        <label htmlFor="seller-deal-search" className="block text-sm font-bold text-slate-800">جست‌وجوی پیشنهاد سراسری</label>
        <div className="merchant-search">
          <Search aria-hidden="true" size={20} />
          <input id="seller-deal-search" type="search" aria-label="جست‌وجوی پیشنهاد سراسری" value={search}
            onChange={event => { setSearch(inputDigits(event.target.value)); setLimit(12); }} />
        </div>
      </div>
      {mode === 'manual' && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-slate-700">
          <input type="checkbox" checked={selectedOnly} onChange={event => { setSelectedOnly(event.target.checked); setLimit(12); }}
            className="size-4 shrink-0 accent-brand-deep focus-visible:ring-2 focus-visible:ring-brand" />
          فقط کالاهای انتخاب‌شده
        </label>
        <button type="button" disabled={saving || ids.length === 0} aria-describedby={!ids.length ? 'seller-selection-status' : undefined}
          onClick={() => void save('manual', [])} className={actionClass + neutralAction}>پاک‌کردن انتخاب‌ها</button>
        {!ids.length && <span id="seller-selection-status" className="merchant-meta">هنوز کالایی انتخاب نکرده‌ای.</span>}
      </div>}
      {loading || failed ? null : visible.length === 0 ? (
        <PanelEmpty title="پیشنهادی پیدا نشد"
          detail={search || selectedOnly ? 'جست‌وجو یا فیلتر کالاهای انتخاب‌شده را پاک کن.' : candidates.length === 0 ? 'در حال حاضر پیشنهاد سراسری موجودی‌دار نداریم.' : 'برای انتخاب کالا، پیشنهادهای دیگر را هم ببین.'}
          action={search || selectedOnly ? <button type="button" className="merchant-link" onClick={() => { setSearch(''); setSelectedOnly(false); }}>پاک کردن فیلترها</button>
            : candidates.length > 0 && <button type="button" disabled={saving} className="merchant-link" onClick={() => void save('all')}>نمایش همهٔ پیشنهادها</button>} />
      ) : (
        <ul className="seller-tiles">
          {visible.slice(0, limit).map(product => {
            const Card = mode === 'manual' ? 'label' : 'div';
            return <li key={product.id} className="min-w-0">
            <Card className={`block h-full space-y-2 rounded-2xl border p-3 sm:p-3 ${mode === 'manual' ? 'cursor-pointer focus-within:ring-2 focus-within:ring-brand' : ''} ${mode === 'manual' && ids.includes(product.id) ? 'border-brand-border bg-brand-bg' : 'border-slate-200 bg-white'}`}>
              {product.image && <img src={product.image} alt="" loading="lazy" className="h-24 w-full object-contain" onError={event => { event.currentTarget.hidden = true; }} />}
              <span className="block break-words text-sm font-bold leading-6 text-slate-900">{product.title}</span>
              <span className="block text-sm font-bold tabular-nums text-slate-800">{formatPrice(product.price)} تومان</span>
              {mode === 'manual' && staleIds.has(product.id) && <span className="block rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-xs leading-5 text-amber-900">این کالا دیگر شرایط پیشنهاد ویژه را ندارد و در این بخش نمایش داده نمی‌شود.</span>}
              {mode === 'manual' && <span className="flex min-h-11 items-center gap-2 border-t border-slate-100 pt-1 text-xs font-bold text-slate-700">
                <input type="checkbox" aria-label={`پیشنهاد سراسری: ${product.title}`} checked={ids.includes(product.id)}
                  className="size-4 shrink-0 accent-brand-deep focus-visible:ring-2 focus-visible:ring-brand"
                  disabled={saving} onChange={event => void save('manual', event.target.checked ? [...new Set([...ids, product.id])] : ids.filter(id => id !== product.id))} />
                نمایش این کالا
              </span>}
            </Card>
            </li>;
          })}
        </ul>
      )}
      {visible.length > limit && <button type="button" onClick={() => setLimit(value => value + 12)} className={actionClass + neutralAction}>نمایش کالاهای بیشتر</button>}
    </div>
  );
}
