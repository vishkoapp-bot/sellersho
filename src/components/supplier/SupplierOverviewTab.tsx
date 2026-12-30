import { useState, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronLeft } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { supplierApi, isSupplierProductActive, proposalStatusCounts } from '../../services/supplierApi';
import { supplierSettlementApi } from '../../services/supplierSettlementApi';
import { ShippingIllustration } from './SupplierGuide';
import { getSupplierWorkCounts } from '../../services/panelWorkApi';
import { Metric, PanelAction, PanelEmpty, PanelIssue, PanelLoading, PanelTitle, fa } from '../common/MerchantUI';
import { useSupplierResource } from './useSupplierResource';
import { hasProposalDraft } from './supplierProposalDraft';

type Destination = 'ready' | 'overdue' | 'open' | 'awaiting-response' | 'prepare' | 'propose' | 'proposals'
  | 'pending-review' | 'needs-correction' | 'approved' | 'offer-ready';
type OverviewNavigation = {
  onNavigateTab: (tab: string, destination?: Destination) => void;
  sectionHref: (tab: string, destination?: Destination) => string;
};
type Products = ReturnType<typeof useSupplierResource<Awaited<ReturnType<typeof supplierApi.getProducts>>>>;
type Proposals = ReturnType<typeof useSupplierResource<Awaited<ReturnType<typeof supplierApi.getProposals>>>>;
type Step = { title: string; tab: string; destination?: Destination; action: string; done: boolean; waiting?: boolean; blocked?: boolean };
const noAccounts = async () => [];
const noShipments = async (): Promise<Awaited<ReturnType<typeof supplierApi.getShipments>>> => [];

function OverviewLink({ tab, destination, children, className = 'merchant-link', onNavigateTab, sectionHref }: OverviewNavigation & {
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

function Setup({ products, proposals, compact, ...navigation }: OverviewNavigation & {
  products: Products; proposals: Proposals; compact: boolean;
}) {
  const { supplierSession } = useStore();
  const draft = hasProposalDraft(supplierSession?.supplierId, supplierSession?.token);
  const accounts = useSupplierResource(compact ? noAccounts : supplierSettlementApi.listAccounts);
  const methods = useSupplierResource(supplierApi.getShippingMethods);
  const active = (products.data ?? []).filter(isSupplierProductActive);
  const warehouse = methods.data?.some(row => row.method === 'warehouse' && row.status === 'enabled');
  const checkShipments = warehouse && active.length > 0;
  const shipments = useSupplierResource(checkShipments ? supplierApi.getShipments : noShipments);
  const resources = checkShipments ? [products, proposals, methods, shipments] : [products, proposals, methods];
  const error = resources.find(item => item.error);
  if (error) return <PanelIssue retry={() => resources.forEach(item => { if (item.error) void item.reload(); })}>
    وضعیت راه‌اندازی دریافت نشد.
  </PanelIssue>;
  if (resources.some(item => item.loading)) return <PanelLoading label="دریافت وضعیت راه‌اندازی" rows={compact ? 1 : 4} />;
  const submitted = proposals.data?.length;
  const needsFix = proposals.data?.some(item => item.status === 'rejected');
  const pending = proposals.data?.find(item => item.status === 'pending');
  const approved = proposals.data?.some(item => item.status === 'approved');
  const shippingReady = methods.data?.some(row => row.status === 'enabled') ?? false;
  const waiting = !shippingReady && methods.data?.some(row => row.status === 'requested');
  const sent = shipments.data?.some(row => !['draft', 'created', 'cancelled'].includes(row.status));
  const missingOrigin = active.some(item => item.fulfillmentMethod === 'supplier_direct' && !item.originSupplierWarehouseId);
  const needsOffer = active.length > 0 && active.every(item => item.offerReady === false);
  const hasProduct = active.length > 0;
  const steps: Step[] = [
    draft ? { title: 'پیشنهاد نیمه‌کاره‌ات را کامل کن', tab: 'products', destination: 'propose',
      action: 'ادامهٔ پیش‌نویس', done: false }
      : hasProduct ? { title: 'تأیید کالا', tab: 'products', action: 'کالاهای من', done: true }
      : needsFix ? { title: 'اصلاح پیشنهاد کالا', tab: 'products', destination: 'needs-correction',
        action: 'دیدن بازخورد', done: false }
      : submitted ? { title: pending ? 'در انتظار بررسی کالا' : 'نتیجهٔ بررسی کالا', tab: 'products',
        destination: pending ? 'pending-review' : approved ? 'approved' : 'proposals',
        action: 'پیگیری پیشنهاد کالا', done: !!pending, waiting: !!pending }
      : { title: 'اولین کالای خود را ثبت کنید', tab: 'products', destination: 'propose',
        action: 'پیشنهاد کالا', done: false },
    { title: waiting ? 'در انتظار تأیید روش ارسال' : shippingReady ? 'روش ارسال فعال است' : 'روش ارسال فعال نیست', tab: 'shipping-methods',
      action: waiting ? 'دیدن وضعیت درخواست' : 'انتخاب روش ارسال', done: shippingReady, waiting: !!waiting },
  ];
  if (!compact) steps.push({ title: accounts.error || accounts.loading ? 'بررسی حساب بانکی' : 'ثبت حساب بانکی', tab: 'settlement',
    action: 'مدیریت حساب بانکی', done: !accounts.error && !!accounts.data?.length, blocked: accounts.loading });
  if (missingOrigin) steps.push({ title: 'انتخاب انبار مبدأ', tab: 'my-warehouses', action: 'مدیریت انبارها', done: false });
  if (warehouse) steps.push({ title: 'ارسال اولین محموله به انبار', tab: 'inbound',
    destination: 'prepare', action: 'آماده‌سازی محموله', done: !!sent, blocked: !hasProduct });
  if (!warehouse || needsOffer) steps.push({ title: 'بررسی قیمت و موجودی',
    tab: 'products', action: 'بررسی کالاها', blocked: !hasProduct, done: hasProduct && !needsOffer && !missingOrigin });
  const next = steps.find(step => !step.done && !step.waiting && !step.blocked)
    ?? steps.find(step => step.waiting) ?? steps.find(step => !step.done);
  const completed = steps.filter(step => step.done).length;
  const firstSubmission = pending && !hasProduct && !draft && !needsFix;
  const choosingShipping = firstSubmission && next?.tab === 'shipping-methods' && !waiting;
  if (!next) return <div className={compact ? 'supply-next' : 'merchant-stack'}>
    <strong className="merchant-line"><Check size={16} />راه‌اندازی حساب کامل است</strong>
    <OverviewLink {...navigation} tab="products" className={compact ? 'merchant-link' : 'merchant-button merchant-primary'}>
      <span className="merchant-line">کالاهای من <ChevronLeft size={16} /></span>
    </OverviewLink>
  </div>;
  const action = <OverviewLink {...navigation} tab={next.tab} destination={next.destination}
    className={compact ? 'merchant-link' : 'merchant-button merchant-primary business-overview-next-action'}>
    <span className="merchant-line">{next.action}<ArrowLeft size={20} aria-hidden /></span>
  </OverviewLink>;
  if (compact) return <div className="supply-next">
    <strong>{next.title}</strong>
    {action}
  </div>;
  return <div className={choosingShipping ? 'supplier-onboarding' : 'merchant-stack supplier-setup'}>
    <PanelTitle title="شروع همکاری" status={fa(completed) + ' از ' + fa(steps.length) + ' انجام شد'}
      help="برای پیشنهاد کالا، عکس، مشخصات، قیمت پیشنهادی شما و ابعاد را آماده کن. درخواست‌های باز در بخش «در انتظار بررسی» و نتیجهٔ تأیید در «کالاهای من» نمایش داده می‌شود. برای ثبت موجودی اولیه به انبار مبدأ فعال نیاز داری. با توجه به روش ارسال، انبار مبدأ را مشخص کن یا محموله را به انبار مرکزی بفرست." />
    <div className="merchant-stack">
    <progress className="supplier-progress" aria-label="پیشرفت شروع همکاری" max={steps.length} value={completed} />
    {firstSubmission && <OverviewLink {...navigation} tab="products" destination="pending-review" className="supplier-notice">
      <span className="supply-between"><strong>{pending.title}</strong><span className="supply-tag" data-pending>در حال بررسی</span></span>
      نیازی به ثبت دوباره نیست.
    </OverviewLink>}
    {choosingShipping && <div className="supplier-next-action">
      <div className="supply-between"><div><h3>قدم بعدی</h3>روش ارسال را انتخاب کنید.</div><ShippingIllustration /></div>
      {action}
    </div>}
    </div>
    <div className="merchant-stack">
    {choosingShipping && <h3>تکمیل راه‌اندازی</h3>}
    <ol className="supply-steps" data-first={firstSubmission || undefined}>
      {steps.map((step, index) => (firstSubmission && !index) || (choosingShipping && next === step) ? null : <li key={step.title} aria-current={step === next ? 'step' : undefined}>
        <span aria-hidden>{step.done ? <Check size={16} /> : fa(index + 1)}</span>
        {step === next && !step.waiting
          ? <span>{step.title}<span className="merchant-kicker">قدم بعدی</span></span>
          : <OverviewLink {...navigation} tab={step.tab} destination={step.destination} className="supply-step">
            {step.title}<span>{step.waiting ? 'پیگیری' : step.done ? 'انجام شد' : <ChevronLeft size={16} aria-hidden />}</span>
          </OverviewLink>}
      </li>)}
    </ol>
    {choosingShipping && <p className="supplier-notice">در زمان بررسی کالا می‌توانید سایر مراحل را انجام دهید. نتیجه را از بخش اعلان‌ها پیگیری کنید.</p>}
    </div>
    {!choosingShipping && <div className="supplier-next-action">
      {next.tab === 'shipping-methods' && !waiting && <div className="supply-between"><strong>چه کسی سفارش را می‌فرستد؟</strong><ShippingIllustration /></div>}
      {action}
    </div>}
  </div>;
}

function SupplyBalance({ balance, ...navigation }: OverviewNavigation & {
  balance: ReturnType<typeof useSupplierResource<Awaited<ReturnType<typeof supplierApi.getSettlementBalance>>>>;
}) {
  const amount = balance.data;
  return <section className="merchant-sheet supply-balance">
    <PanelTitle title="حساب من" help="موجودی قابل برداشت پس از کسر درخواست‌های در حال بررسی و سایر هزینه‌های حساب نشان داده می‌شود. درآمد قطعی مبلغ پایهٔ سفارش‌های پرداخت‌شده و تحویل‌شده است."
      action={<OverviewLink {...navigation} tab="settlement">تسویه‌حساب <ChevronLeft size={16} /></OverviewLink>} />
    {balance.loading ? <PanelLoading label="دریافت موجودی حساب" rows={3} />
      : balance.error || !Number.isSafeInteger(amount?.available)
        ? <PanelIssue retry={balance.reload}>موجودی حساب دریافت نشد.</PanelIssue>
        : <dl>
          <Metric label="موجودی قابل برداشت" value={amount?.available} prominent />
          {Number.isSafeInteger(amount?.reserved) && <Metric label="در انتظار بررسی" value={amount?.reserved} />}
          {Number.isSafeInteger(amount?.earned) && <Metric label="درآمد قطعی" value={amount?.earned} />}
        </dl>}
  </section>;
}

function SalesAndStock({ products, ...navigation }: OverviewNavigation & { products: Products }) {
  const report = useSupplierResource(supplierApi.getSalesReport);
  const activeProducts = (products.data ?? []).filter(isSupplierProductActive);
  const stock = activeProducts.flatMap(product =>
    product.stock != null && Number.isFinite(product.stock) ? [{ product, units: product.stock }] : []
  ).sort((a, b) => a.units - b.units).slice(0, 5);
  const sales = report.data;
  return <div className="merchant-stack">
    {report.loading ? <PanelLoading rows={2} label="دریافت گزارش فروش" />
      : report.error || !sales || ![sales.orders_count, sales.items_sold, sales.total_revenue].every(Number.isFinite)
        ? <PanelIssue retry={report.reload}>گزارش فروش دریافت نشد.</PanelIssue>
        : <dl className="merchant-strip">
          <div><dt>سفارش‌های پرداخت‌شده</dt><dd>{fa(sales.orders_count)}</dd></div>
          <div><dt>واحدهای فروخته‌شده</dt><dd>{fa(sales.items_sold)}</dd></div>
          <div><dt>فروش پایه (تومان)</dt><dd>{fa(sales.total_revenue)}</dd></div>
        </dl>}
    {products.loading ? <PanelLoading label="دریافت موجودی کالاها" rows={3} />
      : products.error ? <PanelIssue retry={products.reload}>موجودی کالاها دریافت نشد.</PanelIssue>
      : stock.length ? <section>
        <PanelTitle title="کمترین موجودی" status={fa(activeProducts.length) + ' کالای فعال'}
          help="تا پنج کالا با کمترین موجودی ثبت‌شده در این فهرست دیده می‌شوند." />
        <ul>{stock.map(({ product, units }) => <li className="merchant-links border-b py-2 text-sm" key={product.id}>
          <span className="min-w-0 flex-1">{product.title}</span><strong>{fa(units)} عدد</strong>
        </li>)}</ul>
        <OverviewLink {...navigation} tab="inventory">دیدن موجودی همهٔ کالاها <ChevronLeft size={16} /></OverviewLink>
      </section> : <PanelEmpty title="موجودی ثبت‌شده‌ای نداری" detail="موجودی کالاهای فعال را در انبار بررسی کن."
        action={<OverviewLink {...navigation} tab="inventory">بررسی موجودی</OverviewLink>} />}
  </div>;
}

export function SupplierOverviewTab(navigation: OverviewNavigation) {
  const { toPersianDigits } = useStore();
  const offerCount = new Intl.NumberFormat('fa-IR', { numberingSystem: toPersianDigits(0) === '۰' ? 'arabext' : 'latn' });
  const products = useSupplierResource(supplierApi.getProducts);
  const proposals = useSupplierResource(supplierApi.getProposals);
  const counts = useSupplierResource(getSupplierWorkCounts);
  const balance = useSupplierResource(supplierApi.getSettlementBalance);
  const [showNumbers, setShowNumbers] = useState(false);
  const work = [
    { label: 'سفارش‌های دیرکرده', count: counts.data?.overdue, tab: 'orders', destination: 'overdue' },
    { label: 'مغایرت‌های نیازمند پاسخ', count: counts.data?.discrepancies, tab: 'discrepancies', destination: 'awaiting-response' },
    { label: 'سفارش‌های باز', count: counts.data?.ready, tab: 'orders', destination: 'ready' },
    { label: 'محموله‌های باز', count: counts.data?.openCartons, tab: 'inbound', destination: 'open' },
  ] as const;
  const priority = work.find(row => row.count != null && row.count > 0);
  const known = !counts.loading && !counts.error && work.every(row => Number.isSafeInteger(row.count));
  const proposalCounts = proposalStatusCounts(proposals.data ?? []);
  const hasOffers = products.data?.every(row => typeof row.offerReady === 'boolean');
  const offerLinks = [
    ['pending-review', 'در انتظار بررسی', proposalCounts.pending],
    ['needs-correction', 'نیازمند اصلاح', proposalCounts.rejected],
    ['approved', 'کالاهای من', products.data?.length],
    ['offer-ready', 'کالای قابل عرضه', hasOffers ? products.data?.filter(row => row.offerReady).length : undefined],
  ] as const;
  const queue = <ul className="supply-counts">
    {[...work].sort((a, b) => Number(b === priority) - Number(a === priority)).map(row => <li key={row.label}>
      <OverviewLink {...navigation} tab={row.tab} destination={row.destination}
        className={priority === row ? 'merchant-button merchant-primary' : 'supply-queue-link'}>
        <span>{row.label}</span><bdi>{row.count != null ? fa(row.count) : '—'}</bdi>
        {priority === row ? <ArrowLeft size={20} aria-hidden /> : <ChevronLeft size={16} aria-hidden />}
      </OverviewLink>
    </li>)}
  </ul>;
  const unavailable = products.error && proposals.error && counts.error;
  return <div className="merchant-stack supply-home">
    <div className="supply-lead">
      <section aria-label="کارهای امروز" className="merchant-sheet supply-priority">
        {unavailable ? <>
          <PanelTitle title="پیشخوان در دسترس نیست" />
          <p role="alert" className="merchant-meta">وضعیت کالاها و سفارش‌ها دریافت نشد.</p>
          <PanelAction onClick={() => {
            void products.reload();
            void proposals.reload();
            void counts.reload();
            if (balance.error) void balance.reload();
          }}>تلاش دوباره</PanelAction>
        </> : counts.loading ? <PanelLoading label="دریافت کارهای امروز" rows={4} />
          : !known ? <PanelIssue retry={counts.reload}>کارهای امروز دریافت نشد.</PanelIssue>
          : priority && <>
            <PanelTitle title="کارهای امروز"
              help="سفارش‌های دیرکرده ممکن است در شمار سفارش‌های باز هم باشند. هر ردیف، همان فهرست را با فیلتر درست باز می‌کند." />
            {queue}
          </>}
        {!unavailable && !counts.loading && <Setup {...navigation} products={products} proposals={proposals} compact={known && !!priority} />}
      </section>
      <SupplyBalance balance={balance} {...navigation} />
    </div>
    {known && !priority && <details className="supply-fold">
      <summary>کارهای امروز <span className="merchant-meta">سفارش، محموله یا مغایرت بازی ندارید</span><ChevronDown size={16} /></summary>
      {queue}
    </details>}
    {!unavailable && <section aria-labelledby="supplier-offer-progress">
      <div className="merchant-title">
        <h2 id="supplier-offer-progress">بررسی و عرضهٔ کالا</h2>
        <OverviewLink {...navigation} tab="products" destination="proposals">پیگیری درخواست‌های باز <ChevronLeft size={16} /></OverviewLink>
      </div>
      {products.loading || proposals.loading ? <PanelLoading label="دریافت وضعیت کالاها" rows={2} />
        : products.error || proposals.error ? <PanelIssue retry={() => {
          if (products.error) void products.reload();
          if (proposals.error) void proposals.reload();
        }}>وضعیت درخواست‌ها کامل دریافت نشد.</PanelIssue>
        : !products.data?.length && !proposals.data?.length
          ? <p className="merchant-meta">پیشنهادی ثبت نشده است. نتیجهٔ بررسی هر کالا اینجا نمایش داده می‌شود.</p>
          : <ul className="supply-counts">
            {offerLinks.map(([destination, label, value]) => <li key={destination}>
              <OverviewLink {...navigation} tab="products" destination={destination} className="supply-queue-link">
                {label}<bdi>{value != null ? offerCount.format(value) : '—'}</bdi><ChevronLeft size={16} aria-hidden />
              </OverviewLink>
            </li>)}
          </ul>}
    </section>}
    <details className="supply-fold" onToggle={event => {
      if (event.currentTarget.open) setShowNumbers(true);
    }}>
      <summary>خلاصهٔ فروش و موجودی <ChevronDown aria-hidden size={16} /></summary>
      {showNumbers && <SalesAndStock {...navigation} products={products} />}
    </details>
    <nav className="merchant-links" aria-label="کارهای پرکاربرد">
      <OverviewLink {...navigation} tab="inbound">ارسال به انبار <ChevronLeft size={16} /></OverviewLink>
      <OverviewLink {...navigation} tab="inventory">بررسی موجودی کالاها <ChevronLeft size={16} /></OverviewLink>
    </nav>
  </div>;
}
