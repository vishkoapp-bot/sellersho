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
function UnitQrCode({ value }: { value: string }) {
  const matrix = encodeQrMatrix(value);
  const size = matrix.length;
  const path = matrix.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x},${y}h1v1h-1z` : ''))).join('');
  return (
    <svg
      className="spncx-label__qr shrink-0 bg-white p-px"
      data-unit-qr={value}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={`کد QR واحد ${value}`}
    >
      <title>{`کد QR واحد ${value}`}</title>
      <path d={path} fill="black" />
    </svg>
  );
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
              <>
                <div className="spncx-label__header flex items-start gap-1.5 text-right">
                  <UnitQrCode value={unit.code} />
                  <div className="min-w-0 flex-1">
                    {(brand.logoUrl || brand.name) && <div className="flex items-center gap-0.5 text-[7px] leading-3 text-slate-500">
                      {brand.logoUrl && <img src={brand.logoUrl} alt="" className="size-2.5 object-contain" />}
                      {brand.name && <span className="truncate">{brand.name}</span>}
                    </div>}
                    <p className="line-clamp-2 break-words text-[8px] font-bold leading-[10px]">{unit.title}</p>
                    {variantName && variantName !== 'پیش‌فرض' && (
                      <p className="truncate text-[7px] leading-3 text-slate-600">{variantName}</p>
                    )}
                  </div>
                </div>
                <Code128Barcode value={unit.barcode_value} height={24} />
                <code className="spncx-label__code block font-mono text-[9px] font-bold" dir="ltr">{unit.code}</code>
                <p className="spncx-label__references flex justify-center gap-2 font-mono text-[7px]" dir="ltr">
                  <span>SPN {unit.spn}</span>
                  <span>SPNC {unit.spnc}</span>
                </p>
                {printCount > 0 && <p className="text-[7px] leading-3 text-slate-500">چاپ مجدد — {printCount} بار</p>}
              </>
            ) : (
              <p role="alert" className="text-sm font-bold text-red-700">قالب کد واحد درست نیست</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
