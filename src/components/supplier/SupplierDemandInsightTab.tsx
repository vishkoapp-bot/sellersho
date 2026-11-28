import { useCallback, useRef, useState } from 'react';
import { ChartNoAxesCombined, Lightbulb, Plus, Search } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { supplierApi } from '../../services/supplierApi';
import { normalizePersianText } from '../../utils/routing';
import { SupplierEmptyState, SupplierResourceState } from './SupplierResourceState';
import { SupplierSectionHeading } from './SupplierSectionHeading';
import { useSupplierResource } from './useSupplierResource';

const WINDOWS = [
  { days: 7, label: '۷ روز اخیر' },
  { days: 30, label: '۳۰ روز اخیر' },
  { days: 90, label: '۹۰ روز اخیر' },
] as const;
const SECTIONS = [
  { id: 'demand', label: 'جستجوهای مرتبط', icon: Search, description: 'تعداد جستجو در بازار و جستجوهایی که هیچ نتیجه‌ای نشان نداده‌اند.', empty: 'جستجوی مرتبط قابل‌نمایشی در این بازه وجود ندارد.' },
  { id: 'opportunities', label: 'فرصت‌های تأمین', icon: Lightbulb, description: 'برای این جستجوهای مرتبط با برندها یا دسته‌هایت، کالای فعالی در فهرست بازار پیدا نشد.', empty: 'در این بازه فرصتی برای پیشنهاد کالا پیدا نشد.' },
  { id: 'trend', label: 'روند فروش', icon: ChartNoAxesCombined, description: 'تعداد واحدهای فروخته‌شده در سفارش‌های پرداخت‌شده با دورهٔ قبلیِ هم‌طول مقایسه می‌شود.', empty: 'داده‌ای برای مقایسهٔ فروش در این بازه وجود ندارد.' },
] as const;

const normalizeFilter = (value: string) => normalizePersianText(value).replace(/[\s\u200c]+/g, ' ').trim().toLocaleLowerCase('fa-IR');

const CLEAR_BUTTON = 'min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

function SearchMetrics({ searches, zeroResultSearches }: { searches: number; zeroResultSearches: number }) {
  const { toPersianDigits } = useStore();
  return (
    <dl className="grid shrink-0 grid-cols-2 gap-2 text-sm sm:min-w-52">
      <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
        <dt className="text-xs text-slate-600">جستجو</dt>
        <dd className="mt-0.5 font-extrabold tabular-nums text-slate-900">{toPersianDigits(searches)}</dd>
      </div>
      <div className={`rounded-lg px-2.5 py-1.5 ${zeroResultSearches > 0 ? 'bg-amber-50 text-amber-950' : 'bg-slate-50 text-slate-700'}`}>
        <dt className="text-xs">بی‌نتیجه</dt>
        <dd className="mt-0.5 font-extrabold tabular-nums">{toPersianDigits(zeroResultSearches)}</dd>
      </div>
    </dl>
  );
}

export function SupplierDemandInsightTab({ onPropose }: { onPropose?: () => void }) {
  const { toPersianDigits } = useStore();
  const [days, setDays] = useState<(typeof WINDOWS)[number]['days']>(30);
  const [active, setActive] = useState<(typeof SECTIONS)[number]>(SECTIONS[0]);
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const load = useCallback(() => supplierApi.getSearchInsight(days), [days]);
  const { data, loading, error, reload } = useSupplierResource(load);

  const topDemand = data?.topDemand ?? [];
  const opportunities = data?.unmetInScope ?? [];
  const trend = data?.ownProductTrend ?? [];
  const counts = { demand: topDemand.length, opportunities: opportunities.length, trend: trend.length };
  const hasData = counts.demand + counts.opportunities + counts.trend > 0;
  const filter = normalizeFilter(query);
  const matches = (value: string) => normalizeFilter(value).includes(filter);
  const visibleDemand = topDemand.filter(item => matches(item.term) || item.matchedProducts?.some(product => matches(product.title)));
  const visibleOpportunities = opportunities.filter(item => matches(item.term) || item.scopeMatches?.some(scope => matches(scope.name)));
  const visibleTrend = trend.filter(item => matches(item.title));
  const visibleCount = { demand: visibleDemand.length, opportunities: visibleOpportunities.length, trend: visibleTrend.length }[active.id];
  const hasFilteredOutResults = counts[active.id] > 0 && !!filter;
  const ActiveIcon = active.icon;

  return (
    <div className="space-y-4 pb-6 sm:space-y-5">
      <SupplierSectionHeading
        title="تقاضای بازار"
        description="جستجوهای بازار سلرشو را که با کالاها، دسته‌ها یا برندهایت مرتبط‌اند ببین."
        icon={<Search />}
        action={(
          <div role="group" aria-label="بازهٔ زمانی تقاضا" className="grid w-full grid-cols-3 gap-1 rounded-2xl border border-[#e6e2f0] bg-[#f8f6fc] p-1 sm:w-auto">
            {WINDOWS.map(window => (
              <button
                key={window.days}
                type="button"
                aria-pressed={days === window.days}
                onClick={() => setDays(window.days)}
                className={`min-h-11 rounded-xl px-1.5 text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:px-3 ${days === window.days ? 'bg-[#382660] text-white' : 'text-slate-700 hover:bg-brand-soft'}`}
              >
                {window.label}
              </button>
            ))}
          </div>
        )}
      />

      <SupplierResourceState loading={loading} error={error} retry={reload} />
      {!loading && !error && data && (hasData ? (
        <>
          <div role="group" aria-label="نوع دادهٔ تقاضا" className="grid grid-cols-3 gap-1.5 sm:gap-3">
            {SECTIONS.map(section => (
              <button
                key={section.id}
                type="button"
                aria-pressed={active.id === section.id}
                onClick={() => {
                  if (active.id !== section.id) {
                    setActive(section);
                    setQuery('');
                  }
                }}
                className={`flex min-h-16 min-w-0 flex-col items-start justify-center gap-1 rounded-xl border p-2 text-start text-xs font-bold leading-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-4 sm:text-sm ${active.id === section.id ? 'border-brand bg-brand-soft text-brand-deep' : 'border-[#e6e2f0] bg-white text-slate-700 hover:bg-brand-bg'}`}
              >
                <span>{section.label}</span>
                <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-white px-1.5 text-xs tabular-nums">{toPersianDigits(counts[section.id])}</span>
              </button>
            ))}
          </div>

          <section aria-labelledby="supplier-demand-results" className="min-w-0 space-y-3 rounded-[22px] border border-[#e6e2f0] bg-white p-3 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep"><ActiveIcon className="size-4" /></span>
                <div className="min-w-0">
                  <h3 id="supplier-demand-results" className="text-base font-extrabold leading-6 text-[#261b41]">{active.label}</h3>
                  <p className="mt-1 text-sm leading-6 text-slate-600">{active.description}</p>
                </div>
              </div>
              {counts[active.id] > 0 && (
                <label className="block w-full text-xs font-bold text-slate-700 sm:w-56">
                  جستجو در این بخش
                  <input
                    type="search"
                    ref={searchInput}
                    dir="auto"
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    placeholder={active.id === 'trend' ? 'نام کالا' : 'واژه یا نام مرتبط'}
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-normal focus-visible:outline-2 focus-visible:outline-brand"
                  />
                </label>
              )}
            </div>

            {visibleCount === 0 ? (
              <div className="rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-700">
                <p role="status">{hasFilteredOutResults ? 'نتیجه‌ای با این فیلتر پیدا نشد.' : active.empty}</p>
                {hasFilteredOutResults && (
                  <button type="button" onClick={() => { setQuery(''); searchInput.current?.focus(); }} className={`mt-2 bg-white ${CLEAR_BUTTON}`}>
                    پاک‌کردن فیلتر
                  </button>
                )}
              </div>
            ) : (
              <>
                <p role="status" className="sr-only">{toPersianDigits(visibleCount)} مورد برای نمایش</p>
                {active.id === 'demand' && (
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {visibleDemand.map(item => (
                      <li key={item.term} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-5">
                        <div className="min-w-0">
                          <p className="text-sm font-extrabold text-slate-900 [overflow-wrap:anywhere]"><bdi>{item.term}</bdi></p>
                          {!!item.matchedProducts?.length && (
                            <ul aria-label="کالاهای مرتبط" className="mt-1.5 flex flex-wrap gap-1.5">
                              {item.matchedProducts.map(product => (
                                <li key={product.productId} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs leading-5 text-slate-700">
                                  {product.imageUrl && <img src={product.imageUrl} loading="lazy" alt="" className="size-6 shrink-0 rounded-md object-contain" />}
                                  <bdi className="min-w-0 [overflow-wrap:anywhere]">{product.title}</bdi>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <SearchMetrics searches={item.searches} zeroResultSearches={item.zeroResultSearches} />
                      </li>
                    ))}
                  </ul>
                )}
                {active.id === 'opportunities' && (
                  <>
                    <ul className="divide-y divide-slate-100 border-y border-slate-100">
                      {visibleOpportunities.map(item => (
                        <li key={item.term} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-5">
                          <div className="min-w-0">
                            <p className="text-sm font-extrabold text-slate-900 [overflow-wrap:anywhere]"><bdi>{item.term}</bdi></p>
                            {!!item.scopeMatches?.length && (
                              <ul aria-label="دسته‌ها و برندهای مرتبط" className="mt-1.5 flex flex-wrap gap-1.5">
                                {item.scopeMatches.map(scope => (
                                  <li key={`${scope.type}-${scope.name}`} className="max-w-full rounded-lg bg-brand-soft px-2 py-1 text-xs leading-5 text-brand-deep [overflow-wrap:anywhere]">
                                    {scope.type === 'category' ? 'دستهٔ ' : 'برند '}<bdi>{scope.name}</bdi>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <SearchMetrics searches={item.searches} zeroResultSearches={item.zeroResultSearches} />
                        </li>
                      ))}
                    </ul>
                    {onPropose && (
                      <button type="button" onClick={onPropose} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white hover:bg-[#382660] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:w-auto">
                        <Plus aria-hidden="true" className="size-4" />
                        پیشنهاد کالای جدید
                      </button>
                    )}
                  </>
                )}
                {active.id === 'trend' && (
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {visibleTrend.map(item => {
                      const change = item.deltaPct === null ? 'بدون فروش در دورهٔ قبل'
                        : item.deltaPct === 0 ? 'بدون تغییر'
                        : `${toPersianDigits(Math.abs(item.deltaPct).toString().replace('.', '٫'))}٪ ${item.deltaPct > 0 ? 'افزایش' : 'کاهش'}`;
                      return (
                        <li key={item.productId} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-5">
                          <p className="text-sm font-extrabold text-slate-900 [overflow-wrap:anywhere]"><bdi>{item.title}</bdi></p>
                          <dl className="grid min-w-0 grid-cols-2 gap-2 text-sm sm:min-w-72 sm:grid-cols-[1fr_1fr_auto]">
                            <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                              <dt className="text-xs text-slate-600">این دوره</dt>
                              <dd className="mt-0.5 font-extrabold tabular-nums text-slate-900">{toPersianDigits(item.units)}</dd>
                            </div>
                            <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                              <dt className="text-xs text-slate-600">دورهٔ قبل</dt>
                              <dd className="mt-0.5 font-extrabold tabular-nums text-slate-900">{toPersianDigits(item.prevUnits)}</dd>
                            </div>
                            <div className={`col-span-2 rounded-lg px-2.5 py-1.5 sm:col-span-1 ${item.deltaPct !== null && item.deltaPct > 0 ? 'bg-emerald-50 text-emerald-900' : item.deltaPct !== null && item.deltaPct < 0 ? 'bg-rose-50 text-rose-900' : 'bg-slate-50 text-slate-700'}`}>
                              <dt className="text-xs">تغییر فروش</dt>
                              <dd className="mt-0.5 text-xs font-bold">{change}</dd>
                            </div>
                          </dl>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </section>
        </>
      ) : (
        <SupplierEmptyState
          icon={<Search />}
          title="در این بازه داده‌ای برای نمایش وجود ندارد."
          description="برای دیدن جستجوهای مرتبط، فرصت‌های تأمین یا روند فروش، بازهٔ دیگری انتخاب کن."
        />
      ))}
    </div>
  );
}
