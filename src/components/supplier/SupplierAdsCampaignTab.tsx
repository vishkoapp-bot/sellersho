import { useRef, useState } from 'react';
import { Headphones, Megaphone, Radio } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { supplierApi } from '../../services/supplierApi';
import { normalizePersianText } from '../../utils/routing';
import { SupplierEmptyState, SupplierResourceState } from './SupplierResourceState';
import { SupplierSectionHeading } from './SupplierSectionHeading';
import { useSupplierResource } from './useSupplierResource';

const normalizeCampaignName = (value: string) => normalizePersianText(value).replace(/[\s\u200c]+/g, ' ').trim().toLocaleLowerCase('fa-IR');

export function SupplierAdsCampaignTab({ onSupport }: { onSupport: () => void }) {
  const { formatPrice, toPersianDigits } = useStore();
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const campaigns = useSupplierResource(supplierApi.getCampaigns);
  const history = campaigns.data ?? [];
  const filter = normalizeCampaignName(query);
  const filtered = history.filter(item => normalizeCampaignName(item.campaign_name).includes(filter));

  return (
    <div className="space-y-4 pb-6 sm:space-y-5">
      <SupplierSectionHeading title="تبلیغات" description="سوابق و آمار ثبت‌شدهٔ کمپین‌های کلیکی حساب تأمین‌کننده‌ات را ببین." icon={<Megaphone />} />

      <section aria-labelledby="supplier-ads-availability" className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-[#e6e2f0] bg-[#f8f6fc] p-4 sm:p-5">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep"><Radio className="size-4" /></span>
          <div className="min-w-0">
            <h3 id="supplier-ads-availability" className="text-sm font-extrabold leading-6 text-[#261b41]">پخش تبلیغات کلیکی در دسترس نیست</h3>
            <p className="mt-1 text-sm leading-6 text-slate-700">در این بخش می‌توانی سابقهٔ کمپین‌ها را بخوانی. اگر دربارهٔ تبلیغات سؤالی داری، به پشتیبانی پیام بده.</p>
          </div>
        </div>
        <button type="button" onClick={onSupport} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#e6e2f0] bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:w-auto">
          <Headphones aria-hidden="true" className="size-4" />
          رفتن به پشتیبانی
        </button>
      </section>

      <SupplierResourceState loading={campaigns.loading} error={campaigns.error} retry={campaigns.reload} />
      {!campaigns.loading && !campaigns.error && campaigns.data && (
        <section aria-labelledby="supplier-ads-history" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3 px-1">
            <h3 id="supplier-ads-history" className="text-base font-extrabold text-[#261b41]">سابقهٔ کمپین‌ها</h3>
            {history.length > 1 && (
              <label className="block w-full text-xs font-bold text-slate-700 sm:w-64">
                جستجو در سابقه
                <input type="search" ref={searchInput} dir="auto" value={query} onChange={event => setQuery(event.target.value)} placeholder="نام کمپین" className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-normal focus-visible:outline-2 focus-visible:outline-brand" />
              </label>
            )}
          </div>

          {history.length === 0 ? (
            <SupplierEmptyState icon={<Megaphone />} title="برای این حساب هنوز سابقهٔ تبلیغاتی ثبت نشده است." />
          ) : filtered.length === 0 ? (
            <SupplierEmptyState icon={<Megaphone />} title="کمپینی با این نام پیدا نشد." action={(
              <button type="button" onClick={() => { setQuery(''); searchInput.current?.focus(); }} className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">پاک‌کردن جستجو</button>
            )} />
          ) : (
            <>
              <p role="status" className="sr-only">{toPersianDigits(filtered.length)} کمپین در سابقه</p>
              {filtered.map(item => (
                <article key={item.id} className="space-y-3 rounded-[22px] border border-[#e6e2f0] bg-white p-4 shadow-sm sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h4 className="min-w-0 text-base font-extrabold text-[#261b41] [overflow-wrap:anywhere]"><bdi>{item.campaign_name}</bdi></h4>
                    <p className="rounded-lg bg-slate-100 px-2 py-1 text-xs leading-5 text-slate-700">
                      وضعیت ثبت‌شده <span className="ms-1 font-bold">{item.status === 'active' ? 'فعال' : item.status === 'paused' ? 'متوقف' : 'نامشخص'}</span>
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 xl:grid-cols-5">
                    {[
                      ['بودجه', `${formatPrice(item.budget)} تومان`],
                      ['هزینهٔ ثبت‌شده', `${formatPrice(item.spent_budget)} تومان`],
                      ['پیشنهاد هر کلیک', `${formatPrice(item.cpc_bid)} تومان`],
                      ['نمایش', toPersianDigits(item.impressions)],
                      ['کلیک', toPersianDigits(item.clicks)],
                    ].map(([label, value]) => (
                      <div key={label} className="min-w-0 rounded-xl bg-slate-50 px-2.5 py-2">
                        <dt className="text-xs leading-5 text-slate-600">{label}</dt>
                        <dd className="mt-0.5 font-extrabold tabular-nums text-slate-900 [overflow-wrap:anywhere]">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}
            </>
          )}
        </section>
      )}
    </div>
  );
}
