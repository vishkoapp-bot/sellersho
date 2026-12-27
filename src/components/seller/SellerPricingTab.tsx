import { markedUpPrice } from '../../utils/money';
import { automaticSellerMargin } from '../../utils/pricingEngine';
import React, { useId, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { Calculator, ChevronDown } from 'lucide-react';
import { SellerCatalogTab } from './SellerCatalogTab';
import { sellerSectionHref } from './SellerNavigation';

// The calculator is independent of the store's editable product list.
export const SellerPricingTab: React.FC<{ onOpenCatalog?: () => void }> = ({ onOpenCatalog }) => {
  const { platformSettings, formatPrice, toPersianDigits } = useStore();

  const baseCostId = useId();
  const profitId = useId();

  // Trial calculator (never saved; own local inputs only).
  const [baseCost, setBaseCost] = useState('1000000');
  const maxProfit = platformSettings.maxProfitMargin ?? 35;
  const minProfit = 0;
  const [profitInput, setProfitInput] = useState(() => String(automaticSellerMargin(maxProfit)));

  const numBase = Number(baseCost) || 0;
  const numProfit = Number(profitInput) || 0;

  let estimate: number | undefined;
  if (Number.isSafeInteger(numBase) && numBase > 0 && profitInput && numProfit >= minProfit && numProfit <= maxProfit) {
    try { estimate = markedUpPrice(numBase, numProfit); } catch { /* incomplete or invalid draft */ }
  }

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm leading-6">
        <p className="text-slate-700">سود خودکار {toPersianDigits(automaticSellerMargin(maxProfit))}٪ است. برای تغییر، «تنظیم سود» کالا را بزن.</p>
        <a href={sellerSectionHref('catalog')} onClick={event => {
          if (!onOpenCatalog || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpenCatalog();
        }} className="inline-flex min-h-11 items-center font-bold text-brand-deep underline">مدیریت ویترین</a>
      </div>
      <details className="group rounded-xl border border-slate-200 bg-white">
        <summary id="seller-price-calculator" className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-3 text-sm font-bold text-brand-deep">
          <Calculator size={17} aria-hidden="true" /> ماشین‌حساب سود
          <span className="text-xs font-normal text-slate-600">فقط برای تمرین</span>
          <ChevronDown size={16} aria-hidden="true" className="ms-auto group-open:rotate-180" />
        </summary>
        <div className="grid gap-4 border-t border-slate-100 p-3 md:grid-cols-2">
          <div className="space-y-3">
            <p className="text-sm leading-6 text-slate-600">این محاسبه قیمت کالاها را تغییر نمی‌دهد.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor={baseCostId} className="block text-sm font-bold text-slate-800">قیمت خرید (تومان)</label>
                <input id={baseCostId} type="number" inputMode="numeric" dir="ltr" value={baseCost}
                  onChange={event => setBaseCost(event.target.value)} placeholder="۱٬۰۰۰٬۰۰۰"
                  className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-end text-sm font-bold tabular-nums text-slate-900 focus-visible:ring-2 focus-visible:ring-brand" />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={profitId} className="block text-sm font-bold text-slate-800">درصد سود</label>
                <input id={profitId} type="number" inputMode="decimal" dir="ltr" min={minProfit} max={maxProfit} step="any" value={profitInput}
                  onChange={event => setProfitInput(event.target.value)} placeholder="۵"
                  className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-end text-sm font-bold tabular-nums text-slate-900 focus-visible:ring-2 focus-visible:ring-brand" />
              </div>
            </div>
          </div>
          {estimate !== undefined ? <dl aria-live="polite" className="divide-y divide-brand-border rounded-2xl border border-brand-border bg-brand-bg px-4">
            <div className="py-3">
              <dt className="text-sm text-slate-700">قیمت فروش به مشتری</dt>
              <dd className="mt-1 text-lg font-extrabold tabular-nums text-[var(--ui-ink)]">{formatPrice(estimate)} تومان</dd>
            </div>
            <div className="py-3">
              <dt className="text-sm text-slate-700">سود پیش از تخفیف</dt>
              <dd className="mt-1 text-base font-extrabold tabular-nums text-emerald-800">{formatPrice(estimate - numBase)} تومان</dd>
            </div>
          </dl> : <p role="status" className="text-sm leading-7 text-amber-900">
            قیمت خرید را به تومان و سود را از {toPersianDigits(minProfit)}٪ تا {toPersianDigits(maxProfit)}٪ با حداکثر دو رقم اعشار وارد کن.
          </p>}
        </div>
      </details>
      <SellerCatalogTab pricingOnly />
    </div>
  );
};
