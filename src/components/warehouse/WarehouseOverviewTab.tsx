import { useEffect, useState } from 'react';
import { Boxes, ChevronDown, ChevronLeft, Layers, Package, PackageCheck, ScanLine, Send, ShieldCheck, Warehouse } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { wmsApi, type WarehouseOverviewDto } from '../../services/wmsApi';
import { WarehouseHeading } from './WarehouseWorkspace';
import { followWarehouseLink, warehouseSectionHref, type WarehouseSection } from './WarehouseNavigation';

const digits = new Intl.NumberFormat('fa-IR');
const work = [
  { section: 'receive', label: 'محموله‌های منتظر دریافت', icon: PackageCheck },
  { section: 'qc', label: 'ردیف‌های کنترل کیفیت', icon: ShieldCheck },
  { section: 'putaway', label: 'کارهای جانمایی', icon: Layers },
  { section: 'picking', label: 'سفارش‌های آمادهٔ جمع‌آوری', icon: ScanLine },
  { section: 'packing', label: 'سفارش‌های آمادهٔ بسته‌بندی', icon: Package },
  { section: 'shipping', label: 'سفارش‌های آمادهٔ ارسال', icon: Send },
] as const;

type WorkSection = (typeof work)[number]['section'];
interface OverviewData {
  overview?: WarehouseOverviewDto;
  counts: Partial<Record<WorkSection, number>>;
  failed: boolean;
}

async function ordersWaiting(phase: 'pick' | 'pack' | 'ship', signal: AbortSignal) {
  const result = await apiRequest<{ orders: unknown[] } | unknown[]>(`/warehouse/orders/ready-to-${phase}`, { auth: true, signal });
  const rows = Array.isArray(result) ? result : result?.orders;
  return queueCount(rows);
}

function queueCount(rows: unknown[] | undefined) {
  if (!Array.isArray(rows)) throw new Error('Warehouse queue missing');
  return rows.length;
}

function formatVolume(value: number) {
  return `${digits.format(value)} سانتی‌متر مکعب`;
}

export function WarehouseOverviewTab({ onNavigateTab }: { onNavigateTab: (section: WarehouseSection) => void }) {
  const [data, setData] = useState<OverviewData>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    setData(undefined);
    void Promise.allSettled([
      wmsApi.getOverview(signal),
      wmsApi.getQCQueue(signal).then(result => queueCount(result?.queue)),
      wmsApi.getPutawayQueue(signal).then(result => queueCount(result?.queue)),
      ordersWaiting('pick', signal),
      ordersWaiting('pack', signal),
      ordersWaiting('ship', signal),
    ]).then(([summary, qc, putaway, picking, packing, shipping]) => {
      if (signal.aborted) return;
      const count = (read: PromiseSettledResult<number>) => read.status === 'fulfilled' ? read.value : undefined;
      const overview = summary.status === 'fulfilled' ? summary.value : undefined;
      setData({ overview, counts: {
        receive: overview?.inboundPending,
        qc: count(qc), putaway: count(putaway), picking: count(picking), packing: count(packing), shipping: count(shipping),
      }, failed: [summary, qc, putaway, picking, packing, shipping].some(read => read.status === 'rejected') });
    });
    return () => request.abort();
  }, [attempt]);

  const overview = data?.overview;
  const capacityPercent = overview ? Math.max(0, Math.min(100, overview.capacityPercent)) : 0;
  const [expanded] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(min-width: 64rem)').matches);
  const total = (id: WorkSection, unit: string) => {
    const count = data?.counts[id];
    return count == null ? (data ? 'نامشخص' : '…') : digits.format(count) + ' ' + unit;
  };
  const groups = [
    { title: 'ورود کالا', rows: work.slice(0, 3), labels: ['محموله‌های ورودی', 'کنترل کیفیت', 'جانمایی کالا'],
      hints: ['برای دریافت کارتن‌ها', 'در انتظار بررسی', 'آمادهٔ انتقال به قفسه'], units: ['محموله', 'ردیف', 'کار'] },
    { title: 'آماده‌سازی سفارش', rows: work.slice(3), labels: ['جمع‌آوری اقلام', 'بسته‌بندی', 'تحویل به شرکت حمل'],
      hints: ['از روی فهرست سفارش', 'اقلام جمع‌آوری شده‌اند', 'آمادهٔ خروج از انبار'], units: ['سفارش', 'سفارش', 'سفارش'] },
  ];
  return (
    <div className="wh-stack">
      <WarehouseHeading title="پیشخوان انبار" icon={<Warehouse />} description={[overview?.warehouseName, 'وضعیت کارهای امروز'].filter(Boolean).join(' · ')} />
      {data?.failed && <div className="wh-retry" role="alert">دریافت بخشی از اطلاعات انبار انجام نشد.
        <button type="button" onClick={() => setAttempt(value => value + 1)}>تلاش دوباره</button>
      </div>}
      <section className="wh-columns wh-home" aria-label="کارهای امروز" aria-busy={!data}>
        <div className="wh-stack wh-queues">
          {groups.map(group => <div key={group.title} className="wh-card">
            <h2>{group.title}</h2>
            {group.rows.map(({ section, icon: Icon, label }, index) => <a key={section} title={label} href={warehouseSectionHref(section)}
              onClick={event => followWarehouseLink(event, () => onNavigateTab(section))}>
              <Icon size={20} aria-hidden />
              <span>{group.labels[index]}<small>{group.hints[index]}</small></span>
              <strong data-waiting={!!data?.counts[section] && (section === 'receive' || section === 'qc')}>{total(section, group.units[index])}</strong>
            </a>)}
          </div>)}
        </div>
        <div className="wh-hero">
          <div><span><ScanLine size={18} aria-hidden />دریافت کالا</span><strong>{total('receive', 'محموله')}</strong></div>
          <p>کد کارتن را اسکن کنید یا از فهرست شروع کنید.</p>
          <a href={warehouseSectionHref('receive')} onClick={event => followWarehouseLink(event, () => onNavigateTab('receive'))}>
            دریافت کارتن<ChevronLeft size={18} aria-hidden />
          </a>
        </div>
        <details open={expanded} className="wh-card wh-capacity group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg font-bold text-slate-900 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
            <Boxes aria-hidden="true" className="size-5 shrink-0 text-brand-deep" />
            <span className="flex-1">ظرفیت و گردش موجودی</span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-500 group-open:rotate-180" />
          </summary>
          {overview ? (
            <div className="space-y-3 border-t border-slate-100 pb-3 pt-3">

              {overview.capacityVolumeCm3 > 0 ? (
                <div className="space-y-1">
                  <p id="warehouse-capacity-used" className="text-sm font-bold text-slate-800">ظرفیت اشغال‌شده یا رزروشده · {digits.format(overview.capacityPercent)}٪</p>
                  <div role="progressbar" aria-labelledby="warehouse-capacity-used" aria-valuenow={capacityPercent} className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div aria-hidden="true" className="h-full rounded-full bg-brand-deep" style={{ width: `${capacityPercent}%` }} />
                  </div>
                </div>
              ) : <p className="text-sm text-slate-600">ظرفیت تأییدشده‌ای برای قفسه‌ها ثبت نشده است.</p>}
              <dl className="grid grid-cols-2 gap-2">
                {[
                  ['ظرفیت تأییدشده', formatVolume(overview.capacityVolumeCm3)],
                  ['حجم اشغال‌شده', formatVolume(overview.occupiedVolumeCm3)],
                  ['حجم رزروشده', formatVolume(overview.reservedVolumeCm3)],
                  ['حجم آزاد', formatVolume(Math.max(0, overview.capacityVolumeCm3 - overview.occupiedVolumeCm3 - overview.reservedVolumeCm3))],
                  ['جابه‌جایی ثبت‌شده', digits.format(overview.verifiedMovements)],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0 rounded-lg bg-slate-50 px-3 py-2">
                    <dt className="text-xs leading-6 text-slate-600">{label}</dt>
                    <dd className="break-words text-sm font-bold tabular-nums text-slate-900">{value}</dd>
                  </div>
                ))}
              </dl>
              <a href={warehouseSectionHref('inventory')} onClick={event => followWarehouseLink(event, () => onNavigateTab('inventory'))}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand">
                مشاهدهٔ موجودی قفسه‌ها<ChevronLeft aria-hidden="true" className="size-4" />
              </a>
            </div>
          ) : <p className="pb-3 text-sm text-slate-600">{data ? 'گزارش ظرفیت در دسترس نیست.' : 'در حال دریافت گزارش ظرفیت…'}</p>}
        </details>
      </section>
    </div>
  );
}
