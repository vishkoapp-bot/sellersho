import { useEffect, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { renderGenericCode128Svg } from '../../vendor/code128';
import { LABEL_SPECS, normalizeLabelBrand } from '../../utils/labelSpecs';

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
            display: block !important; padding: 0; color: #111; background: white;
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
          @page warehouse-package-label { size: ${LABEL_SPECS.package.widthMm}mm ${LABEL_SPECS.package.heightMm}mm; margin: 0; }
          [data-warehouse-print] [data-label-kind="package"] {
            page: warehouse-package-label;
            box-sizing: border-box;
            width: ${LABEL_SPECS.package.widthMm}mm;
            min-height: ${LABEL_SPECS.package.heightMm}mm;
            padding: 6mm;
            border: 1px solid #111;
          }
          [data-warehouse-print] [data-label-kind="package"] .warehouse-label-barcode { margin: 5mm 0 3mm; }
          [data-warehouse-print] [data-label-kind="package"] .warehouse-label-barcode svg { display: block; width: 100%; height: auto; }
          [data-warehouse-print] [data-label-kind="package"] .warehouse-label-brand { display: flex; align-items: center; gap: 2mm; font-weight: bold; }
          [data-warehouse-print] [data-label-kind="package"] .warehouse-label-brand img { width: 10mm; height: 10mm; object-fit: contain; }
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
  /** Store/tenant branding for white-label package documents. */
  brandName?: string;
  brandLogo?: string;
}

export function WarehousePackageLabel({ order, packageCode, brandName, brandLogo }: { order: WarehouseDeliveryAddress; packageCode?: string; brandName?: string; brandLogo?: string }) {
  const address = [order.customerProvince, order.customerCity, order.customerAddress].filter(Boolean).join('، ');
  const brand = normalizeLabelBrand({ name: brandName ?? order.brandName ?? order.storeName, logoUrl: brandLogo ?? order.brandLogo });
  const code = packageCode?.trim() ?? '';
  let barcode = '';
  try { if (code) barcode = renderGenericCode128Svg(code, { heightPx: 42 }); } catch { /* show the human-readable code when a carrier uses a non-ASCII reference */ }
  return <>
    <section data-label-kind="package" className="warehouse-package-label" aria-label="برچسب بسته">
      <header>
        <h1>برچسب بسته</h1>
        {(brand.logoUrl || brand.name) && <div className="warehouse-label-brand">
          {brand.logoUrl && <img src={brand.logoUrl} alt="" />}
          {brand.name && <span>{brand.name}</span>}
        </div>}
      </header>
      {barcode && <div className="warehouse-label-barcode" aria-label={`بارکد ${code}`} dangerouslySetInnerHTML={{ __html: barcode }} />}
      {code && <p className="font-mono font-bold" dir="ltr"><bdi>{code}</bdi></p>}
    <dl>
      <div><dt>سفارش</dt><dd><bdi>{order.orderNumber}</bdi></dd></div>
      {code && <div><dt>شناسه بسته در سامانه</dt><dd><bdi dir="ltr">{code}</bdi></dd></div>}
      {order.customerName && <div><dt>گیرنده</dt><dd>{order.customerName}</dd></div>}
      {address && <div><dt>نشانی</dt><dd>{address}</dd></div>}
      {order.customerPostalCode && <div><dt>کد پستی</dt><dd><bdi dir="ltr">{order.customerPostalCode}</bdi></dd></div>}
      {order.customerPhone && <div><dt>تلفن</dt><dd><bdi dir="ltr">{order.customerPhone}</bdi></dd></div>}
    </dl>
    </section>
  </>;
}
