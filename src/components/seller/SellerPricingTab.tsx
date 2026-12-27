import { catalogApi } from '../../services/catalogApi';
import { mapBackendProduct } from '../../context/ProductContext';
import { SellerProductPricingModal } from './SellerProductPricingModal';
import { storeApi, type SellerVariantEffectiveMargin } from '../../services/storeApi';
import type { Product } from '../../types';
import { markedUpPrice } from '../../utils/money';
import React, { useId, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { Calculator, ChevronDown } from 'lucide-react';
import { SupplierSectionHeading } from '../supplier/SupplierSectionHeading';
import { sellerSectionHref } from './SellerNavigation';

// "سود من" tab: there is NO store-wide default margin anymore (owner
// rule) — margins exist only per product / per variant, and wherever the
// dropshipper set no percent, the maximum allowed margin applies
// automatically. This tab explains that rule and keeps the trial-only
// calculator (its own local inputs; never saves, never read the removed
// store margin).
export const SellerPricingTab: React.FC<{ onOpenCatalog?: () => void }> = ({ onOpenCatalog }) => {
  const { currentStore, platformSettings, formatPrice, toPersianDigits } = useStore();

  const baseCostId = useId();
  const profitId = useId();

  // Trial calculator (never saved; own local inputs only). It opens
  // empty: prefilled sample numbers would read as the seller's own
  // price/profit, so no result is shown until both inputs are real.
  const [baseCost, setBaseCost] = useState('');
  const [profitInput, setProfitInput] = useState<string>('');

  const [limit, setLimit] = useState(5);
  const [variableIds, setVariableIds] = useState(new Set<string>());
  const [rows, setRows] = useState<Product[]>();
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Product | null>(null);
  const [margins, setMargins] = useState<SellerVariantEffectiveMargin[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  React.useEffect(() => {
    if (!currentStore.slug) return;
    const controller = new AbortController();
    setFailed(false);
    Promise.all([catalogApi.fetchAllProductPages({ storeSlug: currentStore.slug, includeInactive: true }),
      storeApi.getSellerVariantEffectiveMargins(currentStore.id, controller.signal)]).then(([page, variants]) => {
      if (controller.signal.aborted) return;
      if (!page.complete || !page.includeInactiveApplied) throw new Error('Incomplete assortment');
      setVariableIds(new Set(page.items.filter(p => p.hasVariants).map(p => p.id)));
      setRows(page.items.map(mapBackendProduct));
      setMargins(variants);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [currentStore.id, currentStore.slug, attempt]);
  const active = new Set(currentStore.activeProductIds);
  const matches = rows?.filter(p => active.has(p.id) && p.title.includes(query.trim()));
  const minimum = Math.max(0, platformSettings.minProfitMargin ?? 3);
  const maxProfit = platformSettings.maxProfitMargin ?? 35;

  const numBase = Number(baseCost);
  const numProfit = Number(profitInput);
  const hasInputs = baseCost.trim() !== '' && profitInput.trim() !== ''
    && Number.isFinite(numBase) && numBase > 0
    && Number.isFinite(numProfit) && numProfit >= 0;
  const overCap = hasInputs && numProfit > maxProfit;
  const belowMin = hasInputs && numProfit < minimum;
  const calculable = hasInputs && !overCap && !belowMin;

  let finalPriceP: number | null = null;
  if (calculable) {
    try { finalPriceP = markedUpPrice(numBase, numProfit); } catch { finalPriceP = null; }
  }
  const netProfitToman = finalPriceP === null ? null : finalPriceP - numBase;

  return (
    <div className="space-y-4 pb-6">
      <SupplierSectionHeading title="سود من" description="قبل از تنظیم سود هر کالا، قیمت فروش و سودت را حساب کن." icon={<Calculator />} help="سود تو درصدی از قیمت پایه است و روی آن اضافه می‌شود؛ قیمت فروش = قیمت پایه + سود تو. سود بین حداقل و حداکثر مجاز پلتفرم است و اگر برای کالایی سود تعیین نکنی، حداکثر مجاز اعمال می‌شود. هر مدل سود جدا دارد." />
      <section className="panel-surface space-y-3 p-4">
        <label className="grid gap-2 text-sm font-bold">تنظیم سود محصولات فروشگاه
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="جست‌وجوی نام کالا…" className="min-h-11 w-full rounded-xl border border-brand-border px-3" />
        </label>
        {failed ? <button type="button" className="min-h-11 text-sm font-bold text-brand-deep underline" onClick={() => setAttempt(n => n + 1)}>دریافت فهرست انجام نشد، تلاش دوباره</button>
          : !matches ? <p role="status">در حال دریافت کالاها…</p> : !matches.length ? <p>کالایی با این مشخصات در فروشگاه پیدا نشد.</p> : <>
          {matches.slice(0, limit).map(p => <button key={p.id} type="button" onClick={() => setTarget(p)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-brand-bg p-3 text-start text-sm">
            <span className="min-w-0 break-words">{p.title}</span><strong className="shrink-0 text-brand-deep">تنظیم سود</strong>
          </button>)}
          {matches.length > limit && <button type="button" className="min-h-11 font-bold text-brand-deep" onClick={() => setLimit(n => n + 10)}>نمایش بیشتر ({toPersianDigits(limit)} از {toPersianDigits(matches.length)})</button>}
        </>}
        {target && <SellerProductPricingModal isOpen product={target} hasVariants={variableIds.has(target.id)} assortment={rows} effectiveMargins={new Map(margins.filter(v => v.productId === target.id).map(v => [v.variantId, v]))} onClose={() => { setTarget(null); setAttempt(n => n + 1); }} />}
      </section>
      <section aria-labelledby="seller-price-calculator" className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <div>
            <h3 id="seller-price-calculator" className="text-base font-extrabold text-slate-900">ماشین‌حساب سود</h3>
            <p className="mt-1 text-sm leading-6 text-slate-600">مقدارهای آزمایشی این بخش ذخیره نمی‌شوند.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={baseCostId} className="block text-sm font-bold text-slate-800">قیمت پایه (تومان)</label>
              <input id={baseCostId} type="number" inputMode="numeric" dir="ltr" value={baseCost}
                onChange={event => setBaseCost(event.target.value)} placeholder="قیمت پایه را وارد کن"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-end text-sm font-bold tabular-nums text-slate-900 focus-visible:ring-2 focus-visible:ring-brand" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={profitId} className="block text-sm font-bold text-slate-800">درصد سود</label>
              <input id={profitId} type="number" inputMode="decimal" dir="ltr" value={profitInput} min="0" max={maxProfit}
                aria-invalid={overCap || belowMin || undefined} aria-describedby={overCap ? profitId + '-cap' : undefined}
                onChange={event => setProfitInput(event.target.value)} placeholder="درصد سود را وارد کن"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-end text-sm font-bold tabular-nums text-slate-900 focus-visible:ring-2 focus-visible:ring-brand" />
            </div>
          </div>
        </div>
        <div className="space-y-3">
          {belowMin && <p role="alert">حداقل سود مجاز {toPersianDigits(minimum)}٪ است.</p>}
          {overCap && (
            <p id={profitId + '-cap'} role="alert" className="rounded-xl bg-amber-50 p-3 text-sm leading-7 text-amber-800">
              درصد سود از حداکثر مجاز پلتفرم ({toPersianDigits(maxProfit)}٪) بیشتر است؛ با این درصد قیمت فروش حساب نمی‌شود. درصدی تا سقف {toPersianDigits(maxProfit)}٪ وارد کن.
            </p>
          )}
          <dl aria-live="polite" className="divide-y divide-brand-border rounded-2xl border border-brand-border bg-brand-bg px-4">
            <div className="py-3">
              <dt className="text-sm text-slate-700">قیمت فروش به مشتری</dt>
              <dd className="mt-1 text-lg font-extrabold tabular-nums text-slate-900">{finalPriceP === null ? '—' : `${formatPrice(finalPriceP)} تومان`}</dd>
            </div>
            <div className="py-3">
              <dt className="text-sm text-slate-700">سود تو از هر فروش</dt>
              <dd className="mt-1 text-base font-extrabold tabular-nums text-emerald-800">{netProfitToman === null ? '—' : `${formatPrice(netProfitToman)} تومان`}</dd>
            </div>
          </dl>
          {!hasInputs && <p className="text-sm leading-6 text-slate-600">قیمت پایه و درصد سود را وارد کن تا قیمت فروش و سودت حساب شود.</p>}
        </div>
      </section>
      <section aria-labelledby="seller-price-rules" className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h3 id="seller-price-rules" className="text-base font-extrabold text-slate-900">تنظیم سود کالاها</h3>
        <p className="text-sm leading-6 text-slate-600">نام کالا را در بالای صفحه پیدا کن و «تنظیم سود» را بزن. سود هر کالا یا مدل جداگانه تنظیم می‌شود. اگر درصدی تعیین نکنی، حداکثر سود مجاز پلتفرم ({toPersianDigits(maxProfit)}٪) اعمال می‌شود.</p>
        <a href={sellerSectionHref('catalog', undefined, currentStore.id)} onClick={event => {
          if (!onOpenCatalog || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpenCatalog();
        }} className="inline-flex min-h-11 items-center rounded-xl bg-brand-deep px-4 text-sm font-bold text-white hover:bg-brand focus-visible:ring-2 focus-visible:ring-brand">رفتن به کالاها برای تنظیم سود</a>
        <details className="group">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 rounded-xl px-1 text-sm font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand [&::-webkit-details-marker]:hidden">
            «حاشیه سود» یعنی چه؟ <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
          </summary>
          <p className="rounded-xl bg-brand-bg p-3 text-sm leading-6 text-slate-700">مثلاً با قیمت پایه ۱٬۰۰۰٬۰۰۰ تومان و سود ۲۰٪، قیمت فروش به مشتری ۱٬۲۰۰٬۰۰۰ تومان و سود قبل از تخفیف و هزینه‌های جانبی ۲۰۰٬۰۰۰ تومان است.</p>
        </details>
      </section>
    </div>
  );
};
