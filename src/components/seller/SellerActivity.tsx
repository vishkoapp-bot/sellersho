import { useEffect, useState } from 'react';
import { PanelIssue, PanelLoading } from '../common/MerchantUI';
import { useStore } from '../../context/StoreContext';
import { getSellerOrderPage } from '../../services/panelWorkApi';
import { storeApi, type SellerAnalytics } from '../../services/storeApi';
import { SalesChart } from './SellerAnalyticsTab';
import { normalizeOrder } from './SellerOrdersTab';

type RecentOrder = { id: string; orderNumber: string; payableAmount: number };

export function SellerActivity({ navigate }: { navigate: (tab: string) => void }) {
  const { currentStore, formatPrice, toPersianDigits } = useStore();
  const [open, setOpen] = useState(() => window.matchMedia('(width >= 64rem)').matches);
  const [report, setReport] = useState<SellerAnalytics | null>();
  const [orders, setOrders] = useState<RecentOrder[] | null>();
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(value => value + 1);
  const { id, slug } = currentStore;

  useEffect(() => {
    if (!open || !id || !slug) return;
    setReport(undefined);
    setOrders(undefined);
    const controller = new AbortController();
    const { signal } = controller;
    void storeApi.getSellerAnalytics(id, { signal }).then(data => {
      if (!signal.aborted) setReport(Array.isArray(data?.daily) ? data : null);
    }).catch(() => { if (!signal.aborted) setReport(null); });
    void getSellerOrderPage(slug, { signal }).then(data => {
      if (!signal.aborted) setOrders(data.items.slice(0, 4).map(normalizeOrder));
    }).catch(() => { if (!signal.aborted) setOrders(null); });
    return () => controller.abort();
  }, [id, slug, open, attempt]);

  const action = 'merchant-link';
  return (
    <details open={open} onToggle={e => setOpen(e.currentTarget.open)} className="merchant-sheet">
      <summary className="min-h-11 cursor-pointer py-2 font-bold">روند فروش و آخرین سفارش‌ها</summary>
      <div className="grid gap-4 md:grid-cols-2">
        <section className="min-w-0">
          <button type="button" className={action} onClick={() => navigate('analytics')}>تحلیل فروش ۳۰ روز اخیر</button>
          {report?.daily?.length ? <SalesChart daily={report.daily} formatPrice={formatPrice} toPersianDigits={toPersianDigits} />
            : report === null ? <PanelIssue retry={retry}>نمودار دریافت نشد.</PanelIssue>
            : report ? <p className="merchant-meta">هنوز فروشی در این دوره ثبت نشده است. بازدیدها را در تحلیل فروش ببین.</p>
              : <PanelLoading label="دریافت نمودار فروش" rows={2} />}
        </section>
        <section className="min-w-0">
          <button type="button" className={action} onClick={() => navigate('orders')}>همهٔ سفارش‌ها</button>
          {orders?.length ? <ul className="divide-y divide-brand-border">{orders.map(row =>
            <li key={row.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm tabular-nums">
              <bdi className="break-all">{row.orderNumber}</bdi>
              <strong>{row.payableAmount == null ? 'نامشخص' : formatPrice(row.payableAmount) + ' تومان'}</strong>
            </li>)}</ul>
            : orders === null ? <PanelIssue retry={retry}>سفارش‌ها دریافت نشدند.</PanelIssue>
              : orders ? <p className="merchant-meta">هنوز سفارشی ثبت نشده است. در بخش سفارش‌ها می‌توانی وضعیت ارسال را پیگیری کنی.</p>
                : <PanelLoading label="دریافت سفارش‌ها" rows={3} />}
        </section>
      </div>
    </details>
  );
}
