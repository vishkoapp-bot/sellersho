import type { ReactNode } from 'react';
import { FallbackImage } from './FallbackImage';
import type { PrintLabelPayload } from '../../services/unitsApi';
import { renderCode128Svg, UNIT_CODE_PATTERN } from '../../vendor/code128';
import { LABEL_SPECS, normalizeLabelBrand } from '../../utils/labelSpecs';
import { encodeQrMatrix } from '../seller/SellerLinksTab';

export const LABEL_SIZE_MM = LABEL_SPECS.unit;

export function Code128Barcode({ value, height }: { value: string; height?: number }) {
  return (
    <div
      className="spncx-barcode"
      dir="ltr"
      role="img"
      aria-label={`بارکد ${value}`}
      dangerouslySetInnerHTML={{ __html: renderCode128Svg(value, { heightPx: height }) }}
    />
  );
}

/** The QR repeats the individual unit code, exactly like its Code 128 barcode. */
function LabelQrCode({ value, variant }: { value: string; variant: boolean }) {
  const matrix = encodeQrMatrix(value);
  const size = matrix.length;
  const path = matrix.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x},${y}h1v1h-1z` : ''))).join('');
  return (
    <svg
      className={variant ? "variant-print-label__qr" : "spncx-label__qr"}
      data-unit-qr={variant ? undefined : value} data-variant-qr={variant ? value : undefined}
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      role="img"
      aria-label={`کد QR ${variant ? 'تنوع' : 'واحد'} ${value}`}
    >
      <title>{`کد QR ${variant ? 'تنوع' : 'واحد'} ${value}`}</title>
      <path d={path} fill="black" />
    </svg>
  );
}

export function StockLabelContent({ title, name, brand, code, variant = false, barcode, children }: {
  title: string; name?: string; brand: ReturnType<typeof normalizeLabelBrand>;
  code: string; variant?: boolean; barcode: ReactNode; children: ReactNode;
}) {
  return <div dir="rtl" className="thermal-stock">
    <div className="thermal-heading">
      <div className="min-w-0">
        <strong className="line-clamp-2 break-words">{title}</strong>
        {name && name !== 'پیش‌فرض' && <p className="truncate">{name}</p>}
      </div>
      <LabelQrCode value={code} variant={variant} />
    </div>
    {barcode}
    <code className="thermal-code" dir="ltr">{code}</code>
    <div className="thermal-meta">
      {brand.logoUrl && <FallbackImage srcs={[brand.logoUrl]} fallback={null} alt="" />}
      {brand.name && <span className="truncate">{brand.name}</span>}
      {children}
    </div>
  </div>;
}

interface UnitLabelSheetProps {
  units: PrintLabelPayload[];
  preview?: boolean;
  printable?: boolean;
  printCountByCode?: Readonly<Record<string, number>>;
  /** Optional tenant/supplier branding. Never defaults to the platform brand. */
  brandName?: string;
  brandLogo?: string;
}

export function UnitLabelSheet({ units, printCountByCode, preview = false, printable = true, brandName, brandLogo }: UnitLabelSheetProps) {
  const sheetClass = printable ? 'spncx-print-sheet' : 'no-print';
  const brand = normalizeLabelBrand({ name: brandName, logoUrl: brandLogo });
  return (
    <div className={`${sheetClass}${preview ? ' spncx-print-sheet--preview' : ''}`} dir="rtl">
      {units.map(unit => {
        const printCount = printCountByCode?.[unit.code] ?? 0;
        const variantName = unit.variant_name.trim();
        const valid = UNIT_CODE_PATTERN.test(unit.code) && unit.barcode_value === unit.code;
        return (
          <div
            className="spncx-label box-border border border-slate-200 bg-white p-0 text-center"
            data-label-kind="unit"
            key={unit.code}
            style={{ width: `${LABEL_SIZE_MM.widthMm}mm`, height: `${LABEL_SIZE_MM.heightMm}mm` }}
          >
            {valid ? (
              <StockLabelContent brand={brand} name={variantName} title={unit.title} code={unit.code}
                barcode={<Code128Barcode value={unit.barcode_value} height={34} />}>
                <bdi dir="ltr">SPN {unit.spn}</bdi>
                <bdi dir="ltr">SPNC {unit.spnc}</bdi>
                {printCount > 0 && <span>چاپ مجدد · {printCount.toLocaleString('fa-IR')}</span>}
              </StockLabelContent>
            ) : (
              <p role="alert" className="text-sm font-bold text-red-700">قالب کد واحد درست نیست</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
