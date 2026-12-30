import { useState, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronLeft, Lock, Package, Link2, Percent, Target, Store, MessageSquareText } from 'lucide-react';
import { fa, Metric, PanelAction, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';
import { SellerActivity } from './SellerActivity';
import { useStore } from '../../context/StoreContext';
import { isMockMode } from '../../services/apiClient';
import { recordStoreLinkShared, shareStoreLink } from '../../services/storeLinkShare';
import { SellerStoreShare } from './SellerCatalogStatus';
import type { SellerDashboardTab } from '../../utils/routing';
import type { SellerWorkFilter } from './SellerNavigation';
import { useSellerGoalSignals } from './useSellerGoalSignals';
import { suggestedNextStep, type RoadmapStepId } from './sellerGoalRoadmap';

interface Props {
  secondaryAction?: boolean;
  reviewLabel?: string;
  onWork?: (work?: { slug: string; count: number }) => void;
  onNavigateTab: (tab: string, work?: SellerWorkFilter, options?: { flow?: 'add' }) => void;
  sectionHref: (tab: SellerDashboardTab, work?: SellerWorkFilter) => string;
  storefrontHref?: string;
}

function SellerShortcut({ tab, work, onNavigateTab, sectionHref, children, className }: {
  tab: SellerDashboardTab;
  work?: SellerWorkFilter;
  onNavigateTab: Props['onNavigateTab'];
  sectionHref: Props['sectionHref'];
  children: ReactNode;
  className?: string;
}) {
  return (
    <a href={sectionHref(tab, work)} className={className} onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onNavigateTab(tab, work);
    }}>{children}</a>
  );
}

const steps: Record<RoadmapStepId, [string, string]> = {
  store: ['ساخت فروشگاه', 'تکمیل مشخصات فروشگاه'],
  product: ['انتخاب کالا و سود', 'افزودن اولین محصول'],
  margin: ['آماده‌سازی برای فروش', 'بررسی قیمت و موجودی'],
  share: ['معرفی فروشگاه', 'اشتراک‌گذاری لینک فروشگاه'],
};

export function SellerOverviewTab({ reviewLabel, onWork, onNavigateTab, sectionHref, storefrontHref, secondaryAction }: Props) {
  const { currentStore } = useStore();
  const goal = useSellerGoalSignals(onWork);
  const { signals, roadmap, report } = goal;
  const [shareMessage, setShareMessage] = useState('');
  const [sharing, setSharing] = useState(false);
  const copied = shareMessage.includes('کپی شد');
  const mockMode = isMockMode();
  const shortcuts = { onNavigateTab, sectionHref };
  const shareStore = async () => {
    if (!storefrontHref || sharing) return;
    setSharing(true);
    try {
      if (copied) {
        if (currentStore.slug && await recordStoreLinkShared(currentStore.slug)) {
          goal.markShared();
          setShareMessage('اشتراک لینک ثبت شد.');
        } else setShareMessage('لینک کپی شد، اما تأیید ارسال ثبت نشد. دوباره تلاش کن.');
        return;
      }
      const outcome = await shareStoreLink(currentStore?.slug, new URL(storefrontHref, window.location.origin).href);
      if (outcome.recorded) goal.markShared();
      setShareMessage(outcome.message);
    } finally {
      setSharing(false);
    }
  };
  const stepAction = (step: RoadmapStepId) => {
    if (step === 'store') onNavigateTab('store-setup');
    else if (step === 'product') onNavigateTab('catalog', undefined, { flow: 'add' });
    else if (step === 'margin') onNavigateTab('catalog', (signals.attentionCount ?? 0) > 0 ? 'attention' : undefined);
    else void shareStore();
  };
  const failed = goal.signalsFailed || goal.work?.failed;
  const loading = !mockMode && !failed && (!goal.setup || !goal.counts || goal.workLoading);
  const hasWork = (signals.orderFollowUp ?? 0) > 0;
  const setup = !roadmap.complete && !(goal.setupFailed && signals.selectedCount > 0) && !hasWork;
  const next = roadmap.nextStep;
  const suggestion = suggestedNextStep(signals);
  const add = () => stepAction('product');
  const actionClass = secondaryAction ? 'merchant-button merchant-secondary' : 'merchant-button merchant-primary';
  const shareButton = <PanelAction secondary={secondaryAction} arrow pending={sharing} onClick={shareStore}
    reason={!storefrontHref ? 'نشانی فروشگاه در دسترس نیست.' : undefined}>
    {copied ? 'لینک را برای مشتری فرستادم' : steps.share[1]}
  </PanelAction>;
  const amounts = [goal.availableBalance, goal.pendingProfit, goal.accountBalance];
  const missingStatus = failed && !hasWork && !signals.attentionCount;
  const retry = <PanelIssue retry={goal.retry} primary={missingStatus && !secondaryAction}>وضعیت فروشگاه کامل دریافت نشد.</PanelIssue>;
  const work = hasWork
    ? { title: `${fa(signals.orderFollowUp!)} سفارش نیاز به پیگیری دارد`, action:
      <SellerShortcut {...shortcuts} tab="orders" work="follow-up" className={actionClass}>
        <span>پیگیری سفارش‌ها <ArrowLeft size={20} aria-hidden="true" /></span>
      </SellerShortcut> }
    : suggestion === 'catalog-attention'
      ? { title: `${fa(signals.attentionCount!)} کالا نیاز به رسیدگی دارد`, action:
        <SellerShortcut {...shortcuts} tab="catalog" work="attention" className={actionClass}>
          <span>بررسی کالاها <ArrowLeft size={20} aria-hidden="true" /></span>
        </SellerShortcut> }
      : suggestion === 'share-link'
        ? { title: 'فروشگاهت آمادهٔ معرفی است', action: shareButton }
        : { title: suggestion === 'add-product' ? 'هنوز کالای قابل خرید نداری' : 'ویترینت را به‌روز کن',
          action: <PanelAction secondary={secondaryAction} arrow onClick={add}>افزودن محصول</PanelAction> };

  return <div className="merchant-stack seller-home">
    <PanelTitle title="خانه" subtitle={setup ? 'قدم بعدی برای شروع فروش را ببین.' : 'خلاصهٔ فروشگاه، سفارش‌ها و مبلغ قابل برداشت'} />
    {signals.contractPending && <SellerShortcut {...shortcuts} tab="store-setup" className="merchant-row">
      قرارداد همکاری منتظر تأیید توست <ChevronLeft size={20} />
    </SellerShortcut>}
    <div className="seller-home-lead">
      <div className="merchant-stack">
      {!loading && !setup && <div className="merchant-sheet seller-sales">
        <dl>
          <Metric label="فروش ۳۰ روز اخیر" value={report === null ? null : report?.revenue} />
          <div><dt>تعداد سفارش</dt><dd><span className="sr-only">۳۰ روز اخیر</span>{report?.orders == null ? '—' : fa(report.orders) + ' سفارش'}{report?.units != null && <small> · {fa(report.units)} کالا</small>}</dd></div>
        </dl>
        {report === null ? <button className="merchant-link" onClick={goal.retry}>تلاش دوباره</button>
          : <SellerShortcut {...shortcuts} tab="analytics" className="merchant-link">تحلیل فروش <ChevronLeft size={16} /></SellerShortcut>}
      </div>}
      {loading ? <section className="merchant-sheet"><PanelLoading label="دریافت وضعیت فروشگاه" rows={4} /></section>
        : missingStatus ? <section className="merchant-sheet">
          <PanelTitle title="وضعیت فروشگاه" />{retry}
        </section> : setup && next ? (
          <section className="merchant-sheet seller-start" aria-label="پیشرفت راه‌اندازی">
            <PanelTitle title="راه‌اندازی فروشگاه" help="کالا را از کاتالوگ انتخاب کن و سود را همان‌جا ببین یا تغییر بده. وقتی یک کالا قیمت و موجودی معتبر داشته باشد و در فروشگاه دیده شود، می‌توانی لینک فروشگاهت را برای مشتری بفرستی."
              action={<span className="merchant-meta">{fa(roadmap.doneCount)} از {fa(roadmap.steps.length)} انجام شد</span>} />
            <ol className="seller-path">
              {roadmap.steps.map(({ id, state }, i) => <li key={id} data-step={state} aria-current={state === 'next' ? 'step' : undefined}>
                <span className="seller-marker" aria-hidden="true">{state === 'done' ? <Check size={16} /> : fa(i + 1)}</span>
                {state === 'next' ? <span id="seller-current-step">{steps[id][0]}<strong>قدم بعدی</strong></span>
                  : <button type="button" onClick={() => stepAction(id)} disabled={state === 'locked'}
                      aria-label={steps[id][1]} aria-describedby={`seller-step-${id}`}>
                      {steps[id][0]}
                      <span id={`seller-step-${id}`} className="merchant-line">
                        {state === 'done' ? 'انجام شد' : <><Lock size={16} aria-hidden="true" />پس از قدم {fa(i)}</>}
                      </span>
                    </button>}
              </li>)}
            </ol>
            {next === 'margin' && <p className="merchant-meta">هنوز هیچ کالایی قابل خرید نیست.</p>}
            {next === 'share' ? shareButton : <PanelAction secondary={secondaryAction} arrow aria-describedby="seller-current-step" onClick={() => stepAction(next)}>{steps[next][1]}</PanelAction>}
          </section>
        ) : (
          <section className="merchant-sheet seller-work" aria-label="کارهای امروز">
            <p className="merchant-kicker">اولویت امروز {hasWork && <span className="merchant-tag">نیازمند پیگیری</span>}</p>
            <h2 id="seller-active-home-title">{work.title}</h2>
            <p className="merchant-meta">{signals.publishedCount != null
              ? `${fa(signals.publishedCount)} کالا در این فروشگاه قابل خرید است` : 'وضعیت انتشار نامشخص است'}</p>
            {work.action}
          </section>
        )}
      {!setup && !loading && (!!signals.attentionCount || !!reviewLabel) && <section className="merchant-sheet seller-today">
        <h3>کارهای امروز</h3>
        {!!signals.attentionCount && <SellerShortcut tab="catalog" work="attention" {...shortcuts} className="merchant-row">
          <Package aria-hidden size={20} />{fa(signals.attentionCount)} کالا نیاز به بررسی دارد<ChevronLeft size={18} />
        </SellerShortcut>}
        {!!reviewLabel && <SellerShortcut tab="reviews" {...shortcuts} className="merchant-row">
          <MessageSquareText aria-hidden size={20} />{reviewLabel} نظر در انتظار بررسی<ChevronLeft size={18} />
        </SellerShortcut>}
      </section>}
      </div>
      <div className="merchant-stack">
      <section className="merchant-sheet seller-cash" aria-label="خلاصهٔ فروش و درآمد">
        <PanelTitle title="درآمد من" help="ماندهٔ حساب و مبلغ قابل برداشت از کیف پول همین فروشگاه خوانده می‌شوند. سود در انتظار آزادسازی را به مانده اضافه نکن. درخواست‌های واریز را در کیف پول ببین."
          action={<SellerShortcut tab="wallet" {...shortcuts} className="merchant-link">کیف پول <ChevronLeft size={16} /></SellerShortcut>} />
        <dl>
          <Metric label="موجودی قابل برداشت" value={goal.availableBalance} prominent />
          {!amounts.every(amount => amount === null) && <>
            <Metric label="سود در راه" value={goal.pendingProfit}
              hint={goal.pendingProfit != null && goal.pendingProfit > 0 ? 'پس از پایان مهلت مرجوعی' : undefined} />
            <Metric label="ماندهٔ حساب" value={goal.accountBalance} />
          </>}
        </dl>
        {(goal.availableBalance ?? 0) < 0 && <p className="merchant-meta">موجودی منفی است. فعلاً امکان برداشت نداری.</p>}
        {amounts.includes(null) &&
          <button className="merchant-link" type="button" onClick={goal.retry}>تلاش دوباره برای دریافت مبالغ</button>}
      </section>
      <section className="merchant-sheet seller-quick">
        <h3>دسترسی سریع</h3>
        {!setup && <button type="button" className="merchant-row" onClick={add}><Package aria-hidden size={20} />افزودن کالا<ChevronLeft size={18} /></button>}
        <SellerShortcut tab="links" {...shortcuts} className="merchant-row"><Link2 aria-hidden size={20} />معرفی فروشگاه<ChevronLeft size={18} /></SellerShortcut>
        <SellerShortcut tab="goals" {...shortcuts} className="merchant-row"><Target aria-hidden size={20} />هدف‌های من <ChevronLeft size={18} /></SellerShortcut>
        {!setup && <SellerShortcut tab="catalog" {...shortcuts} className="merchant-row">
          <Store aria-hidden size={20} />کالاهای فروشگاه <span>{fa(signals.selectedCount)} کالا</span><ChevronLeft size={18} />
        </SellerShortcut>}
        {!setup && <SellerShortcut tab="pricing" {...shortcuts} className="merchant-row"><Percent aria-hidden size={20} />تنظیم سود <ChevronLeft size={18} /></SellerShortcut>}
      </section>
      </div>
    </div>
    {failed && (hasWork || !!signals.attentionCount) && retry}
    {shareMessage && <p role="status">{shareMessage}</p>}
    {!loading && !setup && storefrontHref && (hasWork || suggestion !== 'share-link') &&
      <div className="merchant-sheet"><SellerStoreShare href={storefrontHref} onRecorded={goal.markShared} /></div>}
    {!mockMode && !setup && !loading && storefrontHref && <SellerActivity key={currentStore.id} navigate={onNavigateTab} />}
  </div>;
}
