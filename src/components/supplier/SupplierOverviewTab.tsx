import { useState, type ReactNode } from 'react';
import { BarChart3, Boxes, Check, ChevronDown, ChevronLeft, CircleAlert, Clock, PackagePlus, ShoppingBag, Truck, Wallet } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { supplierApi, isSupplierProductActive, proposalStatusCounts } from '../../services/supplierApi';
import { getSupplierWorkCounts } from '../../services/panelWorkApi';
import { PanelWorkQueue } from '../common/PanelWorkQueue';
import { useSupplierResource } from './useSupplierResource';
import { SupplierResourceState } from './SupplierResourceState';
import { hasProposalDraft } from './supplierProposalDraft';

type Destination = 'ready' | 'overdue' | 'open' | 'awaiting-response' | 'prepare' | 'propose' | 'proposals'
  | 'pending-review' | 'needs-correction' | 'approved' | 'offer-ready';
type OverviewNavigation = {
  onNavigateTab: (tab: string, destination?: Destination) => void;
  sectionHref: (tab: string, destination?: Destination) => string;
};
type Products = ReturnType<typeof useSupplierResource<Awaited<ReturnType<typeof supplierApi.getProducts>>>>;
type Proposals = ReturnType<typeof useSupplierResource<Awaited<ReturnType<typeof supplierApi.getProposals>>>>;
const summaryClass = 'flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg font-bold text-slate-800 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden';
const linkClass = 'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold text-brand-deep hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand';

function OverviewLink({ tab, destination, children, className = linkClass, onNavigateTab, sectionHref }: OverviewNavigation & {
  tab: string;
  destination?: Destination;
  children: ReactNode;
  className?: string;
}) {
  return (
    <a href={sectionHref(tab, destination)} className={className} onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onNavigateTab(tab, destination);
    }}>{children}</a>
  );
}

function GettingStarted({ products, proposals, ...navigation }: OverviewNavigation & { products: Products; proposals: Proposals }) {
  const { toPersianDigits, supplierSession } = useStore();
  const draft = hasProposalDraft(supplierSession?.supplierId, supplierSession?.token);
  const methods = useSupplierResource(supplierApi.getShippingMethods);
  const warehouseEnabled = methods.data?.some(method => method.method === 'warehouse' && method.status === 'enabled') ?? false;
  const hasActiveProduct = products.data?.some(isSupplierProductActive) ?? false;
  const needsShipmentCheck = warehouseEnabled && hasActiveProduct;
  const shipments = useSupplierResource(needsShipmentCheck ? supplierApi.getShipments : noShipments);
  const resources = needsShipmentCheck ? [products, proposals, methods, shipments] : [products, proposals, methods];
  const loading = resources.some(resource => resource.loading);
  const error = resources.find(resource => resource.error)?.error ?? '';
  if (loading || error) {
    return <SupplierResourceState loading={loading} error={error} retry={() => {
      resources.filter(resource => resource.error).forEach(resource => { void resource.reload(); });
    }} />;
  }

  const hasProposal = (proposals.data?.length ?? 0) > 0;
  const rejected = proposals.data?.find(proposal => proposal.status === 'rejected');
  const awaitingProposal = proposals.data?.some(proposal => proposal.status === 'pending');
  const approved = proposals.data?.some(proposal => proposal.status === 'approved');
  const shippingReady = methods.data?.some(method => method.status === 'enabled') ?? false;
  const awaitingShipping = !shippingReady && methods.data?.some(method => method.status === 'requested');
  const hasSentShipment = shipments.data?.some(shipment => !['draft', 'created', 'cancelled'].includes(shipment.status)) ?? false;
  const steps: { title: string; detail: string; tab: string; destination?: Destination; action: string }[] = [];
  if (draft) {
    steps.push({ title: 'پیشنهاد نیمه‌کاره‌ات را کامل کن', detail: 'پیش‌نویس روی همین دستگاه ذخیره شده است. از همان مرحله ادامه بده.',
      tab: 'products', destination: 'propose', action: 'ادامهٔ پیش‌نویس' });
  }
  if (!hasActiveProduct) {
    if (rejected) {
      steps.push({ title: 'پیشنهاد نیازمند اصلاح را پیگیری کن',
        detail: rejected.rejection_reason?.trim() || 'بازخورد مدیر را بخوان، اطلاعات را ویرایش کن و دوباره برای بررسی بفرست.',
        tab: 'products', destination: 'needs-correction', action: 'دیدن بازخورد' });
    } else if (hasProposal) {
      steps.push({ title: awaitingProposal ? 'در انتظار بررسی کالا' : 'نتیجهٔ بررسی کالا را ببین',
        detail: 'در فهرست پیشنهادها می‌توانی نتیجه و کار بعدی را ببینی.', tab: 'products',
        destination: awaitingProposal ? 'pending-review' : approved ? 'approved' : 'proposals', action: 'پیگیری پیشنهاد کالا' });
    } else if (!draft) {
      steps.push({ title: 'اولین کالایت را پیشنهاد بده', detail: 'عکس، مدل، قیمت عمده و ابعاد را آماده کن. برای ثبت موجودی اولیه، یک انبار مبدأ فعال لازم است.',
        tab: 'products', destination: 'propose', action: 'پیشنهاد کالا' });
    }
  }
  if (!shippingReady) {
    steps.push({ title: awaitingShipping ? 'در انتظار تأیید روش ارسال' : 'روش ارسال را فعال کن',
      detail: awaitingShipping ? 'وضعیت درخواستت را می‌توانی در روش‌های ارسال ببینی.' : 'ارسال مستقیم یا تحویل به انبار مرکزی را انتخاب کن.',
      tab: 'shipping-methods', action: awaitingShipping ? 'دیدن وضعیت درخواست' : 'انتخاب روش ارسال' });
  }
  if (hasActiveProduct && warehouseEnabled && !hasSentShipment) {
    steps.push({ title: 'اولین بار را به انبار بفرست', detail: 'اقلام محموله را انتخاب کن و برای کارتن برچسب بگیر.',
      tab: 'inbound', destination: 'prepare', action: 'آماده‌سازی محموله' });
  }
  const activeProducts = (products.data ?? []).filter(isSupplierProductActive);
  if (activeProducts.some(product => product.fulfillmentMethod === 'supplier_direct' && !product.originSupplierWarehouseId)) {
    steps.push({ title: 'انبار مبدأ ارسال مستقیم را مشخص کن', detail: 'یک انبار فعال ثبت کن و در فهرست کالاها آن را به محصولات ارسال مستقیم وصل کن.',
      tab: 'my-warehouses', action: 'مدیریت انبارها' });
  } else if (activeProducts.length > 0 && activeProducts.every(product => product.offerReady === false)) {
    steps.push({ title: 'کالای تأییدشده را برای عرضه آماده کن', detail: 'موجودی قابل فروش و قیمت مدل‌ها را در کالاهای تأییدشده بررسی کن.',
      tab: 'products', action: 'بررسی کالاها' });
  }
  const [next, ...remaining] = steps;
  if (!next) {
    return <p className="business-overview-complete"><Check aria-hidden="true" className="size-4 shrink-0" /> راه‌اندازی حساب کامل است</p>;
  }
  return (
    <section aria-labelledby="supplier-next-title" className="business-overview-next">
      <p className="business-overview-kicker">قدم بعدی راه‌اندازی</p>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="supplier-next-title">{next.title}</h2>
          <p className="business-overview-next-copy break-words">{next.detail}</p>
        </div>
        <OverviewLink {...navigation} {...next} className="business-overview-next-action">
          {next.action}<ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
        </OverviewLink>
      </div>
      {remaining.length > 0 && (
        <details className="group business-overview-next-more">
          <summary className={summaryClass}><ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" /> {toPersianDigits(remaining.length)} کار دیگر برای راه‌اندازی</summary>
          <ul className="divide-y divide-brand-border">
            {remaining.map(step => (
              <li key={step.title} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-sm">{step.title}</span>
                <OverviewLink {...navigation} {...step}>{step.action}</OverviewLink>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const noShipments = async (): Promise<Awaited<ReturnType<typeof supplierApi.getShipments>>> => [];

function OfferProgress({ products, proposals, ...navigation }: OverviewNavigation & { products: Products; proposals: Proposals }) {
  const { toPersianDigits } = useStore();
  const counts = proposalStatusCounts(proposals.data ?? []);
  const hasOfferData = products.data?.every(product => typeof product.offerReady === 'boolean');
  const steps = [
    { destination: 'pending-review', label: 'در انتظار بررسی', count: proposals.data ? counts.pending : undefined },
    { destination: 'needs-correction', label: 'نیازمند اصلاح', count: proposals.data ? counts.rejected : undefined },
    { destination: 'approved', label: 'پیشنهاد تأییدشده', count: proposals.data ? counts.approved : undefined },
    { destination: 'offer-ready', label: 'کالای قابل عرضه', count: hasOfferData ? products.data?.filter(product => product.offerReady).length : undefined },
  ] as const;
  return (
    <section aria-labelledby="supplier-offer-progress">
      <h2 id="supplier-offer-progress" className="text-base font-extrabold text-slate-900">وضعیت بررسی و عرضهٔ کالا</h2>
      <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {steps.map(({ destination, label, count }) => (
          <li key={destination} className="min-w-0">
            <OverviewLink {...navigation} tab="products" destination={destination} className={`${linkClass} min-h-18 w-full flex-col items-start justify-between rounded-xl border border-brand-border bg-white py-2 xl:flex-row xl:items-center`}>
              <span className="min-w-0 break-words">{label}</span>
              {count !== undefined && <strong className={`min-w-7 rounded-md px-1 text-center tabular-nums ${destination === 'needs-correction' && count > 0 ? 'bg-amber-100 text-amber-900' : 'bg-brand-soft'}`}>{toPersianDigits(count)}</strong>}
            </OverviewLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OverviewNumbers({ products, ...navigation }: OverviewNavigation & { products: Products }) {
  const { formatPrice, toPersianDigits } = useStore();
  const report = useSupplierResource(supplierApi.getSalesReport);
  const balance = useSupplierResource(supplierApi.getSettlementBalance);
  const activeProducts = (products.data ?? []).filter(isSupplierProductActive);
  const stock = activeProducts.flatMap(product => {
    const units = product.stock;
    return units != null && Number.isFinite(units) ? [{ product, units }] : [];
  }).sort((a, b) => a.units - b.units).slice(0, 5);
  const stockScale = stock.at(-1)?.units ?? 0;
  return (
    <div className="space-y-4 border-t border-slate-100 pt-3">
      <SupplierResourceState loading={products.loading || report.loading || balance.loading} error={products.error || report.error || balance.error} retry={() => {
        if (products.error) void products.reload();
        if (report.error) void report.reload();
        if (balance.error) void balance.reload();
      }} />
      <div className="business-overview-supplier-data">
        <dl className="business-overview-metrics grid grid-cols-2 content-start gap-x-3 gap-y-4 text-sm">
          {[
            ['کالاهای فعال', products.data ? toPersianDigits(activeProducts.length) : undefined],
            ['سفارش‌های پرداخت‌شده', report.data ? toPersianDigits(report.data.orders_count) : undefined],
            ['واحدهای فروخته‌شده', report.data ? toPersianDigits(report.data.items_sold) : undefined],
            ['فروش پرداخت‌شده (مبلغ پایه)', report.data ? `${formatPrice(report.data.total_revenue)} تومان` : undefined],
            ['موجودی قابل برداشت', balance.data ? `${formatPrice(balance.data.available)} تومان` : undefined],
          ].filter(([, value]) => value !== undefined).map(([label, value]) => (
            <div key={label} className="min-w-0 py-1">
              <dt className="text-xs leading-5 text-slate-600">{label}</dt>
              <dd className="break-words font-extrabold tabular-nums text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>
        {stock.length > 0 && (
          <section aria-labelledby="supplier-lowest-stock">
            <h3 id="supplier-lowest-stock" className="font-bold text-slate-800">کالاها با کمترین موجودی ثبت‌شده</h3>
            {stockScale > 0 && <p className="mt-1 text-xs text-slate-600">مقیاس نمودار تا {toPersianDigits(stockScale)} عدد، بیشترین موجودی در این فهرست</p>}
            <ul className="mt-2 divide-y divide-slate-200">
              {stock.map(({ product, units }) => (
                <li key={product.id} className="business-overview-stock-row py-2 text-sm">
                  <span className="min-w-0 break-words text-slate-800">{product.title}</span>
                  <bdi className={`shrink-0 tabular-nums ${units > 0 ? 'text-slate-700' : 'font-bold text-rose-800'}`}>{toPersianDigits(units)} عدد</bdi>
                  {stockScale > 0 && <span className="business-overview-stock-bar" aria-hidden="true"><span style={{ inlineSize: `${(Math.max(0, units) / stockScale) * 100}%` }} /></span>}
                </li>
              ))}
            </ul>
            <OverviewLink {...navigation} tab="inventory">دیدن موجودی همهٔ کالاها <ChevronLeft aria-hidden="true" className="size-4" /></OverviewLink>
          </section>
        )}
      </div>
    </div>
  );
}

export function SupplierOverviewTab(navigation: OverviewNavigation) {
  const products = useSupplierResource(supplierApi.getProducts);
  const proposals = useSupplierResource(supplierApi.getProposals);
  const counts = useSupplierResource(getSupplierWorkCounts);
  const [showNumbers, setShowNumbers] = useState(false);
  const workItems = [
    { icon: Clock, label: 'سفارش‌های دیرکرده', count: counts.data?.overdue, urgent: true, tab: 'orders', destination: 'overdue' },
    { icon: ShoppingBag, label: 'سفارش‌های باز', count: counts.data?.ready, tab: 'orders', destination: 'ready' },
    { icon: Truck, label: 'محموله‌های باز', count: counts.data?.openCartons, tab: 'inbound', destination: 'open' },
    { icon: CircleAlert, label: 'مغایرت‌های نیازمند پاسخ', count: counts.data?.discrepancies, tab: 'discrepancies', destination: 'awaiting-response' },
  ] as const;
  const setupFirst = workItems.every(item => item.count === 0);
  const setup = <GettingStarted key="setup" {...navigation} products={products} proposals={proposals} />;
  return (
    <div className="business-overview">
      <div className="business-overview-lead">
        {setupFirst && setup}
        <PanelWorkQueue compactEmpty items={workItems.map(({ tab, destination, ...item }) => ({
          ...item, href: navigation.sectionHref(tab, destination), open: () => navigation.onNavigateTab(tab, destination),
        }))} loading={counts.loading} error={counts.error} retry={counts.reload} />
        {!setupFirst && setup}
      </div>

      <OfferProgress {...navigation} products={products} proposals={proposals} />

      <section aria-labelledby="supplier-quick-actions" className="business-overview-actions">
        <h2 id="supplier-quick-actions" className="text-base font-extrabold text-slate-900">کارهای پرکاربرد</h2>
        <ul className="mt-2 grid gap-1 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { tab: 'inbound', title: 'ثبت کالا و ارسال به انبار', icon: PackagePlus },
            { tab: 'products', title: 'پیگیری پیشنهادها', icon: Clock, destination: 'proposals' as const },
            { tab: 'inventory', title: 'بررسی موجودی کالاها', icon: Boxes },
            { tab: 'settlement', title: 'تسویه‌حساب', icon: Wallet },
          ].map(({ tab, title, icon: Icon, destination }) => (
            <li key={tab} className="min-w-0">
              <OverviewLink {...navigation} tab={tab} destination={destination} className={`${linkClass} w-full justify-between`}>
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 flex-1">{title}</span>
                <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
              </OverviewLink>
            </li>
          ))}
        </ul>
      </section>

      <details className="business-overview-report panel-surface group px-4 py-1 sm:px-5" onToggle={event => {
        if (event.currentTarget.open) setShowNumbers(true);
      }}>
        <summary className={summaryClass}>
          <BarChart3 aria-hidden="true" className="size-5 shrink-0 text-brand-deep" />
          <span className="flex-1">خلاصهٔ فروش و موجودی</span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-500 group-open:rotate-180" />
        </summary>
        {showNumbers && <OverviewNumbers {...navigation} products={products} />}
      </details>
    </div>
  );
}
