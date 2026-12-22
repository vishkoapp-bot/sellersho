import React, { useId, useLayoutEffect, useRef } from 'react';
import { CartItem, Order } from '../../types';
import type { BackendOrderItemDto } from '../../services/orderApi';
import { computeOrderBreakdown } from '../../utils/cartPricing';
import { sellerOrderEarnings, sellerOrderPaymentLabel } from '../../utils/orderPresentation';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { maskName, maskPhone, maskAddress } from '../../utils/privacyMasker';
import { X, Package, Truck, Copy, Printer, User, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';

interface Props {
  order: Order | null;
  isOpen: boolean;
  onClose: () => void;
  hideSensitiveCustomerInfo?: boolean;
  statusLabel?: string;
  trackingNumber?: string;
}

export const OrderDetailModal: React.FC<Props> = ({ order, isOpen, onClose, hideSensitiveCustomerInfo = false, statusLabel, trackingNumber }) => {
  const { formatPrice, toPersianDigits, setTrackingOrder, setIsTrackingModalOpen } = useStore();
  const { info, success } = useToast();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const visible = Boolean(isOpen && order);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!visible || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [visible]);

  if (!isOpen || !order) return null;

  // CHECKOUT-03: the same five-row breakdown as cart / checkout / success,
  // derived from the server snapshot only (never from catalog prices).
  // An incoherent snapshot falls back to the single مبلغ فاکتور row.
  const breakdown = computeOrderBreakdown(order);
  const earnings = hideSensitiveCustomerInfo ? sellerOrderEarnings(order) : undefined;
  const paymentLabel = sellerOrderPaymentLabel(order);

  return (
    <dialog ref={dialogRef} dir="rtl" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}
      className="m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%_-_1.5rem)] max-w-[420px] overflow-y-auto overscroll-contain rounded-2xl bg-white shadow-2xl backdrop:bg-slate-900/60"
    >
      <style>{`@media print {
        body:has([data-order-invoice]) *:not(:has([data-order-invoice])):not([data-order-invoice], [data-order-invoice] *) { display: none !important; }
        body:has([data-order-invoice]), body *:has([data-order-invoice]), [data-order-invoice] {
          display: block !important; position: static !important; transform: none !important;
          width: 100% !important; max-width: none !important; min-height: 0 !important;
          margin: 0 !important; max-height: none !important; overflow: visible !important;
          box-shadow: none !important; background: white !important;
        }
        dialog:has([data-order-invoice])::backdrop { display: none !important; }
      }`}</style>
      <motion.div
        data-order-invoice
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="w-full space-y-3 rounded-2xl border border-slate-100 bg-white p-4"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-brand-soft text-brand-deep flex items-center justify-center">
              <Package className="w-4 h-4"  strokeWidth={1.5}/>
            </div>
            <div>
              <h3 id={titleId} className="text-xs font-bold text-slate-900">جزئیات کامل سفارش</h3>
              <span className="font-mono text-[10px] text-slate-400 block">{order.orderNumber}</span>
            </div>
          </div>
          <button type="button" aria-label="بستن جزئیات سفارش" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand">
            <X aria-hidden="true" className="size-4" strokeWidth={1.5}/>
          </button>
        </div>

        <div className="overflow-y-auto no-scrollbar space-y-2.5 text-xs flex-1">
          <div className="p-2 bg-slate-50 rounded-xl flex items-center justify-between text-[11px]">
            <div>
              <span className="text-slate-400 text-[10px] block">ویترین:</span>
              <strong className="text-slate-800">{order.storeName}</strong>
            </div>
            <div className="min-w-0 text-left">
              <time dateTime={order.createdAt || undefined} className="block text-[10px] text-slate-600">{order.createdAt && !Number.isNaN(Date.parse(order.createdAt)) ? new Date(order.createdAt).toLocaleDateString('fa-IR') : '—'}</time>
              {statusLabel && <span className="text-brand-deep font-bold">{statusLabel}</span>}
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl p-2.5 space-y-1 text-[11px]">
            <h4 className="font-bold text-slate-800 flex items-center gap-1">
              <User className="w-3.5 h-3.5 text-brand-deep"  strokeWidth={1.5}/>
              <span>مشخصات تحویل گیرنده:</span>
            </h4>
            <div className="flex justify-between">
              <span>مقصد:</span>
              <strong className="text-slate-800">{order.customerInfo.province}، {order.customerInfo.city}</strong>
            </div>
            {!hideSensitiveCustomerInfo ? (
              <>
                <div className="flex justify-between">
                  <span>نام خریدار:</span>
                  <strong className="text-slate-800">{order.customerInfo.fullName}</strong>
                </div>
                <div className="flex justify-between">
                  <span>شماره تماس:</span>
                  <span className="font-mono" dir="ltr">{toPersianDigits(order.customerInfo.phone)}</span>
                </div>
                <p className="text-slate-700 pt-1 border-t border-slate-100 leading-relaxed">{order.customerInfo.address}</p>
              </>
            ) : (
              <>
                <div className="flex justify-between items-center">
                  <span>نام خریدار:</span>
                  <div className="flex items-center gap-1.5">
                    <strong className="text-slate-800">{maskName(order.customerInfo.fullName)}</strong>
                    <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-brand-soft text-brand-deep border border-brand-border">
                      حفظ حریم خصوصی
                    </span>
                  </div>
                </div>
                <div className="flex justify-between">
                  <span>شماره تماس:</span>
                  <span className="font-mono text-slate-500" dir="ltr">{maskPhone(order.customerInfo.phone)}</span>
                </div>
                <p className="text-slate-500 text-[10px] pt-1 border-t border-slate-100 leading-relaxed">
                  {maskAddress(order.customerInfo.address, order.customerInfo.city, order.customerInfo.province)}
                </p>
              </>
            )}
          </div>

          <div className="border border-slate-200 rounded-xl p-2.5 space-y-1">
            <h4 className="font-bold text-slate-800 text-[11px]">اقلام سفارش:</h4>
            <div className="divide-y divide-slate-100">
              {order.items.map((item: CartItem & Pick<BackendOrderItemDto, 'productTitle'>, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 py-1 text-[11px]">
                  <span className="truncate">{item.product?.title || item.productTitle || 'کالای سفارشی'}</span>
                  <span className="text-brand-deep font-bold shrink-0">{toPersianDigits(item.quantity)} عدد</span>
                </div>
              ))}
            </div>
          </div>

          <div className="p-2.5 bg-brand-soft/50 border border-brand-border rounded-xl space-y-1 text-[11px]">
            {breakdown && (
              <>
                <div className="flex justify-between"><span>قیمت کالاها:</span><strong>{formatPrice(breakdown.merchandiseOriginal)} تومان</strong></div>
                {breakdown.merchandiseDiscount > 0 && (
                  <div className="flex justify-between text-rose-600 font-bold"><span>تخفیف ویژه:</span><span>−{formatPrice(breakdown.merchandiseDiscount)} تومان</span></div>
                )}
                {breakdown.addonsTotal > 0 && (
                  <div className="flex justify-between"><span>محصولات مکمل:</span><strong>{formatPrice(breakdown.addonsTotal)} تومان</strong></div>
                )}
                <div className="flex justify-between"><span>هزینه ارسال:</span><strong>{`${formatPrice(order.shippingCost || 0)} تومان`}</strong></div>
              </>
            )}
            <div className="flex justify-between"><span>مبلغ فاکتور:</span><strong>{formatPrice(order.payableAmount)} تومان</strong></div>
            {paymentLabel && <div className="flex justify-between gap-2"><span>وضعیت پرداخت</span><strong>{paymentLabel}</strong></div>}
            {earnings && <div className={'flex justify-between gap-2 font-bold ' + (earnings.released ? 'text-emerald-800' : 'text-slate-800')}>
              <span>{earnings.label}</span>
              <span>{earnings.amount == null ? '—' : formatPrice(earnings.amount) + ' تومان'}</span>
            </div>}
            {(trackingNumber || order.trackingCode) && <div className="flex flex-wrap items-center justify-between gap-x-3 text-brand-deep pt-1">
              <span>{trackingNumber ? 'شماره مرسوله' : 'کد پیگیری سفارش'}</span>
              <div className="flex min-w-0 items-center gap-1 font-bold">
                <bdi dir="ltr" className="break-all font-mono">{trackingNumber || order.trackingCode}</bdi>
                <button type="button" aria-label="کپی کد پیگیری" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(trackingNumber || order.trackingCode);
                    success('کد کپی شد');
                  } catch {
                    info('کپی انجام نشد. کد را از روی سفارش انتخاب و کپی کنید.');
                  }
                }} className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-white focus-visible:ring-2 focus-visible:ring-brand">
                  <Copy aria-hidden="true" className="size-4" strokeWidth={1.5}/>
                </button>
              </div>
            </div>}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 print:hidden">
          <button type="button"
            onClick={() => { setTrackingOrder(order); onClose(); setIsTrackingModalOpen(true); }}
            className="flex min-h-11 items-center justify-center gap-1 rounded-xl bg-brand py-2 text-sm font-bold text-white hover:bg-brand-deep focus-visible:ring-2 focus-visible:ring-brand"
          >
            <Truck className="w-3.5 h-3.5"  strokeWidth={1.5}/><span>رهگیری</span>
          </button>
          <button type="button"
            onClick={() => window.print()}
            className="flex min-h-11 items-center justify-center gap-1 rounded-xl bg-slate-100 py-2 text-sm font-bold text-slate-700 hover:bg-slate-200 focus-visible:ring-2 focus-visible:ring-brand"
          >
            <Printer className="w-3.5 h-3.5"  strokeWidth={1.5}/><span>چاپ فاکتور</span>
          </button>
        </div>
      </motion.div>
    </dialog>
  );
};
