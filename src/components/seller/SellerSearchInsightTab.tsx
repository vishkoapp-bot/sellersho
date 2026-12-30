import { comingSoon } from './candidateAvailability';
import { useSellerProductDetails } from './SellerProductDetails';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import type { SearchInsightCatalogMatch } from '../../services/storeApi';
import { apiRequest } from '../../services/apiClient';
import { MerchantImage, PanelAction, PanelEmpty, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';

interface InsightTerm {
  term: string;
  searches: number;
  zeroResultSearches: number;
}

interface UnmetTerm extends InsightTerm {
  catalogMatches: SearchInsightCatalogMatch[];
}

interface LiveSearchInsight {
  topSearches: InsightTerm[];
  unmetInStore: UnmetTerm[];
  unmetCatalog: InsightTerm[];
}

function SearchCounts({ term }: { term: InsightTerm }) {
  const { toPersianDigits } = useStore();
  return <span className="text-xs leading-6 text-slate-600">{toPersianDigits(term.searches)} جست‌وجو · {toPersianDigits(term.zeroResultSearches)} بی‌نتیجه</span>;
}

function SearchDetails({ title, terms, empty }: { title: string; terms: InsightTerm[]; empty: string }) {
  return (
    <details className="merchant-fold group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg text-sm font-bold text-slate-900 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        {title}<ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-500 group-open:rotate-180" />
      </summary>
      {terms.length ? (
        <ul className="divide-y divide-slate-100 border-t border-slate-100 pb-2">
          {terms.map(term => (
            <li key={term.term} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
              <bdi className="min-w-0 break-words text-sm font-bold text-slate-800">{term.term}</bdi>
              <SearchCounts term={term} />
            </li>
          ))}
        </ul>
      ) : <p className="pb-3 text-sm text-slate-600">{empty}</p>}
    </details>
  );
}

export function SellerSearchInsightTab({ onShare }: { onShare?: () => void }) {
  const { currentStore, updateStoreActiveProducts } = useStore();
  const preview = useSellerProductDetails();
  const [data, setData] = useState<LiveSearchInsight>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState<string>();
  const [addFailed, setAddFailed] = useState<string>();
  const addPending = useRef(false);

  useEffect(() => {
    const request = new AbortController();
    const id = currentStore?.id;
    setData(undefined);
    setError('');
    if (!id) {
      setError('ابتدا یک فروشگاه انتخاب کن.');
      return;
    }
    apiRequest<LiveSearchInsight>(`/seller/search-insight?store_id=${encodeURIComponent(id)}`, { auth: true, signal: request.signal })
      .then(result => { if (!request.signal.aborted) setData(result); })
      .catch(() => { if (!request.signal.aborted) setError('گزارش جست‌وجوی مشتریان دریافت نشد.'); });
    return () => request.abort();
  }, [currentStore?.id, attempt]);

  const showcaseIds = currentStore.activeProductIds ?? [];
  const addToShowcase = async (productId: string) => {
    if (addPending.current || showcaseIds.includes(productId)) return;
    addPending.current = true;
    setAdding(productId);
    setAddFailed(undefined);
    try {
      const result = await updateStoreActiveProducts([...showcaseIds, productId], [productId]);
      if (!result.ok) setAddFailed(productId);
    } catch {
      setAddFailed(productId);
    } finally {
      addPending.current = false;
      setAdding(undefined);
    }
  };
  const topSearches = data?.topSearches ?? [];
  const unmetInStore = data?.unmetInStore ?? [];
  const unmetCatalog = data?.unmetCatalog ?? [];
  const hasData = topSearches.length > 0 || unmetInStore.length > 0 || unmetCatalog.length > 0;
  const retry = () => setAttempt(value => value + 1);
  return (
    <div className="merchant-stack">
      {preview.dialog}
      <PanelTitle title="جست‌وجوی مشتریان" subtitle="مشتری‌ها چه می‌خواهند و چه چیزی پیدا نمی‌کنند؟"
        help="عبارت‌هایی که مشتری‌ها در همین فروشگاه جست‌وجو کرده‌اند اینجا ثبت می‌شوند. کالاهای پیشنهادی از کاتالوگ مشترک هستند و با زدن افزودن، مستقیم در ویترین همین فروشگاه ثبت می‌شوند." />
      {error ? <PanelIssue retry={retry}>{error}</PanelIssue> : !data && <PanelLoading label="دریافت گزارش جست‌وجو" rows={3} />}
      {data && (hasData ? <>
        <section aria-labelledby="seller-unmet-searches" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <h3 id="seller-unmet-searches" className="text-base font-bold text-slate-900">جست‌وجوهای بی‌نتیجه در فروشگاه</h3>
          {unmetInStore.length ? (
            <ul className="space-y-2">
              {unmetInStore.map(term => (
                <li key={term.term} className="border-t border-brand-border py-3">
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <bdi className="min-w-0 break-words text-sm font-bold text-slate-900">{term.term}</bdi>
                    <SearchCounts term={term} />
                  </div>
                  {(term.catalogMatches ?? []).length ? (
                    <ul className="mt-2 grid gap-2 xl:grid-cols-2">
                      {term.catalogMatches.map(match => {
                        const inStore = showcaseIds.includes(match.productId);
                        return <li data-unavailable={match.inStock === false || undefined} key={match.productId} className="seller-inspect-row flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2">
                          {match.imageUrl ? <MerchantImage src={match.imageUrl} alt="" width={40} height={40} loading="lazy" className="size-10 shrink-0 rounded-lg bg-white object-contain" />
                            : <Search aria-hidden="true" className="size-5 shrink-0 text-slate-500" />}
                          <span className="min-w-0 flex-1 break-words text-sm font-bold text-slate-800">{preview.link({ id: match.productId, title: match.title, saved: inStore, unavailable: !inStore && match.inStock === false })}</span>
                          {inStore ? <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-800"><Check aria-hidden="true" className="size-4" /> در فروشگاه</span>
                            : <PanelAction secondary aria-label={`افزودن به ویترین، ${match.title}`}
                              pending={adding === match.productId} disabled={!!adding || match.inStock === false} onClick={() => void addToShowcase(match.productId)}>
                              {match.inStock === false ? comingSoon : <><Plus aria-hidden="true" size={16} /> افزودن به ویترین</>}
                            </PanelAction>}
                          {addFailed === match.productId && <p role="alert" className="basis-full text-xs leading-5 text-rose-800">افزودن کالا انجام نشد. دوباره تلاش کن.</p>}
                        </li>;
                      })}
                    </ul>
                  ) : <p className="mt-1 text-xs leading-6 text-slate-600">کالای مرتبطی در کاتالوگ سلرشو پیدا نشد.</p>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-600">جست‌وجوی بی‌نتیجه‌ای برای فروشگاه ثبت نشده است.</p>}
        </section>
        <div className="merchant-stack seller-terms">
        <SearchDetails title="عبارت‌های پرتکرار" terms={topSearches} empty="هنوز عبارت پرتکراری ثبت نشده است." />
        <SearchDetails title="جست‌وجوهای بدون کالا در کاتالوگ" terms={unmetCatalog} empty="موردی ثبت نشده است." />
        </div>
      </> : <PanelEmpty title="هنوز داده‌ای برای نمایش نیست." detail="با اولین جست‌وجوهای مشتریان، گزارش این صفحه به‌روز می‌شود."
        icon={<Search size={24} aria-hidden="true" />} action={<PanelAction arrow onClick={onShare ?? retry}>
          {onShare ? 'معرفی فروشگاه به مشتری‌ها' : 'تلاش دوباره'}</PanelAction>} />)}
    </div>
  );
}
