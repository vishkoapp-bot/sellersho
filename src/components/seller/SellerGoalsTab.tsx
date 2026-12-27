import { useState } from 'react';
import { BadgePercent, Check, ChevronDown, ChevronLeft, Gift, Link2, Megaphone, Package, Percent, Share2, ShoppingBag, Store, TicketPercent, TrendingUp, Wallet, type LucideIcon } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import type { SellerDashboardTab } from '../../utils/routing';
import { HelpExplainer } from '../common/HelpExplainer';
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
  growth: { title: 'بیشتر فروختن', icon: TrendingUp, tab: 'discount-campaigns' },
};

const stateTag: Record<GoalState, { label: string; className: string } | undefined> = {
  done: { label: 'تمام شده', className: 'bg-emerald-50 text-emerald-700' },
  next: { label: 'قدم بعدی', className: 'bg-brand-soft text-brand-deep' },
  ready: { label: 'آمادهٔ انجام', className: 'bg-brand-soft text-brand-deep' },
  open: undefined,
};

export function SellerGoalsTab({ onWork, onNavigateTab, sectionHref }: Props) {
  const { currentStore, formatPrice, toPersianDigits } = useStore();
  const goal = useSellerGoalSignals(onWork);
  const { signals } = goal;
  const [growthOpen, setGrowthOpen] = useState(false);

  const detail: Record<GoalId, string> = {
    store: currentStore?.name ? `نام، آدرس و ظاهر «${currentStore.name}»` : 'نام، آدرس و ظاهر فروشگاه',
    products: signals.selectedCount > 0
      ? `${toPersianDigits(signals.selectedCount)} کالا داری؛ کالای بیشتر یعنی شانس فروش بیشتر`
      : 'از کالاهای آمادهٔ سلرشو انتخاب کن؛ خرید و انبار با ماست',
    margin: signals.selectedCount > 0 && signals.publishedCount === 0
      ? 'کالا داری، اما هنوز هیچ‌کدام منتشرشده و قابل خرید نیست؛ مشکل قیمت، موجودی یا نمایش را بررسی کن'
      : 'سود هر کالا را خودت تعیین می‌کنی؛ اگر درصدی وارد نکنی، سود خودکار اعمال می‌شود',
    share: signals.linkShared
      ? 'لینک فروشگاهت به اشتراک گذاشته شده است؛ هر وقت خواستی دوباره بفرستش'
      : signals.hasOrders ? 'اولین سفارش ثبت شده است. لینک را برای مشتری‌های بعدی بفرست.'
      : (signals.publishedCount ?? 0) > 0
        ? 'کالای قابل خرید داری؛ لینک را بفرست تا مشتری بیاید'
        : signals.selectedCount > 0
          ? 'اول دست‌کم یک کالا را منتشرشده و قابل خرید کن، بعد لینک را بفرست'
          : 'بعد از افزودن اولین کالا، لینک فروشگاهت را برای مشتری می‌فرستی',
    orders: goal.work?.failed
      ? 'شمارندهٔ سفارش‌ها دریافت نشد؛ داخل سفارش‌ها وضعیت واقعی را ببین'
      : (signals.orderFollowUp ?? 0) > 0
        ? `${toPersianDigits(signals.orderFollowUp ?? 0)} سفارش نیاز به پیگیری دارد؛ اختلاف تحویل / منتظر تأیید مشتری`
        : 'سفارش‌ها، ارسال و مرجوعی',
    income: goal.availableBalance === null
      ? 'موجودی قابل برداشت دریافت نشد؛ داخل کیف پول دوباره تلاش کن'
      : goal.availableBalance !== undefined
        ? `موجودی قابل برداشت: \u200e${formatPrice(goal.availableBalance)} تومان${goal.availableBalance < 0 ? ' (منفی یعنی بدهی مرجوعی/کارمزد؛ تا مثبت نشود برداشت ممکن نیست)' : ''}`
        : 'موجودی قابل برداشت و سود در راه',
    growth: 'تخفیف، تبلیغ و دعوت همکار؛ تخفیف از سود خودت کم می‌شود',
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-3">
      <section aria-labelledby="seller-goals-title">
        <h2 id="seller-goals-title" className="flex items-center gap-1 text-xl font-black leading-9 text-slate-900">
          هدف‌های تو
          <HelpExplainer title="هدف‌های تو" text="این فهرست بر اساس کاری است که می‌خواهی انجام دهی، نه اسم بخش‌ها. هر هدفی را بزنی، مستقیم می‌روی سر همان کار. بقیهٔ بخش‌ها در منوی کناری یا دکمهٔ «بیشتر» موبایل هستند." />
        </h2>
        <p className="mt-1 text-sm leading-7 text-slate-600">بر اساس کاری که می‌خواهی انجام دهی، نه اسم بخش‌ها.</p>
      </section>

      {goal.setup && <section aria-label="از معرفی تا فروش" className="panel-surface p-4">
        <h3 className="text-sm font-bold">از معرفی تا فروش</h3>
        <ul className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {([["نشانی آماده", !!currentStore.slug], ["ارسال ثبت‌شده", goal.setup.linkShared], ["اولین بازدید", goal.setup.visited], ["خرید پرداخت‌شده", goal.setup.paid]] as const).map(([label, done]) =>
            <li key={label} className={done ? "rounded-xl bg-brand-soft p-3 text-brand-deep" : "rounded-xl bg-slate-50 p-3 text-slate-600"}>{label}<strong className="mt-1 block">{done === undefined ? "نامشخص" : done ? "انجام شد" : "هنوز ثبت نشده"}</strong></li>)}
        </ul>
      </section>}
      {goal.signalsFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="min-w-0 flex-1 font-bold leading-7">
            دریافت وضعیت راه‌اندازی فروشگاه انجام نشد؛ قدم بعدی ممکن است دقیق نباشد.
          </p>
          <button type="button" onClick={goal.retry}
            className="min-h-11 rounded-xl border border-rose-200 bg-white px-3 font-bold focus-visible:outline-2 focus-visible:outline-brand">
            تلاش دوباره
          </button>
        </div>
      )}

      {signals.contractPending && (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold leading-7 text-amber-800">
          قدم صفر: قرارداد همکاری هنوز تأیید نشده است؛ از هدف «ساخت فروشگاه» آن را ببین و تأیید کن.
        </p>
      )}

      <ul className="space-y-3">
        {sellerGoals(signals).map(({ id, state }) => {
          const copy = goalCopy[id];
          const work = id === 'orders' && (signals.orderFollowUp ?? 0) > 0 ? 'follow-up' : undefined;
          const Icon = copy.icon;
          const tag = stateTag[state];
          if (id === 'growth') {
            const destinations: { tab: SellerDashboardTab; label: string; detail: string; icon: LucideIcon }[] = [
              { tab: 'discount-campaigns', label: 'کمپین تخفیف', detail: 'تخفیف زمان‌دار روی کالاها؛ از سود خودت کم می‌شود', icon: BadgePercent },
              { tab: 'discount-codes', label: 'کد تخفیف', detail: 'کدی که مشتری هنگام پرداخت وارد می‌کند', icon: TicketPercent },
              { tab: 'ads', label: 'تبلیغات فروشگاه', detail: 'پیشنهاد ویژه داخل فروشگاه خودت', icon: Megaphone },
              { tab: 'referral', label: 'دعوت از همکاران', detail: 'همکار بیاور و پاداش معرفی بگیر', icon: Gift },
              { tab: 'links', label: 'لینک و کد QR', detail: 'لینک فروشگاهت را برای مشتری بفرست', icon: Link2 },
            ];
            return (
              <li key={id} className="rounded-2xl border border-slate-200 bg-white">
                <button type="button" aria-expanded={growthOpen} onClick={() => setGrowthOpen(value => !value)}
                  className="flex min-h-11 w-full items-center gap-3 rounded-2xl p-4 text-start hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep">
                    <Icon aria-hidden="true" className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-extrabold text-slate-900">{copy.title}</span>
                    <span className="block text-sm leading-6 text-slate-600">{detail[id]}</span>
                  </span>
                  <ChevronDown aria-hidden="true" className={`size-5 shrink-0 text-slate-500 motion-safe:transition-transform ${growthOpen ? 'rotate-180' : ''}`} />
                </button>
                {growthOpen && (
                  <ul className="space-y-1 border-t border-slate-100 p-2">
                    {destinations.map(destination => {
                      const DestinationIcon = destination.icon;
                      return (
                        <li key={destination.tab}>
                          <a href={sectionHref(destination.tab)}
                            onClick={event => {
                              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                              event.preventDefault();
                              onNavigateTab(destination.tab);
                            }}
                            className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand">
                            <DestinationIcon aria-hidden="true" className="size-5 shrink-0 text-brand-deep" />
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-extrabold text-slate-900">{destination.label}</span>
                              <span className="block text-xs leading-5 text-slate-600">{destination.detail}</span>
                            </span>
                            <ChevronLeft aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          }
          return (
            <li key={id}>
              <a href={copy.flow ? `${sectionHref(copy.tab, work)}&flow=${copy.flow}` : sectionHref(copy.tab, work)}
                onClick={event => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  onNavigateTab(copy.tab, work, copy.flow ? { flow: copy.flow } : undefined);
                }}
                className={`flex min-h-11 items-center gap-3 rounded-2xl border bg-white p-4 hover:bg-brand-bg focus-visible:outline-2 focus-visible:outline-brand ${
                  state === 'next' ? 'border-2 border-brand' : 'border-slate-200'}`}>
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-extrabold text-slate-900">{copy.title}</span>
                  <span className="block text-sm leading-6 text-slate-600">{detail[id]}</span>
                </span>
                <span className="flex shrink-0 flex-col items-center gap-1">
                  {tag && (
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-extrabold ${tag.className}`}>
                      {state === 'done' && <Check aria-hidden="true" className="size-3.5" />}
                      {tag.label}
                    </span>
                  )}
                  <ChevronLeft aria-hidden="true" className="size-5 text-slate-500" />
                </span>
              </a>
            </li>
          );
        })}
      </ul>

      <p className="pt-1 text-center text-sm leading-7 text-slate-600">
        هر هدفی را بزنی، مستقیم می‌روی سر همان کار؛ بدون گشتن در منوها.
      </p>
    </div>
  );
}
