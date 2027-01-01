import { HelpExplainer } from './common/HelpExplainer';
import { checkoutPaymentNotice, checkoutPaymentTitle } from './common/helpTexts';
import React from 'react';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import { Order } from '../types';
import { computeOrderBreakdown } from '../utils/cartPricing';
import { customerOrderStage } from '../utils/orderPresentation';
import { CheckCircle2, Truck, Copy, Printer, ReceiptText } from 'lucide-react';
import { BalePayButton, useBaleAvailability } from './BalePayButton';

interface CartOrderSuccessProps {
  modern?: boolean;
  order: Order;
  recovered?: boolean;
  onClose: (afterClose?: () => void) => void;
}

export const CartOrderSuccess: React.FC<CartOrderSuccessProps> = ({ modern, order, onClose, recovered = false }) => {
  const { setIsTrackingModalOpen, setActiveView, formatPrice } = useStore();
  // CHECKOUT-03: the same five-row breakdown as cart / checkout, derived
  // from the server snapshot only (never from catalog prices). When the
  // snapshot is incoherent (legacy rows), breakdown is null and the
  // previous single-total display is kept instead of inventing numbers.
  const breakdown = computeOrderBreakdown(order);
  const stage = customerOrderStage(order);
  const progress = stage.startsWith('delivered') ? 3 : stage === 'shipped' ? 2
    : ['processing','picking','picked','packed'].includes(stage) ? 1 : stage === 'pending' ? 0 : -1;
  const awaitingPayment = stage === 'pending';
  const baleAvailable = useBaleAvailability(awaitingPayment);
  const paymentFailed = stage === 'payment_failed';
  const paymentConfirmed = order.paymentStatus === 'paid' && stage !== 'cancelled';
  const { success, error } = useToast();

  const copyTracking = () => {
    if (!order.trackingCode || !navigator.clipboard) {
      error('کپی خودکار در دسترس نیست. می‌توانید کد را دستی کپی کنید.');
      return;
    }
    navigator.clipboard.writeText(order.trackingCode)
      .then(() => success(`کد پیگیری ${order.trackingCode} در حافظه کپی شد.`))
      .catch(() => error('کپی کد پیگیری ممکن نشد؛ لطفاً کد را به‌صورت دستی یادداشت کنید.'));
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <section className="rounded-[var(--checkout-radius,1rem)] border border-[var(--checkout-line,#dde2d7)] bg-[var(--checkout-soft,#edf2e9)] p-4 sm:p-6">
        <div className="flex items-center gap-3">
          <div className="grid size-12 shrink-0 place-items-center rounded-xl bg-white text-[var(--checkout-accent,_#047857)]">
            <CheckCircle2 className="size-6" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-xl font-black text-[var(--checkout-ink,_#172d26)]">{recovered ? 'سفارش قبلی بازیابی شد' : 'سفارش شما ثبت شد'}</h3>
            {awaitingPayment && <div className="mt-1 flex items-center gap-1 text-sm font-semibold text-amber-900"><span>در انتظار پرداخت</span>
              <HelpExplainer text={`- برای پیگیری با پشتیبانی، شمارهٔ سفارش ${order.orderNumber} را اعلام کنید.\n- وضعیت یا امکان لغو سفارش پرداخت‌نشده را در «سفارش‌های من» ببینید.`} />
            </div>}
            {paymentFailed && <p className="mt-1 text-sm font-semibold text-rose-800">پرداخت ناموفق</p>}
            {paymentConfirmed && <p className="mt-1 text-sm font-semibold text-emerald-800">پرداخت تأیید شد</p>}
          </div>
        </div>
        <p className="mt-4 text-sm leading-7 text-[var(--checkout-muted,#4f6359)]">
          {recovered
            ? 'رسید زیر برای سفارش قبلی شماست. برای ثبت سفارش دیگری، بعد از بررسی این رسید خرید تازه‌ای شروع کنید.'
            : awaitingPayment
            ? checkoutPaymentNotice(baleAvailable)
            : paymentFailed || stage === 'cancelled'
            ? 'آخرین وضعیت سفارش را در «سفارش‌های من» دنبال کنید.'
            : 'جزئیات و آخرین وضعیت ارسال سفارش را در «سفارش‌های من» ببینید.'}
        </p>
        {awaitingPayment && baleAvailable && <BalePayButton orderId={order.id}
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-70 sm:w-auto" />}
        <button type="button" onClick={() => onClose(() => setActiveView('customer_orders'))}
          className="no-print mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--checkout-accent,_#4a33d8)] px-4 text-sm font-bold text-white hover:brightness-90 sm:w-auto">
          <ReceiptText className="size-4" aria-hidden="true" />
          مشاهدهٔ سفارش‌های من
        </button>
      </section>

      {modern && progress >= 0 && <ol className="nava-progress" aria-label="وضعیت سفارش">
        {['ثبت شد','آماده‌سازی','ارسال','تحویل'].map((label,i) =>
          <li key={label} aria-current={i === progress ? 'step' : undefined} data-done={i <= progress}>{label}</li>)}
      </ol>}
      <section aria-labelledby="checkout-receipt-details" className="space-y-3 rounded-[var(--checkout-radius,1rem)] border border-[var(--checkout-line,#dde2d7)] bg-white p-4 tabular-nums sm:p-6">
        <h4 id="checkout-receipt-details" className="text-base font-black">جزئیات رسید</h4>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-slate-600">شماره سفارش</span>
          <bdi className="select-text font-bold text-slate-800">{order.orderNumber}</bdi>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-slate-600">کد رهگیری پستی</span>
          {order.trackingCode ? (
            <div className="flex items-center gap-1 font-bold text-[var(--checkout-accent,_#4a33d8)]">
              <bdi className="select-text">{order.trackingCode}</bdi>
              <button type="button" onClick={copyTracking} aria-label="کپی کد رهگیری پستی" className="no-print grid size-11 place-items-center rounded-xl hover:bg-slate-100">
                <Copy className="size-4" aria-hidden="true" />
              </button>
            </div>
          ) : <span className="text-slate-600">هنوز صادر نشده</span>}
        </div>
        {breakdown ? (
          <>
            <div className="flex justify-between items-center text-sm">
              <span className="text-slate-600">قیمت کالاها:</span>
              <span className="font-bold text-slate-800">{formatPrice(breakdown.merchandiseOriginal)} تومان</span>
            </div>
            {breakdown.merchandiseDiscount > 0 && (
              <div className="flex justify-between items-center text-sm">
                <span className="text-rose-600 font-bold">تخفیف ویژه:</span>
                <span className="font-bold text-rose-600">−{formatPrice(breakdown.merchandiseDiscount)} تومان</span>
              </div>
            )}
            {breakdown.addonsTotal > 0 && (
              <div className="flex justify-between items-center text-sm">
                <span className="text-slate-600">محصولات مکمل:</span>
                <span className="font-bold text-slate-800">{formatPrice(breakdown.addonsTotal)} تومان</span>
              </div>
            )}
          </>
        ) : (
          <div className="flex justify-between items-center text-sm">
            <span className="text-slate-600">جمع اقلام:</span>
            <span className="font-bold text-slate-800">{formatPrice(Math.max(0, order.payableAmount - (order.shippingCost || 0)))} تومان</span>
          </div>
        )}
        <div className="flex justify-between items-center text-sm">
          <span className="text-slate-600">هزینه ارسال:</span>
          <span className="font-bold text-slate-800">{`${formatPrice(order.shippingCost || 0)} تومان`}</span>
        </div>
        {awaitingPayment && <div className="flex justify-between items-center text-sm">
          <span className="text-slate-600">روش پرداخت</span>
          <span className="font-bold text-slate-800">{checkoutPaymentTitle}</span>
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--checkout-soft,#edf2e9)] px-3 py-2.5 text-sm text-[var(--checkout-ink,#172d26)]">
          <span className="font-bold">{paymentConfirmed ? 'مبلغ پرداخت‌شده' : stage === 'cancelled' ? 'مبلغ سفارش' : 'مبلغ قابل پرداخت'}</span>
          <strong className="text-base font-extrabold">{formatPrice(order.payableAmount)} تومان</strong>
        </div>
        <div className="flex justify-between items-center text-xs border-t border-[var(--checkout-line,#dde2d7)] pt-2">
          <span className="text-slate-600">فروشگاه:</span>
          <span className="font-bold text-slate-700">{order.storeName || '—'}</span>
        </div>
      </section>

      <div className="no-print flex flex-wrap items-center gap-2">
        <button type="button" onClick={handlePrint} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold hover:bg-slate-100">
          <Printer className="size-4" aria-hidden="true" />
          چاپ رسید سفارش
        </button>
        {order.trackingCode && (
          <button type="button" onClick={() => onClose(() => setIsTrackingModalOpen(true))}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold hover:bg-slate-100">
            <Truck className="size-4" aria-hidden="true" />
            رهگیری مرسوله
          </button>
        )}
        <button type="button" onClick={() => onClose()} className="min-h-11 px-3 text-sm font-bold text-slate-700 hover:underline">
          بازگشت به فروشگاه
        </button>
      </div>
    </div>
  );
};
