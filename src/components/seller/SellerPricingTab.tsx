import { markedUpPrice } from '../../utils/money';
import { automaticSellerMargin } from '../../utils/pricingEngine';
import React, { useId, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { faText, inputDecimal, GroupedInput, Metric, PanelTitle } from '../common/MerchantUI';
import { Calculator, ChevronDown } from 'lucide-react';
import { SellerCatalogTab } from './SellerCatalogTab';
import { sellerSectionHref } from './SellerNavigation';

// The calculator is independent of the store's editable product list.
export const SellerPricingTab: React.FC<{ onOpenCatalog?: () => void }> = ({ onOpenCatalog }) => {
  const { platformSettings, toPersianDigits } = useStore();

  const baseCostId = useId();
  const profitId = useId();

  // Trial calculator (never saved; own local inputs only).
  const [baseCost, setBaseCost] = useState('');
  const maxProfit = platformSettings.maxProfitMargin ?? 35;
  const minProfit = 0;
  const [profitInput, setProfitInput] = useState(() => String(automaticSellerMargin(maxProfit)));

  const numBase = Number(baseCost) || 0;
  const numProfit = Number(profitInput);

  let estimate: number | undefined;
  if (Number.isSafeInteger(numBase) && numBase > 0 && profitInput.trim() && numProfit >= minProfit && numProfit <= maxProfit) {
    try { estimate = markedUpPrice(numBase, numProfit); } catch { /* incomplete or invalid draft */ }
  }

  return (
    <div className="merchant-stack">
      <PanelTitle title="تنظیم سود" subtitle="قیمت نهایی هر کالا و سودت را قبل از ذخیره ببین." status={`سود خودکار ${toPersianDigits(automaticSellerMargin(maxProfit))}٪ است.`}
        help="برای دیدن قیمت پایه و تغییر سود، «تنظیم سود» را کنار کالا بزن. ماشین‌حساب فقط برای پیش‌نمایش است."
        action={<a className="merchant-link" href={sellerSectionHref('catalog')} onClick={event => {
          if (!onOpenCatalog || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpenCatalog();
        }}>مدیریت ویترین</a>} />
      <details className="merchant-fold seller-calculator" open={typeof window !== 'undefined' && window.matchMedia('(min-width: 1100px)').matches}>
        <summary id="seller-price-calculator" className="merchant-line">
          <Calculator size={20} aria-hidden="true" /> ماشین‌حساب سود
          <span className="merchant-meta">بدون ذخیره</span>
          <ChevronDown size={16} aria-hidden="true" className="ms-auto" />
        </summary>
        <div className="merchant-fields">
          <label htmlFor={baseCostId}>قیمت پایه (تومان)
            <GroupedInput id={baseCostId} value={faText(baseCost)} onValueChange={setBaseCost} />
          </label>
          <label htmlFor={profitId}>درصد سود
            <input id={profitId} type="text" inputMode="decimal" dir="ltr" value={faText(profitInput).replace('.', '٫')}
              onChange={event => setProfitInput(inputDecimal(event.target.value))} />
          </label>
        </div>
        {estimate !== undefined ? <dl aria-live="polite" className="merchant-strip">
          <Metric label="قیمت فروش به مشتری" value={estimate} />
          <Metric label="سود پیش از تخفیف" value={estimate - numBase} />
        </dl> : <p role="status" className="merchant-meta">
          {baseCost ? `قیمت پایهٔ معتبر و سود بین ${toPersianDigits(minProfit)}٪ و ${toPersianDigits(maxProfit)}٪ وارد کن.` :
            'برای دیدن مبلغ سود و قیمت فروش، قیمت پایه را وارد کن.'}
        </p>}
      </details>
      <SellerCatalogTab pricingOnly />
    </div>
  );
};
