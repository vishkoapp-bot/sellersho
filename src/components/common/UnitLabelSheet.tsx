import type { PrintLabelPayload } from '../../services/unitsApi';
import { renderCode128Svg, UNIT_CODE_PATTERN } from '../../vendor/code128';
import { LABEL_SPECS, normalizeLabelBrand } from '../../utils/labelSpecs';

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
            className="spncx-label box-border border border-slate-200 bg-white p-[4mm] text-center"
            data-label-kind="unit"
            key={unit.code}
            style={{ width: `${LABEL_SIZE_MM.widthMm}mm`, height: `${LABEL_SIZE_MM.heightMm}mm` }}
          >
            {valid ? (
              <>
                {(brand.logoUrl || brand.name) && <div className="mb-1 flex items-center justify-center gap-1.5 text-xs text-slate-500">
                  {brand.logoUrl && <img src={brand.logoUrl} alt="" className="size-5 object-contain" />}
                  {brand.name && <span className="truncate">{brand.name}</span>}
                </div>}
                <p className="line-clamp-2 break-words text-base font-bold">{unit.title}</p>
                {variantName && variantName !== 'پیش‌فرض' && (
                  <p className="truncate text-sm text-slate-600">{variantName}</p>
                )}
                <Code128Barcode value={unit.barcode_value} />
                <code className="block font-mono text-base font-bold" dir="ltr">{unit.code}</code>
                <p className="flex justify-center gap-4 font-mono text-xs" dir="ltr">
                  <span>SPN {unit.spn}</span>
                  <span>SPNC {unit.spnc}</span>
                </p>
                {printCount > 0 && <p className="text-xs text-slate-500">چاپ مجدد — {printCount} بار چاپ شده</p>}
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
