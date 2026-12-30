import { useState } from 'react';
import { BadgePercent, Check, ChevronDown, ChevronLeft, Gift, Link2, Megaphone, Package, Percent, Share2, ShoppingBag, Store, TicketPercent, TrendingUp, Wallet, type LucideIcon } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import type { SellerDashboardTab } from '../../utils/routing';
import { fa, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';
import type { SellerWorkFilter } from './SellerNavigation';
import { useSellerGoalSignals } from './useSellerGoalSignals';
import { sellerGoals, type GoalId, type GoalState } from './sellerGoalRoadmap';

interface Props {
  onWork?: (work?: { slug: string; count: number }) => void;
  onNavigateTab: (tab: string, work?: SellerWorkFilter, options?: { flow?: 'add' }) => void;
  sectionHref: (tab: SellerDashboardTab, work?: SellerWorkFilter) => string;
}

const goalCopy: Record<GoalId, { title: string; icon: LucideIcon; tab: SellerDashboardTab; work?: SellerWorkFilter; flow?: 'add' }> = {
  store: { title: 'ساخت فروشگاه', icon: Store, tab: 'store-setup' },
  products: { title: 'افزودن محصول به فروشگاه', icon: Package, tab: 'catalog', flow: 'add' },
  margin: { title: 'تنظیم سود کالاها', icon: Percent, tab: 'pricing' },
  share: { title: 'اشتراک‌گذاری لینک فروشگاه', icon: Share2, tab: 'links' },
  orders: { title: 'گرفتن و پیگیری سفارش', icon: ShoppingBag, tab: 'orders' },
  income: { title: 'برداشت درآمد', icon: Wallet, tab: 'wallet' },
  growth: { title: 'معرفی و تخفیف', icon: TrendingUp, tab: 'discount-campaigns' },
};

const stateTag: Record<GoalState, string> = {
  done: 'انجام شد', next: 'قدم بعدی', ready: 'آماده', open: '',
};
const growthLinks = [
  ['discount-campaigns', 'کمپین تخفیف', BadgePercent],
  ['discount-codes', 'کد تخفیف', TicketPercent],
  ['ads', 'تبلیغات فروشگاه', Megaphone],
  ['referral', 'دعوت از همکاران', Gift],
  ['links', 'لینک و کد QR', Link2],
] as const;

export function SellerGoalsTab({ onWork, onNavigateTab, sectionHref }: Props) {
  const { currentStore } = useStore();
  const goal = useSellerGoalSignals(onWork);
  const { signals, setup, availableBalance } = goal;
  const [growthOpen, setGrowthOpen] = useState(false);
  const failed = goal.signalsFailed || goal.work?.failed;
  const detail: Record<GoalId, string> = {
    store: signals.contractPending ? 'قرارداد در انتظار تأیید توست' : currentStore?.name || 'نام و نشانی فروشگاه',
    products: signals.selectedCount ? `${fa(signals.selectedCount)} کالا در ویترین` : 'از کاتالوگ انتخاب کن',
    margin: signals.publishedCount == null ? 'بررسی قیمت و سود' : `${fa(signals.publishedCount)} کالای قابل خرید`,
    share: signals.linkShared ? 'ارسال لینک ثبت شده است' : 'لینک مخصوص همین فروشگاه',
    orders: signals.orderFollowUp ? `${fa(signals.orderFollowUp)} سفارش نیاز به پیگیری دارد` : 'وضعیت ارسال و تحویل',
    income: availableBalance == null ? 'بررسی کیف پول' : `${fa(availableBalance)} تومان ${availableBalance < 0 ? 'ماندهٔ منفی' : 'قابل برداشت'}`,
    growth: 'کمپین، کد تخفیف و دعوت',
  };
  const visit = (tab: SellerDashboardTab, work?: SellerWorkFilter, flow?: 'add') =>
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onNavigateTab(tab, work, flow ? { flow } : undefined);
    };
  const goals = sellerGoals(signals);
  const next = goals.find(item => item.state === 'next')?.id;
  const action = next && goalCopy[next];
  const filter = next === 'orders' && signals.orderFollowUp ? 'follow-up' : undefined;
  const { steps, doneCount } = goal.roadmap;
  return <div className="merchant-stack seller-goals">
    <PanelTitle title="هدف‌های من" subtitle="از ساخت فروشگاه تا اولین فروش" help="قدم بعدی از روی وضعیت همین فروشگاه پیشنهاد می‌شود. قیمت و سود را می‌توانی هنگام انتخاب کالا تغییر بدهی. تخفیف فروشگاه از سود خودت کم می‌شود." />
    <section aria-label="پیشرفت فروشگاه" className="merchant-sheet merchant-stack">
      {!failed && !goal.workLoading && <div className="seller-progress">
        <div className="merchant-links"><h3>مسیر اولین فروش</h3><span className="merchant-tag">{fa(doneCount)} از {fa(steps.length)} مرحلهٔ راه‌اندازی</span></div>
        <progress aria-label="پیشرفت راه‌اندازی" max={steps.length} value={doneCount} />
        <div className="seller-illustrated">
          <div><p className="merchant-meta">{action ? 'قدم بعدی' : 'راه‌اندازی تکمیل شد'}</p>
            <strong>{action ? action.title : 'فروشگاهت آماده است'}</strong>
            {next && <p className="merchant-meta">{detail[next]}</p>}
          </div>
          <img width="112" height="112" alt="" src="/assets/seller-journey-1712ec44ac5f12cd.webp" />
        </div>
        {action && <a className="merchant-button merchant-primary" href={sectionHref(action.tab, filter) + (action.flow ? '&flow=add' : '')}
          onClick={visit(action.tab, filter, action.flow)}><span>{action.title}<ChevronLeft size={18} aria-hidden /></span></a>}
      </div>}
      {failed && <PanelIssue retry={goal.retry}>بعضی هدف‌ها بارگذاری نشدند.</PanelIssue>}
      {goal.workLoading && !failed ? <PanelLoading label="بررسی هدف‌ها" rows={7} /> :
        <ul className="merchant-directory">
          {goals.map(({ id, state }) => {
            const { title, icon: Icon, tab, flow } = goalCopy[id];
            const work = id === 'orders' && signals.orderFollowUp ? 'follow-up' : undefined;
            const tag = !failed || work ? stateTag[state] : '';
            const lead = <><Icon aria-hidden="true" size={20} />
              <span><strong>{title}</strong><small>{detail[id]}</small></span></>;
            if (id === 'growth') return <li key={id}>
              <button type="button" aria-expanded={growthOpen} onClick={() => setGrowthOpen(value => !value)}>
                {lead}<ChevronDown aria-hidden="true" size={20} />
              </button>
              {growthOpen && <ul>{growthLinks.map(([to, label, Symbol]) =>
                <li key={to}><a href={sectionHref(to)} onClick={visit(to)}>
                  <Symbol aria-hidden="true" size={20} /><span>{label}</span><ChevronLeft aria-hidden="true" size={16} />
                </a></li>)}</ul>}
            </li>;
            return <li key={id}>
              <a href={sectionHref(tab, work) + (flow ? '&flow=add' : '')} onClick={visit(tab, work, flow)}
                data-step={tag ? state : undefined}>
                {lead}
                {tag && <span className="merchant-tag">{state === 'done' && <Check aria-hidden="true" size={16} />}{tag}</span>}
                <ChevronLeft aria-hidden="true" size={16} />
              </a>
            </li>;
          })}
        </ul>}
      {availableBalance === null && <PanelIssue retry={goal.retry}>مبلغ قابل برداشت دریافت نشد.</PanelIssue>}
    </section>
    {setup && <section aria-label="از معرفی تا فروش" className="merchant-sheet merchant-stack">
      <PanelTitle title="از معرفی تا فروش" />
      <dl className="merchant-strip">
        {([['نشانی آماده', !!currentStore.slug], ['ارسال ثبت‌شده', setup.linkShared], ['اولین بازدید', setup.visited], ['خرید پرداخت‌شده', setup.paid]] as const).map(([label, done]) =>
          <div key={label}><dt>{label}</dt><dd>{done === undefined ? 'نامشخص' : done ? 'انجام شد' : 'هنوز ثبت نشده'}</dd></div>)}
      </dl>
    </section>}
  </div>;
}
