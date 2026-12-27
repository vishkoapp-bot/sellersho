import { useEffect, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { getSellerOrderPage } from '../../services/panelWorkApi';
import { storeApi, type SellerAnalytics } from '../../services/storeApi';
import { SalesChart } from './SellerAnalyticsTab';
import { normalizeOrder } from './SellerOrdersTab';

type RecentOrder = { id: string; orderNumber: string; payableAmount: number };

export function SellerActivity({ navigate }: { navigate: (tab: string) => void }) {
  const { currentStore, formatPrice, toPersianDigits } = useStore();
  const [open, setOpen] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  const [report, setReport] = useState<SellerAnalytics | null>();
  const [orders, setOrders] = useState<RecentOrder[] | null>();
  const { id, slug } = currentStore;

  useEffect(() => {
    if (!open || !id || !slug) return;
    const controller = new AbortController();
    const { signal } = controller;
    void storeApi.getSellerAnalytics(id, { signal }).then(data => {
      if (!signal.aborted) setReport(Array.isArray(data?.daily) ? data : null);
    }).catch(() => { if (!signal.aborted) setReport(null); });
    void getSellerOrderPage(slug, { signal }).then(data => {
      if (!signal.aborted) setOrders(data.items.slice(0, 4).map(normalizeOrder));
    }).catch(() => { if (!signal.aborted) setOrders(null); });
    return () => controller.abort();
  }, [id, slug, open]);

  const action = 'min-h-11 rounded-xl px-2 text-sm font-bold text-brand-deep hover:bg-brand-soft';
  return (
    <details open={open} onToggle={e => setOpen(e.currentTarget.open)} className="panel-surface p-4">
      <summary className="min-h-11 cursor-pointer py-2 font-bold">روند فروش و آخرین سفارش‌ها</summary>
      <div className="grid gap-5 md:grid-cols-2">
        <section className="min-w-0">
          <button type="button" className={action} onClick={() => navigate('analytics')}>تحلیل فروش ۳۰ روز اخیر</button>
          {report?.daily?.length ? <SalesChart daily={report.daily} formatPrice={formatPrice} toPersianDigits={toPersianDigits} />
            : <p className="text-sm text-slate-600">{report === null ? 'نمودار دریافت نشد.' : report ? 'هنوز آماری برای این دوره ثبت نشده است.' : 'در حال دریافت…'}</p>}
        </section>
        <section className="min-w-0">
          <button type="button" className={action} onClick={() => navigate('orders')}>همهٔ سفارش‌ها</button>
          {orders?.length ? <ul className="divide-y divide-brand-border">{orders.map(row =>
            <li key={row.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm tabular-nums">
              <bdi className="break-all">{row.orderNumber}</bdi>
              <strong>{formatPrice(row.payableAmount)} تومان</strong>
            </li>)}</ul>
            : <p className="text-sm text-slate-600">{orders === null ? 'سفارش‌ها دریافت نشدند.' : orders ? 'هنوز سفارشی ثبت نشده است.' : 'در حال دریافت…'}</p>}
        </section>
      </div>
    </details>
  );
}
