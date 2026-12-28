import { useRef, useState } from 'react';
import { Headphones } from 'lucide-react';
import { fa, inputDigits, PanelAction } from '../common/MerchantUI';
import { supplierApi } from '../../services/supplierApi';
import { normalizePersianText } from '../../utils/routing';
import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { useSupplierResource } from './useSupplierResource';

const normalizeCampaignName = (value: string) => normalizePersianText(value).replace(/[\s\u200c]+/g, ' ').trim().toLocaleLowerCase('fa-IR');

export function SupplierAdsCampaignTab({ onSupport }: { onSupport: () => void }) {
  const support = <PanelAction onClick={onSupport}><Headphones aria-hidden size={20} />رفتن به پشتیبانی</PanelAction>;
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const campaigns = useSupplierResource(supplierApi.getCampaigns);
  const history = campaigns.data ?? [];
  const filter = normalizeCampaignName(query);
  const filtered = history.filter(item => normalizeCampaignName(item.campaign_name).includes(filter));

  return (
    <div className="merchant-stack">
      <SupplierSectionHeading title="تبلیغات" status="پخش تبلیغات کلیکی در دسترس نیست"
        help="آمار و وضعیت هر کمپین مربوط به زمان ثبت آن است. برای پرسش دربارهٔ پخش یا هزینه‌ها با پشتیبانی تماس بگیرید." />
      <SupplierResourceState loading={campaigns.loading} error={campaigns.error} retry={campaigns.reload} />
      {!campaigns.loading && !campaigns.error && <section aria-labelledby="supplier-ads-history" className="supply-form">
        <div className="supply-between">
          <h3 id="supplier-ads-history">سابقهٔ کمپین‌ها</h3>
          {history.length > 0 && <span role="status" className="merchant-meta">{fa(filtered.length)} کمپین</span>}
        </div>
        {history.length > 1 && <label className="supply-field">جستجو در سابقه
          <input type="search" ref={searchInput} dir="auto" value={query} onChange={event => setQuery(inputDigits(event.target.value))} placeholder="نام کمپین" />
        </label>}
        {!history.length ? (
          <SupplierEmptyState title="برای این حساب هنوز سابقهٔ تبلیغاتی ثبت نشده است."
            description="برای اطلاع از وضعیت پخش، به پشتیبانی پیام دهید." action={support} />
        ) : !filtered.length ? (
          <SupplierEmptyState title="کمپینی با این نام پیدا نشد." description="جستجو را پاک کنید تا همهٔ کمپین‌ها را ببینید."
            action={<PanelAction onClick={() => { setQuery(''); searchInput.current?.focus(); }}>پاک‌کردن جستجو</PanelAction>} />
        ) : <>
          <div className="supply-rows">
            {filtered.map(item => (
              <article key={item.id} className="supply-form">
                <div className="supply-between">
                  <h4><bdi>{item.campaign_name}</bdi></h4>
                  <span className="supply-tag">وضعیت ثبت‌شده {item.status === 'active' ? 'فعال' : item.status === 'paused' ? 'متوقف' : 'نامشخص'}</span>
                </div>
                <dl className="supply-values">
                  {([
                    ['بودجه', item.budget, true],
                    ['هزینهٔ ثبت‌شده', item.spent_budget, true],
                    ['پیشنهاد هر کلیک', item.cpc_bid, true],
                    ['نمایش', item.impressions, false],
                    ['کلیک', item.clicks, false],
                  ] as const).map(([label, amount, money]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{typeof amount === 'number' ? fa(amount) + (money ? ' تومان' : '') : 'نامشخص'}</dd>
                    </div>
                  ))}
                </dl>
              </article>
            ))}
          </div>
          <div className="merchant-line">{support}</div>
        </>}
      </section>}
    </div>
  );
}
