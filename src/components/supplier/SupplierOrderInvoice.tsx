import { FileText, Printer } from 'lucide-react';
import type { SupplierOrderItemDto } from '../../services/supplierApi';
import { toPersianDigits } from '../../utils/formatters';
import { useWarehousePrint } from '../warehouse/WarehousePrintDocument';
import { SupplierDialog, SupplierDialogHeading } from './SupplierDialog';

export interface SupplierInvoiceOrder {
  orderNumber: string;
  createdAt: string;
  items?: SupplierOrderItemDto[];
}

const numberFormat = new Intl.NumberFormat('fa-IR');

export function SupplierOrderInvoiceButton({ order, onOpen }: {
  order: SupplierInvoiceOrder;
  onOpen: (order: SupplierInvoiceOrder) => void;
}) {
  if (!order.items?.length) return null;
  return <button type="button" onClick={() => onOpen(order)}
    aria-label={`مشاهدهٔ فاکتور سفارش ${order.orderNumber}`}
    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-brand-border bg-white px-3 text-xs font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand">
    <FileText aria-hidden="true" className="size-4 shrink-0" />
    فاکتور
  </button>;
}

export function SupplierOrderInvoice({ order, onClose }: { order: SupplierInvoiceOrder; onClose: () => void }) {
  const { print, printable } = useWarehousePrint();
  return <>
    <SupplierDialog wide titleId="supplier-invoice-title" descriptionId="supplier-invoice-caption" onDismiss={onClose}>
      <SupplierDialogHeading id="supplier-invoice-title" title="فاکتور تأمین سفارش" onClose={onClose} />
      <InvoiceDocument order={order} captionId="supplier-invoice-caption" />
      <button type="button" onClick={() => print(<>
        <header><h1>فاکتور تأمین سفارش</h1></header>
        <InvoiceDocument order={order} />
      </>)} className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">
        <Printer aria-hidden="true" className="size-4" />
        چاپ فاکتور
      </button>
    </SupplierDialog>
    {printable}
  </>;
}

function InvoiceDocument({ order, captionId }: { order: SupplierInvoiceOrder; captionId?: string }) {
  const lines = (order.items ?? []).map(item => ({
    ...item,
    total: item.lineTotal ?? (item.wholesaleCost == null ? null : item.wholesaleCost * item.quantity),
  }));
  const complete = lines.every(line => line.total != null);
  const amount = lines.reduce((total, line) => total + (line.total ?? 0), 0);

  return <>
    <p className="flex flex-wrap gap-x-3 gap-y-1 break-words text-sm text-slate-700">
      <span>سفارش <bdi dir="ltr" className="font-bold">{order.orderNumber}</bdi></span>
      {order.createdAt && <span>تاریخ <bdi dir="ltr">{toPersianDigits(order.createdAt)}</bdi></span>}
    </p>
    <p id={captionId} className="mt-1 text-xs leading-6 text-slate-600">مبالغ به تومان و بر اساس قیمت عمدهٔ اقلام همین تأمین‌کننده است.</p>
    <table className="mt-3 w-full table-fixed border-collapse text-start text-xs leading-6">
      <thead><tr className="border-b border-brand-border">
        <th scope="col" className="w-1/2 px-1 py-2 text-start">کالا</th>
        <th scope="col" className="w-[16%] px-1 py-2 text-start">تعداد</th>
        <th scope="col" className="px-1 py-2 text-start">مبلغ</th>
      </tr></thead>
      <tbody>{lines.map((line, index) => <tr key={line.orderItemId ?? index} className="border-b border-brand-border align-top">
        <td className="break-words px-1 py-2">
          <strong className="block">{line.productTitle}</strong>
          {line.variantName && <span className="block">{line.variantName}</span>}
          {line.variantSpnc && <bdi dir="ltr" className="block break-all">{line.variantSpnc}</bdi>}
          <span className="block text-slate-600">قیمت واحد {line.wholesaleCost == null ? '—' : numberFormat.format(line.wholesaleCost)}</span>
        </td>
        <td className="px-1 py-2">{numberFormat.format(line.quantity)}</td>
        <td className="break-words px-1 py-2 font-bold">{line.total == null ? '—' : numberFormat.format(line.total)}</td>
      </tr>)}</tbody>
      {complete && <tfoot><tr className="font-bold text-brand-deep">
        <th scope="row" colSpan={2} className="px-1 py-3 text-start">جمع قیمت عمده</th>
        <td className="break-words px-1 py-3">{numberFormat.format(amount)}</td>
      </tr></tfoot>}
    </table>
    {!complete && <p className="mt-2 text-xs text-slate-600">قیمت بعضی اقلام این سفارش ثبت نشده است.</p>}
  </>;
}
