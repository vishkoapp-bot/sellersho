import { useEffect, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';

export function useWarehousePrint() {
  const [content, setContent] = useState<ReactNode>(null);
  useEffect(() => {
    const reset = () => setContent(null);
    window.addEventListener('afterprint', reset);
    return () => window.removeEventListener('afterprint', reset);
  }, []);

  function print(sheet: ReactNode) {
    flushSync(() => setContent(sheet));
    window.print();
  }

  const printable = content && createPortal(
    <article data-warehouse-print dir="rtl">
      <style>{`
        [data-warehouse-print] { display: none; }
        @media print {
          body:has(> [data-warehouse-print]) > :not([data-warehouse-print]) { display: none !important; }
          body:has(> [data-warehouse-print]) { margin: 0 !important; background: white !important; }
          body > [data-warehouse-print] {
            display: block !important; padding: 1em; color: #111; background: white;
            overflow-wrap: anywhere; line-height: 1.65;
          }
          [data-warehouse-print] h1 { font-size: 1.35em; font-weight: bold; }
          [data-warehouse-print] header { display: block !important; padding-bottom: .7em; border-bottom: 1px solid #555; }
          [data-warehouse-print] header img { width: 3em; height: 3em; object-fit: contain; }
          [data-warehouse-print] table { margin: .7em 0; width: 100%; border-collapse: collapse; }
          [data-warehouse-print] td, [data-warehouse-print] th { padding: .3em; border: 1px solid #888; text-align: start; }
          [data-warehouse-print] tr { break-inside: avoid; }
          [data-warehouse-print] dl { margin-top: .7em; }
          [data-warehouse-print] dl div { display: flex; gap: .5em; break-inside: avoid; }
          [data-warehouse-print] dt { font-weight: bold; }
        }
      `}</style>
      {content}
    </article>,
    window.document.body,
  );
  return { print, printable };
}

export interface WarehouseDeliveryAddress {
  orderNumber: string;
  storeName?: string;
  customerName?: string;
  customerPhone?: string;
  customerProvince?: string;
  customerCity?: string;
  customerAddress?: string;
  customerPostalCode?: string;
}

export function WarehousePackageLabel({ order, packageCode }: { order: WarehouseDeliveryAddress; packageCode?: string }) {
  const address = [order.customerProvince, order.customerCity, order.customerAddress].filter(Boolean).join('، ');
  return <>
    <header>
      <h1>برچسب بسته</h1>
      {order.storeName && <p>{order.storeName}</p>}
    </header>
    <dl>
      <div><dt>سفارش</dt><dd><bdi>{order.orderNumber}</bdi></dd></div>
      {packageCode && <div><dt>شناسه بسته در سامانه</dt><dd><bdi dir="ltr">{packageCode}</bdi></dd></div>}
      {order.customerName && <div><dt>گیرنده</dt><dd>{order.customerName}</dd></div>}
      {address && <div><dt>نشانی</dt><dd>{address}</dd></div>}
      {order.customerPostalCode && <div><dt>کد پستی</dt><dd><bdi dir="ltr">{order.customerPostalCode}</bdi></dd></div>}
      {order.customerPhone && <div><dt>تلفن</dt><dd><bdi dir="ltr">{order.customerPhone}</bdi></dd></div>}
    </dl>
  </>;
}
