import { useCallback, useState, useEffect, type ReactNode } from 'react';
import { CustomerReturnBinEntry } from './CustomerReturnBinEntry';
import { WarehouseReturnReceipt } from './WarehouseReturnReceipt';
import { wmsApi, type WarehouseCustomerReturnDto } from '../../services/wmsApi';
import { RefreshCw, RotateCcw, Undo2 } from 'lucide-react';
import { SupplierEmptyState, SupplierResourceState } from '../supplier/SupplierResourceState';
import { WarehouseHeading, WarehouseFilters, WarehouseFacts } from './WarehouseWorkspace';
import { useCursorList } from '../common/useCursorList';

export { WarehouseReceiveTab } from './WarehouseReceiveTab';

interface ReturnBackRow {
  id?: string;
  orderId?: string;
  order_id?: string;
  orderNumber?: string;
  status?: string;
  reason?: string;
  supplierName?: string;
  supplier_name?: string;
  title?: string;
}

const statuses: Record<string, string> = {
  requested: 'درخواست‌شده', approved: 'آماده دریافت', shipped: 'در مسیر انبار', in_transit: 'در مسیر انبار',
  received: 'دریافت‌شده', refunded: 'وجه مسترد شد', rejected: 'ردشده', cancelled: 'لغوشده',
};
const card = 'min-w-0 space-y-3 rounded-[22px] border border-brand-border bg-white p-4 shadow-sm sm:p-5';
const secondaryAction = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand-border bg-white px-3 py-2 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60';

function useList(fetch: () => Promise<ReturnBackRow[]>) {
  const [items, setItems] = useState<ReturnBackRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try { setItems(await fetch()); }
    catch (cause) { setLoadError(cause instanceof Error ? cause.message : 'فهرست مرجوعی‌ها دریافت نشد.'); }
    finally { setLoading(false); }
  }, [fetch]);
  useEffect(() => { void reload(); }, [reload]);
  return { items, loading, loadError, reload };
}

function ListShell({ title, description, icon, loading, loadError, reload, empty, children }: {
  title: string; description: string; icon: ReactNode; loading: boolean; loadError: string; reload: () => Promise<void>; empty: boolean; children: ReactNode;
}) {
  return (
    <div className="space-y-4 pb-6">
      <WarehouseHeading title={title} description={description} icon={icon}
        action={<button type="button" disabled={loading} onClick={() => void reload()}
          className={secondaryAction}>
          <RefreshCw aria-hidden="true" className={`size-4 ${loading ? 'motion-safe:animate-spin' : ''}`} />به‌روزرسانی
        </button>} />
      <SupplierResourceState loading={loading} error={loadError} retry={() => void reload()} />
      {!loading && !loadError && empty && <SupplierEmptyState icon={icon} title="درخواست مرجوعی در این فهرست نیست." />}
      {!loading && !loadError && !empty && children}
    </div>
  );
}

function CustomerReturnCard({ item, onReceipt }: { item: WarehouseCustomerReturnDto; onReceipt: () => void }) {
  const [received, setReceived] = useState(false);
  const status = received && item.status !== 'refunded' ? 'received' : item.status;
  const orderNumber = item.orderNumber || item.orderId || item.order_id;
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 text-base font-extrabold text-slate-900">
          {item.returnCode ? 'مرجوعی' : 'سفارش'} <bdi dir="ltr" className="break-all font-mono">{item.returnCode || orderNumber || '—'}</bdi>
        </h3>
        {status && <span className="rounded-full bg-brand-soft px-3 py-1 text-xs font-bold text-brand-deep">{statuses[status] || status}</span>}
      </div>
      {item.destinationName && <p className="break-words text-sm text-slate-700">مقصد {item.destinationName}{item.destinationCity && ` · ${item.destinationCity}`}</p>}
      {item.trackingNumber && <p className="text-sm text-slate-700">کد رهگیری <bdi dir="ltr" className="break-all font-mono">{item.trackingNumber}</bdi></p>}
      {item.id ? (
        item.status === 'received' || item.status === 'refunded' ? <CustomerReturnBinEntry returnID={item.id} /> :
          <WarehouseReturnReceipt returnId={item.id} orderId={item.orderId ?? item.order_id}
            items={item.items ?? item.orderItems ?? item.order_items ?? []} onReceived={() => { setReceived(true); onReceipt(); }} />
      ) : <p role="alert" className="text-sm text-rose-800">شناسه مرجوعی در دسترس نیست.</p>}
      {(item.reason || (item.returnCode && orderNumber)) && <details className="border-t border-brand-border">
        <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand">جزئیات مرجوعی</summary>
        <dl className="space-y-1 text-sm text-slate-700">
          {item.returnCode && orderNumber && <div><dt className="inline font-bold">سفارش </dt><dd className="inline"><bdi dir="ltr" className="break-all font-mono">{orderNumber}</bdi></dd></div>}
          {item.reason && <div><dt className="inline font-bold">دلیل </dt><dd className="inline break-words">{item.reason}</dd></div>}
        </dl>
      </details>}
    </section>
  );
}

export function WarehouseCustomerReturnsTab() {
  const { items, loading, pending, error, refresh, retry, loadMore } =
    useCursorList(wmsApi.getCustomerReturnsPage, 'فهرست مرجوعی‌ها دریافت نشد.');
  const [filter, setFilter] = useState('');
  const [receivedIds, setReceivedIds] = useState<string[]>([]);
  function matches(item: WarehouseCustomerReturnDto) {
    if (!filter) return true;
    const status = item.id && receivedIds.includes(item.id) ? 'received' : item.status;
    return filter === 'received' ? status === 'received' || status === 'refunded'
      : filter === 'transit' ? status === 'shipped' || status === 'in_transit' : status === 'approved';
  }
  const [activeId, setActiveId] = useState<string>();
  const first = items.find(item => item.id && item.id === activeId && matches(item)) ?? items.find(matches);
  return (
    <div className="space-y-4 pb-6">
      <WarehouseHeading title="مرجوعی مشتریان" description="مرجوعی‌های در مسیر را پیگیری کنید و پس از تحویل، دریافت و جانمایی را ثبت کنید." icon={<RotateCcw />}
        action={<button type="button" disabled={pending} onClick={refresh} className={secondaryAction}>
          <RefreshCw aria-hidden="true" className={`size-4 ${pending ? 'motion-safe:animate-spin' : ''}`} />به‌روزرسانی
        </button>} />
      {loading && <SupplierResourceState loading error="" retry={retry} />}
      {!pending && !error && items.length === 0 && <SupplierEmptyState icon={<RotateCcw />} title="درخواست مرجوعی در این فهرست نیست." />}
      {!!items.length && <WarehouseFilters value={filter} change={setFilter} options={[
        ['', 'همه'], ['approved', 'آماده دریافت'], ['transit', 'در راه'], ['received', 'دریافت‌شده'],
      ]} />}
      <div className="wh-columns">
        <div className="wh-stack">
          {!first && !!items.length && <p role="status">در میان موارد بارگیری‌شده، نتیجه‌ای نیست.</p>}
          {items.map((item, index) => <div key={item.id || index} hidden={!matches(item)}
            onFocus={() => setActiveId(item.id)} onClick={() => setActiveId(item.id)}>
            <CustomerReturnCard item={item} onReceipt={() => {
              const id = item.id;
              if (id) setReceivedIds(ids => [...ids, id]);
              setFilter('');
            }} />
          </div>)}
        </div>
        {first && <WarehouseFacts title="اطلاعات مرجوعی" rows={[
          ['کد مرجوعی', first.returnCode], ['سفارش', first.orderNumber || first.orderId || first.order_id],
          ['کد رهگیری', first.trackingNumber], ['مقصد', first.destinationName],
        ]} />}
      </div>
      {error && <SupplierResourceState loading={false} error={error} retry={retry} />}
      {loadMore && !error && <button type="button" onClick={loadMore} disabled={pending} className={`${secondaryAction} w-full sm:w-auto`}>
        {pending ? 'در حال دریافت…' : 'نمایش مرجوعی‌های بیشتر'}
      </button>}
    </div>
  );
}

export function WarehouseReturnBacksTab() {
  const { items, ...state } = useList(wmsApi.getReturnBacks);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const filtered = items.filter(item => {
    const status = item.status ?? '';
    const matches = !filter || (filter === 'transit' ? ['in_transit', 'shipped'].includes(status) : status === 'received');
    return matches && (!term || [item.id, item.orderId, item.order_id, item.orderNumber, item.supplierName,
      item.supplier_name, item.title, item.reason].some(value => value?.toLowerCase().includes(term)));
  });
  const [selected, setSelected] = useState<ReturnBackRow>();
  const first = selected && filtered.includes(selected) ? selected : filtered[0];
  return (
    <ListShell title="پیگیری برگشت‌ها" description="وضعیت مرجوعی‌های در راه انبار یا دریافت‌شده را ببینید." icon={<Undo2 />} empty={items.length === 0} {...state}>
      <div className="wh-columns">
        <div className="wh-stack">
          <WarehouseFilters value={filter} change={setFilter} options={[['', 'همه'], ['transit', 'در راه'], ['received', 'دریافت‌شده']]} />
          <input type="search" className="wh-search" placeholder="نام تأمین‌کننده یا شماره سفارش" aria-label="جست‌وجوی برگشت‌ها"
            value={search} onChange={event => setSearch(event.target.value)} />
          {!filtered.length && <p role="status">برگشتی با این مشخصات پیدا نشد.</p>}
          {filtered.map((item, i) => (
            <section key={item.id || i} className={card}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 break-words text-base font-extrabold text-slate-900">
                  {item.supplierName || item.supplier_name || item.title || <>سفارش <bdi className="break-all font-mono">{item.orderNumber || item.orderId || item.order_id || item.id || '—'}</bdi></>}
                </h3>
                {item.status && <span className="rounded-full bg-brand-soft px-3 py-1 text-xs font-bold text-brand-deep">{statuses[item.status] || item.status}</span>}
              </div>
              {item.reason && <p className="break-words text-sm text-slate-700">{item.reason}</p>}
              <button type="button" className={secondaryAction} aria-pressed={first === item}
                onClick={() => setSelected(item)}>مشاهده جزئیات برگشت</button>
            </section>
          ))}
        </div>
        {first && <WarehouseFacts title="جزئیات برگشت" rows={[
          ['سفارش', first.orderNumber || first.orderId || first.order_id || first.id],
          ['تأمین‌کننده', first.supplierName || first.supplier_name],
          ['وضعیت', first.status && (statuses[first.status] || first.status)], ['علت برگشت', first.reason],
        ]} />}
      </div>
    </ListShell>
  );
}
