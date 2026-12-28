import { useCallback, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { MerchantImage, fa, inputDigits, PanelAction } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { supplierApi } from '../../services/supplierApi';
import { normalizePersianText } from '../../utils/routing';
import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { useSupplierResource } from './useSupplierResource';

const WINDOWS = [
  { days: 7, label: '۷ روز اخیر' },
  { days: 30, label: '۳۰ روز اخیر' },
  { days: 90, label: '۹۰ روز اخیر' },
] as const;
const SECTIONS = [
  { id: 'demand', label: 'جستجوهای مرتبط', description: 'تعداد جستجو در بازار و جستجوهایی که هیچ نتیجه‌ای نشان نداده‌اند.', empty: 'جستجوی مرتبط قابل‌نمایشی در این بازه وجود ندارد.' },
  { id: 'opportunities', label: 'فرصت‌های تأمین', description: 'برای این جستجوهای مرتبط با برندها یا دسته‌هایت، کالای فعالی در فهرست بازار پیدا نشد.', empty: 'در این بازه فرصتی برای پیشنهاد کالا پیدا نشد.' },
  { id: 'trend', label: 'روند فروش', description: 'تعداد واحدهای فروخته‌شده در سفارش‌های پرداخت‌شده با دورهٔ قبلیِ هم‌طول مقایسه می‌شود.', empty: 'داده‌ای برای مقایسهٔ فروش در این بازه وجود ندارد.' },
] as const;

const normalizeFilter = (value: string) => normalizePersianText(value).replace(/[\s\u200c]+/g, ' ').trim().toLocaleLowerCase('fa-IR');

function SearchMetrics({ searches, zeroResultSearches }: { searches: number; zeroResultSearches: number }) {
  return <dl className="supply-values">
    <div><dt>جستجو</dt><dd>{Number.isFinite(searches) ? fa(searches) : 'نامشخص'}</dd></div>
    <div><dt>بی‌نتیجه</dt><dd>{Number.isFinite(zeroResultSearches) ? fa(zeroResultSearches) : 'نامشخص'}</dd></div>
  </dl>;
}

export function SupplierDemandInsightTab({ onPropose }: { onPropose?: () => void }) {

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
  const alternateDays = days === 90 ? 30 : 90;
  const changeWindow = <PanelAction onClick={() => setDays(alternateDays)}>بررسی {fa(alternateDays)} روز اخیر</PanelAction>;

  return (
    <div className="merchant-stack">
      <SupplierSectionHeading title="تقاضای بازار" help="جستجوهای بازار مرتبط با کالاها، دسته‌ها یا برندهایتان را در سه بازهٔ زمانی مقایسه کنید." />
      <div role="group" aria-label="بازهٔ زمانی تقاضا" className="merchant-tabs">
        {WINDOWS.map(window => (
          <button key={window.days} type="button" aria-pressed={days === window.days} onClick={() => setDays(window.days)}>
            {window.label}
          </button>
        ))}
      </div>
      <SupplierResourceState loading={loading} error={error} retry={reload} media />
      {!loading && !error && (hasData ? (
        <>
          <div role="group" aria-label="نوع دادهٔ تقاضا" className="merchant-tabs">
            {SECTIONS.map(section => (
              <button key={section.id} type="button" aria-pressed={active.id === section.id} onClick={() => {
                if (active.id !== section.id) { setActive(section); setQuery(''); }
              }}>{section.label} ({fa(counts[section.id])})</button>
            ))}
          </div>
          <section aria-labelledby="supplier-demand-results" className="supply-form">
            <div className="supply-between">
              <div className="merchant-line">
                <h3 id="supplier-demand-results">{active.label}</h3>
                <HelpExplainer title={active.label} text={active.description} />
              </div>
              {!!visibleCount && active.id === 'opportunities' && onPropose &&
                <PanelAction onClick={onPropose}><Plus aria-hidden size={16} />پیشنهاد کالای جدید</PanelAction>}
            </div>
            {counts[active.id] > 0 && <label className="supply-field">جستجو در این بخش
              <input type="search" ref={searchInput} dir="auto" value={query} onChange={event => setQuery(inputDigits(event.target.value))}
                placeholder={active.id === 'trend' ? 'نام کالا' : 'واژه یا نام مرتبط'} />
            </label>}
            {visibleCount === 0 ? (
              <SupplierEmptyState title={hasFilteredOutResults ? 'نتیجه‌ای با این فیلتر پیدا نشد.' : active.empty}
                description={hasFilteredOutResults ? 'با پاک کردن فیلتر همهٔ نتیجه‌ها را ببینید.' : 'بازهٔ زمانی دیگری را بررسی کنید.'}
                action={hasFilteredOutResults ?
                  <PanelAction onClick={() => { setQuery(''); searchInput.current?.focus(); }}>پاک‌کردن فیلتر</PanelAction> : changeWindow} />
            ) : <>
              <p role="status" className="merchant-meta">{fa(visibleCount)} مورد برای نمایش</p>
              <ul className="supply-rows">
                {active.id === 'demand' && visibleDemand.map(item => (
                  <li key={item.term} className="supply-form">
                    <strong><bdi>{item.term}</bdi></strong>
                    <SearchMetrics searches={item.searches} zeroResultSearches={item.zeroResultSearches} />
                    {!!item.matchedProducts?.length && <ul aria-label="کالاهای مرتبط" className="supply-form">
                      {item.matchedProducts.map(product => <li key={product.productId} className="supply-related-product">
                        {product.imageUrl && <span className="supply-photo"><MerchantImage src={product.imageUrl} loading="lazy" alt="" /></span>}
                        <bdi>{product.title}</bdi>
                      </li>)}
                    </ul>}
                  </li>
                ))}
                {active.id === 'opportunities' && visibleOpportunities.map(item => (
                  <li key={item.term} className="supply-form">
                    <strong><bdi>{item.term}</bdi></strong>
                    {!!item.scopeMatches?.length && <ul aria-label="دسته‌ها و برندهای مرتبط" className="merchant-meta">
                      {item.scopeMatches.map(scope => <li key={`${scope.type}-${scope.name}`}>
                        {scope.type === 'category' ? 'دستهٔ ' : 'برند '}<bdi>{scope.name}</bdi>
                      </li>)}
                    </ul>}
                    <SearchMetrics searches={item.searches} zeroResultSearches={item.zeroResultSearches} />
                  </li>
                ))}
                {active.id === 'trend' && visibleTrend.map(item => {
                  const change = item.deltaPct === null ? 'بدون فروش در دورهٔ قبل' : item.deltaPct === 0 ? 'بدون تغییر'
                    : `${fa(Math.abs(item.deltaPct))}٪ ${item.deltaPct > 0 ? 'افزایش' : 'کاهش'}`;
                  return <li key={item.productId} className="supply-form">
                    <strong><bdi>{item.title}</bdi></strong>
                    <dl className="supply-values">
                      <div><dt>این دوره</dt><dd>{fa(item.units)}</dd></div>
                      <div><dt>دورهٔ قبل</dt><dd>{fa(item.prevUnits)}</dd></div>
                      <div><dt>تغییر فروش</dt><dd>{change}</dd></div>
                    </dl>
                  </li>;
                })}
              </ul>
            </>}
          </section>
        </>
      ) : <SupplierEmptyState title="در این بازه داده‌ای برای نمایش وجود ندارد." description="بازهٔ زمانی دیگری را بررسی کنید." action={changeWindow} />)}
    </div>
  );
}
