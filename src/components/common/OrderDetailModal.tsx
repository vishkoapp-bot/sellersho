import React, { useId, useLayoutEffect, useRef } from 'react';
import { CartItem, Order } from '../../types';
import type { BackendOrderItemDto } from '../../services/orderApi';
import { computeOrderBreakdown } from '../../utils/cartPricing';
import { sellerOrderEarnings, sellerOrderPaymentLabel } from '../../utils/orderPresentation';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { maskName, maskPhone, maskAddress } from '../../utils/privacyMasker';
import { X, Package, Truck, Copy, Printer, User, ShieldCheck } from 'lucide-react';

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
      data-merchant-order={hideSensitiveCustomerInfo || undefined}
      className="merchant-invoice m-auto overflow-y-auto overscroll-contain"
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
      <div data-order-invoice className="space-y-3 p-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-brand-soft text-brand-deep flex items-center justify-center">
              <Package className="w-4 h-4" strokeWidth={1.5}/>
            </div>
            <div>
              <h3 id={titleId} className="text-xs font-bold text-slate-900">جزئیات کامل سفارش</h3>
              <bdi dir="ltr" className="merchant-meta">{order.orderNumber}</bdi>
            </div>
          </div>
          <button type="button" aria-label="بستن جزئیات سفارش" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand">
            <X aria-hidden="true" className="size-4" strokeWidth={1.5}/>
          </button>
        </div>

        <div className="merchant-order-rows">
          <div className="merchant-links">
            <div>
              <span className="text-slate-400 merchant-meta block">ویترین:</span>
              <strong className="text-slate-800">{order.storeName}</strong>
            </div>
            <div className="min-w-0 text-end">
              <time dateTime={order.createdAt || undefined} className="block merchant-meta text-slate-600">{order.createdAt && !Number.isNaN(Date.parse(order.createdAt)) ? new Date(order.createdAt).toLocaleDateString('fa-IR') : '—'}</time>
              {statusLabel && <span className="text-brand-deep font-bold">{statusLabel}</span>}
            </div>
          </div>

          <div className="space-y-1">
            <h4 className="font-bold text-slate-800 flex items-center gap-1">
              <User className="size-4 text-brand-deep" strokeWidth={1.5}/>
              <span>مشخصات تحویل‌گیرنده</span>
            </h4>
            <div className="flex flex-wrap justify-between">
              <span>مقصد:</span>
              <strong className="text-slate-800">{order.customerInfo.province}، {order.customerInfo.city}</strong>
            </div>
            {!hideSensitiveCustomerInfo ? (
              <>
                <div className="flex flex-wrap justify-between">
                  <span>نام خریدار:</span>
                  <strong className="text-slate-800">{order.customerInfo.fullName}</strong>
                </div>
                <div className="flex flex-wrap justify-between">
                  <span>شماره تماس:</span>
                  <span className="tabular-nums" dir="ltr">{toPersianDigits(order.customerInfo.phone)}</span>
                </div>
                <p className="text-slate-700 pt-1 border-t border-slate-100 leading-relaxed">{order.customerInfo.address}</p>
              </>
            ) : (
              <>
                <div className="flex justify-between items-center">
                  <span>نام خریدار:</span>
                  <div className="flex items-center gap-2">
                    <strong className="text-slate-800">{maskName(order.customerInfo.fullName)}</strong>
                    <span className="merchant-tag">
                      حفظ حریم خصوصی
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap justify-between">
                  <span>شماره تماس:</span>
                  <span className="tabular-nums text-slate-500" dir="ltr">{maskPhone(order.customerInfo.phone)}</span>
                </div>
                <p className="text-slate-500 merchant-meta pt-1 border-t border-slate-100 leading-relaxed">
                  {maskAddress(order.customerInfo.address, order.customerInfo.city, order.customerInfo.province)}
                </p>
              </>
            )}
          </div>

          <div className="space-y-1">
            <h4>اقلام سفارش</h4>
            {!order.items.length && <p role="status" className="merchant-meta">فهرست اقلام این سفارش در دسترس نیست. برای بررسی، کد سفارش را به پشتیبانی بده.</p>}
            <div className="divide-y divide-slate-100">
              {order.items.map((item: CartItem & Pick<BackendOrderItemDto, 'productTitle'>, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 py-1 merchant-meta">
                  <span className="min-w-0 truncate">{item.product?.title || item.productTitle || 'کالای سفارشی'}</span>
                  <span className="text-brand-deep font-bold shrink-0">{toPersianDigits(item.quantity)} عدد</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            {breakdown && (
              <>
                <div className="flex flex-wrap justify-between"><span>قیمت کالاها:</span><strong>{formatPrice(breakdown.merchandiseOriginal)} تومان</strong></div>
                {breakdown.merchandiseDiscount > 0 && (
                  <div className="flex justify-between text-slate-700 font-bold"><span>تخفیف ویژه:</span><span>−{formatPrice(breakdown.merchandiseDiscount)} تومان</span></div>
                )}
                {breakdown.addonsTotal > 0 && (
                  <div className="flex flex-wrap justify-between"><span>محصولات مکمل:</span><strong>{formatPrice(breakdown.addonsTotal)} تومان</strong></div>
                )}
                <div className="flex flex-wrap justify-between"><span>هزینه ارسال:</span><strong>{hideSensitiveCustomerInfo && order.shippingCost == null ? 'نامشخص' : `${formatPrice(order.shippingCost || 0)} تومان`}</strong></div>
              </>
            )}
            <div className="flex flex-wrap justify-between"><span>مبلغ فاکتور:</span><strong>{hideSensitiveCustomerInfo && order.payableAmount == null ? 'نامشخص' : formatPrice(order.payableAmount) + ' تومان'}</strong></div>
            {paymentLabel && <div className="flex justify-between gap-2"><span>وضعیت پرداخت</span><strong>{paymentLabel}</strong></div>}
            {earnings && <div className={'flex justify-between gap-2 font-bold ' + (earnings.released ? 'text-brand-deep' : 'text-slate-800')}>
              <span>{earnings.label}</span>
              <span>{earnings.amount == null ? '—' : formatPrice(earnings.amount) + ' تومان'}</span>
            </div>}
            {(trackingNumber || order.trackingCode) && <div className="flex flex-wrap items-center justify-between gap-x-3 text-brand-deep pt-1">
              <span>{trackingNumber ? 'شماره مرسوله' : 'کد پیگیری سفارش'}</span>
              <div className="flex min-w-0 items-center gap-1 font-bold">
                <bdi dir="ltr" className="break-all tabular-nums">{trackingNumber || order.trackingCode}</bdi>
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

        <div className="merchant-invoice-actions print:hidden">
          <button type="button"
            onClick={() => { setTrackingOrder(order); onClose(); setIsTrackingModalOpen(true); }}
            className="merchant-button merchant-primary">
            <span><Truck size={16} aria-hidden="true" />رهگیری</span>
          </button>
          <button type="button"
            onClick={() => window.print()}
            className="merchant-button merchant-secondary">
            <span><Printer size={16} aria-hidden="true" />چاپ فاکتور</span>
          </button>
        </div>
      </div>
    </dialog>
  );
};
