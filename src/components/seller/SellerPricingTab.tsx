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
  const { platformSettings, formatPrice, toPersianDigits } = useStore();

  const baseCostId = useId();
  const profitId = useId();

  // Trial calculator (never saved; own local inputs only).
  const [baseCost, setBaseCost] = useState('1000000');
  const [profitInput, setProfitInput] = useState<string>('20');

  const maxProfit = platformSettings.maxProfitMargin ?? 35;
  const platformPct = platformSettings.platformPct ?? 0;

  const numBase = Number(baseCost);
  const numProfit = Number(profitInput);
  const validBase = baseCost.trim() !== '' && Number.isSafeInteger(numBase) && numBase > 0;
  const validProfit = profitInput.trim() !== '' && Number.isFinite(numProfit) && numProfit >= 0 && numProfit <= maxProfit;

  let baseCostR = 0;
  let finalPriceP = 0;
  if (validBase && validProfit) {
    try {
      // Same rounded stages as the catalog: supplier cost -> platform-adjusted
      // base price -> seller margin. The exercise still does not save anything.
      baseCostR = markedUpPrice(numBase, platformPct);
      finalPriceP = markedUpPrice(baseCostR, numProfit);
    } catch { /* show an incomplete preview for out-of-range input */ }
  }
  const sellerProfit = finalPriceP - baseCostR;
  const validPreview = validBase && validProfit && finalPriceP > 0;

  return (
    <div className="space-y-4 pb-6">
      <SupplierSectionHeading title="سود من" description="قبل از تنظیم سود هر کالا، قیمت فروش و سودت را حساب کن." icon={<Calculator />} />
      <section aria-labelledby="seller-price-calculator" className="grid gap-4 rounded-[22px] border border-[#e6e2f0] bg-white p-4 shadow-sm sm:p-5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <div>
            <h3 id="seller-price-calculator" className="text-base font-extrabold text-[#261b41]">ماشین‌حساب سود</h3>
            <p className="mt-1 text-sm leading-6 text-slate-600">این تمرین چیزی را تغییر نمی‌دهد. قیمت پایه از قیمت تأمین‌کننده و سهم فعلی پلتفرم ساخته می‌شود؛ بعد درصد سود فروشنده روی آن می‌آید. تخفیف و هزینه‌های احتمالی اینجا حساب نشده‌اند.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={baseCostId} className="block text-sm font-bold text-slate-800">قیمت تأمین‌کننده (تومان)</label>
              <input id={baseCostId} type="number" inputMode="numeric" dir="ltr" value={baseCost}
                min="1" step="1" aria-invalid={!validBase} onChange={event => setBaseCost(event.target.value)} placeholder="۱٬۰۰۰٬۰۰۰"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-end text-sm font-bold tabular-nums text-slate-900 focus-visible:ring-2 focus-visible:ring-brand" />
              {!validBase && <p className="text-xs text-rose-700" role="alert">قیمت را به‌صورت عدد صحیح بیشتر از صفر وارد کن.</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor={profitId} className="block text-sm font-bold text-slate-800">درصد سود</label>
              <input id={profitId} type="number" inputMode="decimal" dir="ltr" value={profitInput}
                min="0" max={maxProfit} step="0.1" aria-invalid={!validProfit} onChange={event => setProfitInput(event.target.value)} placeholder="۲۰"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-end text-sm font-bold tabular-nums text-slate-900 focus-visible:ring-2 focus-visible:ring-brand" />
              {!validProfit && <p className="text-xs text-rose-700" role="alert">درصد سود باید از صفر تا سقف مجاز {toPersianDigits(maxProfit)}٪ باشد.</p>}
            </div>
          </div>
        </div>
        <dl aria-live="polite" className="divide-y divide-brand-border rounded-2xl border border-brand-border bg-brand-bg px-4">
          <div className="py-3">
            <dt className="text-sm text-slate-700">قیمت پایه پس از سهم پلتفرم</dt>
            <dd className="mt-1 text-base font-extrabold tabular-nums text-[#261b41]">{validPreview ? `${formatPrice(baseCostR)} تومان` : '—'}</dd>
          </div>
          <div className="py-3">
            <dt className="text-sm text-slate-700">قیمت مشتری پیش از تخفیف</dt>
            <dd className="mt-1 text-base font-extrabold tabular-nums text-[#261b41]">{validPreview ? `${formatPrice(finalPriceP)} تومان` : '—'}</dd>
          </div>
          <div className="py-3">
            <dt className="text-sm text-slate-700">سود فروشنده پیش از تخفیف و هزینه‌های احتمالی</dt>
            <dd className="mt-1 text-base font-extrabold tabular-nums text-emerald-800">{validPreview ? `${formatPrice(sellerProfit)} تومان` : '—'}</dd>
          </div>
        </dl>
      </section>
      <section aria-labelledby="seller-price-rules" className="space-y-2 rounded-[22px] border border-[#e6e2f0] bg-white p-4 shadow-sm sm:p-5">
        <h3 id="seller-price-rules" className="text-base font-extrabold text-[#261b41]">تنظیم سود کالاها</h3>
        <p className="text-sm leading-6 text-slate-600">در بخش «انتخاب کالا»، روی «تنظیم سود» همان کالا بزن. سود هر کالا یا تنوع جداگانه تنظیم می‌شود. اگر درصدی تعیین نکنی، حداکثر سود مجاز پلتفرم ({toPersianDigits(maxProfit)}٪) اعمال می‌شود.</p>
        <a href={sellerSectionHref('catalog')} onClick={event => {
          if (!onOpenCatalog || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpenCatalog();
        }} className="inline-flex min-h-11 items-center rounded-xl bg-brand-deep px-4 text-sm font-bold text-white hover:bg-brand focus-visible:ring-2 focus-visible:ring-brand">رفتن به کالاها برای تنظیم سود</a>
        <details className="group">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 rounded-xl px-1 text-sm font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand [&::-webkit-details-marker]:hidden">
            «حاشیه سود» یعنی چه؟ <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
          </summary>
          <p className="rounded-xl bg-brand-bg p-3 text-sm leading-6 text-slate-700">مثلاً اگر قیمت تأمین‌کننده ۱٬۰۰۰٬۰۰۰ تومان باشد و سهم پلتفرم ۰٪ باشد، قیمت پایه ۱٬۰۰۰٬۰۰۰ تومان است. با سود فروشندهٔ ۲۰٪، قیمت مشتری پیش از تخفیف ۱٬۲۰۰٬۰۰۰ تومان و سود فروشنده ۲۰۰٬۰۰۰ تومان می‌شود. در کالای واقعی سهم پلتفرم از تنظیمات جاری می‌آید؛ تخفیف یا هزینه‌ای که واقعاً اعمال شود، مبلغ نهایی را تغییر می‌دهد.</p>
        </details>
      </section>
    </div>
  );
};
