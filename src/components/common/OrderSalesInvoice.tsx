import { FileText, Printer } from 'lucide-react';
import { formatPrice, toPersianDigits } from '../../utils/formatters';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { useWarehousePrint } from '../warehouse/WarehousePrintDocument';
import { useState } from 'react';

export interface SalesInvoiceLine {
  orderItemId?: string;
  productTitle?: string;
  variantName?: string;
  variantSpnc?: string;
  quantity?: number;
  unitPrice?: number;
}

export interface SalesInvoiceOrder {
  orderNumber: string;
  storeName?: string;
  customerName?: string;
  createdAt?: string;
  totalAmount?: number;
  discountAmount?: number;
  shippingCost?: number;
  payableAmount?: number;
}

interface InvoiceProps {
  order: SalesInvoiceOrder;
  items: SalesInvoiceLine[];
  logo?: string;
}

export function OrderSalesInvoiceButton({ order, items, logo, label = 'پیش‌نمایش فاکتور' }: InvoiceProps & { label?: string }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return <>
    <button type="button" onClick={() => setOpen(true)} aria-label={`مشاهدهٔ فاکتور سفارش ${order.orderNumber}`}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-brand-border bg-white px-3 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">
      <FileText aria-hidden="true" className="size-4 shrink-0" />
      {label}
    </button>
    {open && <OrderSalesInvoicePreview order={order} items={items} logo={logo} onClose={() => setOpen(false)} />}
  </>;
}

function OrderSalesInvoicePreview({ onClose, ...invoice }: InvoiceProps & { onClose: () => void }) {
  const { print, printable } = useWarehousePrint();
  return <>
    <SupplierDialog wide titleId="sales-invoice-title" onDismiss={onClose}>
      <SupplierDialogHeading id="sales-invoice-title" title="فاکتور فروش" onClose={onClose} />
      <OrderSalesInvoiceDocument {...invoice} preview />
      <button type="button" onClick={() => print(<OrderSalesInvoiceDocument {...invoice} />)}
        className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">
        <Printer aria-hidden="true" className="size-4" />
        چاپ فاکتور
      </button>
    </SupplierDialog>
    {printable}
  </>;
}

export function OrderSalesInvoiceDocument({ order, items, logo, preview }: InvoiceProps & { preview?: boolean }) {
  const complete = items.every(item => item.unitPrice != null && item.quantity != null);
  const lineTotal = items.reduce((total, item) => total + (item.unitPrice ?? 0) * (item.quantity ?? 0), 0);
  const amounts = order.payableAmount == null
    ? [['جمع اقلام این مرسوله', complete ? lineTotal : undefined]] as const
    : [
        ['مبلغ کالاها', order.totalAmount],
        ['تخفیف سفارش', order.discountAmount && order.discountAmount > 0 ? order.discountAmount : undefined],
        ['هزینه ارسال', order.shippingCost],
        ['مبلغ قابل پرداخت', order.payableAmount],
      ] as const;
  return <>
    <header className="space-y-1 break-words text-sm text-slate-700">
      {!preview && <h1>فاکتور فروش</h1>}
      {logo && <img src={logo} alt="" className="mb-1 size-10 object-contain" />}
      {order.storeName && <p className="font-bold">{order.storeName}</p>}
      <p>سفارش <bdi dir="ltr" className="font-bold">{order.orderNumber}</bdi></p>
      {order.customerName && <p>خریدار {order.customerName}</p>}
      {order.createdAt && <p>تاریخ <bdi dir="ltr">{toPersianDigits(order.createdAt)}</bdi></p>}
    </header>
    <table className="mt-3 w-full table-fixed border-collapse text-start text-xs leading-6">
      <caption className="text-start text-slate-600">مبالغ به تومان</caption>
      <thead><tr className="border-b border-brand-border">
        <th scope="col" className="w-1/2 px-1 py-2 text-start">کالا</th>
        <th scope="col" className="w-[16%] px-1 py-2 text-start">تعداد</th>
        <th scope="col" className="px-1 py-2 text-start">مبلغ</th>
      </tr></thead>
      <tbody>{items.map((item, index) => <tr key={item.orderItemId ?? index} className="border-b border-brand-border align-top">
        <td className="break-words px-1 py-2">
          <strong className="block">{item.productTitle || 'کالا'}</strong>
          {item.variantName && <span className="block">{item.variantName}</span>}
          {item.variantSpnc && <bdi dir="ltr" className="block break-all">{item.variantSpnc}</bdi>}
          <span className="block text-slate-600">قیمت واحد {item.unitPrice == null ? '—' : formatPrice(item.unitPrice)}</span>
        </td>
        <td className="px-1 py-2">{item.quantity == null ? '—' : toPersianDigits(item.quantity)}</td>
        <td className="break-words px-1 py-2 font-bold">{item.unitPrice == null || item.quantity == null ? '—' : formatPrice(item.unitPrice * item.quantity)}</td>
      </tr>)}</tbody>
    </table>
    <dl className="mt-3 space-y-1 text-sm text-brand-deep">
      {amounts.map(([label, amount]) => amount != null && <div key={label} className="flex flex-wrap justify-between gap-x-3">
        <dt>{label}</dt><dd className="font-bold">{formatPrice(amount)} تومان</dd>
      </div>)}
    </dl>
    {!complete && <p className="mt-2 text-xs text-slate-600">مبلغ بعضی اقلام این سفارش ثبت نشده است.</p>}
  </>;
}
