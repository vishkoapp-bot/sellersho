import { useCallback, useId, useState } from 'react';
import { Printer } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { supplierCartonApi, type SupplierCartonLine } from '../../services/supplierCartonApi';
import { UnitLabelSheet } from '../common/UnitLabelSheet';
import { PRINT_MARK_WARNING, useUnitPrint } from '../common/useUnitPrint';
import { SupplierEmptyState, SupplierResourceState } from './SupplierPanel';
import { HelpExplainer } from '../common/HelpExplainer';
import { fa, PanelAction } from '../common/MerchantUI';
import { useSupplierResource } from './useSupplierResource';

const buttonClass = 'merchant-button merchant-secondary';
const unitPageSize = 50;
const maxPrint = 500;

function receiptNotes(line: SupplierCartonLine, status: string, quantity: (amount: number) => string) {
  if (status === 'cancelled' && !line.received_qty) return ['این ردیف برای دریافت باز نیست.'];
  const notes: string[] = [];
  const outstanding = line.expected_qty - line.received_qty - line.cancelled_qty;
  if (line.qc_shortage) notes.push(`کسری ثبت‌شده ${quantity(line.qc_shortage)} واحد`);
  if (line.qc_failed_qty) notes.push(`ردشده در کنترل کیفیت ${quantity(line.qc_failed_qty)} واحد`);
  if (line.qc_failed_qty === null && line.qc_status === 'failed') notes.push('رد در کنترل کیفیت ثبت شده است.');
  if (line.qc_reason && (line.qc_shortage || line.qc_failed_qty)) notes.push(line.qc_reason);
  if (line.cancelled_qty) notes.push(`لغوشده ${quantity(line.cancelled_qty)} واحد`);
  if (line.received_qty > line.expected_qty) notes.push(`مازاد دریافت ${quantity(line.received_qty - line.expected_qty)} واحد`);
  if (outstanding > 0 && status !== 'draft' && status !== 'cancelled' && !line.qc_shortage) {
    if (['sent', 'created', 'in_transit', 'partially_received'].includes(status)) {
      notes.push(`${quantity(outstanding)} واحد در انتظار ثبت دریافت`);
    } else {
      notes.push(`تعداد دریافت‌شده ${quantity(outstanding)} واحد کمتر از تعداد اعلام‌شده است.`);
    }
  }
  if (line.putaway_qty === null) notes.push('چیدمان این ردیف در سوابق قدیمی قابل تأیید نیست.');
  else if (line.received_qty > line.putaway_qty && status !== 'cancelled') {
    const pendingQC = line.received_qty - (line.qc_passed_qty ?? 0) - (line.qc_failed_qty ?? 0);
    const pendingPlacement = (line.qc_passed_qty ?? 0) - line.putaway_qty;
    if (pendingQC > 0 && (line.qc_failed_qty !== null || line.qc_status !== 'failed')) notes.push(`${quantity(pendingQC)} واحد در انتظار تکمیل کنترل کیفیت انبار`);
    if (pendingPlacement > 0) notes.push(`${quantity(pendingPlacement)} واحد تأییدشده در انتظار چیدمان در انبار`);
  }
  return notes;
}

export function SupplierCartonDetails({ shipmentId }: { shipmentId: string }) {
  const { supplierSession } = useStore();
  const unitListId = useId();
  const load = useCallback(() => supplierCartonApi.details(shipmentId), [shipmentId]);
  const detail = useSupplierResource(load);
  const [printLineId, setPrintLineId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [visibleUnits, setVisibleUnits] = useState(unitPageSize);
  const [printNote, setPrintNote] = useState('');
  const job = useUnitPrint();
  const carton = detail.data;
  const format = fa;

  function selectLine(line: SupplierCartonLine) {
    job.clear();
    setSelected([]);
    setVisibleUnits(unitPageSize);
    setPrintNote('');
    setPrintLineId(printLineId === line.id ? '' : line.id ?? '');
  }

  async function print(line: SupplierCartonLine) {
    if (!line.id || selected.length === 0 || job.busy) return;
    const codes = line.units.filter(unit => selected.includes(unit.code)).map(unit => unit.code);
    if (codes.length !== selected.length) return;
    const lineId = line.id;
    const reprint = job.failure?.conflict === true || line.units.some(unit => unit.print_count > 0 && codes.includes(unit.code));
    const intent = JSON.stringify([shipmentId, lineId, codes]);
    setPrintNote('');
    const result = await job.print(intent, key => supplierCartonApi.printUnits(shipmentId, {
      line_id: lineId, unit_codes: codes, idempotency_key: key, reprint,
    }));
    if (result?.length) {
      setPrintNote('درخواست چاپ ثبت شد. اگر چاپگر برچسب‌ها را تحویل نداد، همان کدها را دوباره چاپ کن.');
      void detail.reload();
    }
  }

  return (
    <section aria-label="جزئیات کارتن" className="supply-form supply-rule">
      <SupplierResourceState loading={detail.loading} error={detail.error} retry={detail.reload} />
      {carton && !detail.loading && !detail.error && <>
        <div className="supply-between">
          <div>
            <h4>محتویات کارتن و رسید انبار</h4>
            {(carton.warehouse_name || carton.received_at) && <p className="merchant-meta">
              {carton.warehouse_name && <span>مقصد {carton.warehouse_name}</span>}
              {carton.warehouse_name && carton.received_at && ' · '}
              {carton.received_at && <span>اولین ثبت دریافت {new Date(carton.received_at).toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })}</span>}
            </p>}
          </div>
          <button type="button" disabled={job.busy} title={job.busy ? 'در حال ثبت چاپ…' : undefined} onClick={() => { job.hideSheet(); setPrintNote(''); void detail.reload(); }} className={buttonClass}>به‌روزرسانی رسید</button>
        </div>
        {!carton.lines.length && <SupplierEmptyState title="اقلام این کارتن در سوابق ثبت نشده‌اند." description="رسید انبار را دوباره بررسی کنید."
          action={<PanelAction secondary onClick={detail.reload}>دریافت دوبارهٔ اقلام</PanelAction>} />}
        {carton.lines.map(line => {
          const status = carton.status;
          const notes = receiptNotes(line, status, format);
          const expanded = !!line.id && line.id === printLineId;
          const panelId = `${unitListId}-${line.variant_id}`;
          const variantTitle = line.variant_name || line.product_title;
          const reprint = expanded && (job.failure?.conflict || line.units.some(unit => unit.print_count > 0 && selected.includes(unit.code)));
          const availableCodes = expanded ? new Set(line.units.map(unit => unit.code)) : null;
          const staleSelection = !!availableCodes && selected.some(code => !availableCodes.has(code));
          const resetSelection = () => { job.clear(); setSelected([]); setPrintNote(''); };
          return (
            <div key={line.variant_id} className="supply-form supply-rule">
              <div className="supply-between">
                <div><strong>{line.product_title}</strong>{line.variant_name && <p className="merchant-meta">{line.variant_name}</p>}</div>
                {line.spnc && <bdi dir="ltr" className="merchant-meta">SPNC {line.spnc}</bdi>}
              </div>
              <dl className="supply-values">
                {([
                  ['تعداد اعلام‌شده', line.expected_qty],
                  ['تعداد دریافت‌شده', line.received_qty],
                  ['تعداد چیدمان‌شده', line.putaway_qty],
                ] as const).map(([label, quantity]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{typeof quantity === 'number' ? format(quantity) : 'نامشخص'}</dd>
                  </div>
                ))}
              </dl>
              {notes.length > 0 && <ul className="merchant-meta">
                {notes.map(note => <li key={note}>{note}</li>)}
              </ul>}
              {line.units.length > 0 && line.id ? (
                <button type="button" disabled={job.busy} title={job.busy ? 'در حال ثبت چاپ…' : undefined} className={buttonClass} aria-expanded={expanded} aria-controls={panelId} onClick={() => selectLine(line)}>
                  <Printer aria-hidden size={16} />
                  {expanded ? 'بستن برچسب‌های واحد' : `دیدن برچسب‌های واحد ${variantTitle}`}
                </button>
              ) : status !== 'cancelled' && (
                <p className="merchant-meta">
                  {line.source_kind === 'external_replenishment' && !line.received_qty ? 'انبار هنگام ثبت دریافت، کدهای SPNCX این ردیف را صادر می‌کند.' : 'کد SPNCX قابل چاپ برای این ردیف کارتن ثبت نشده است.'}
                </p>
              )}
              <div id={panelId} hidden={!expanded} className="supply-form">
                {expanded && <>
                  <div className="merchant-line">
                    <h5>کدهای یکتای واحد <bdi dir="ltr">SPNCX</bdi></h5>
                    <HelpExplainer title="چاپ کدهای واحد" text={PRINT_MARK_WARNING} />
                  </div>
                  <div className="supply-options">
                    {line.units.slice(0, visibleUnits).map(unit => {
                      const checked = selected.includes(unit.code);
                      return <label key={unit.code} className="merchant-line">
                        <input type="checkbox" aria-label={`انتخاب ${unit.code}`} disabled={job.busy || (!checked && selected.length === maxPrint)} checked={checked}
                          title={job.busy ? 'در حال ثبت چاپ…' : !checked && selected.length === maxPrint ? 'به سقف تعداد برچسب‌ها رسیده‌اید.' : undefined}
                          onChange={event => {
                            const nextChecked = event.target.checked;
                            job.clear();
                            setPrintNote('');
                            setSelected(previous => {
                              const current = previous.filter(code => code !== unit.code && availableCodes?.has(code));
                              return nextChecked ? [...current, unit.code] : current;
                            });
                          }} />
                        <bdi dir="ltr">{unit.code}</bdi>
                        {unit.print_count > 0 && <span className="supply-tag">چاپ‌شده</span>}
                      </label>;
                    })}
                  </div>
                  <div className="supply-between">
                    <PanelAction pending={job.busy} onClick={() => void print(line)} reason={staleSelection ? 'انتخاب را پاک کنید و کدها را دوباره انتخاب کنید.' :
                      !selected.length ? 'برای چاپ، کدهای واحدها را انتخاب کنید.' : undefined}>
                      {job.failure?.retryable && !staleSelection ? 'تلاش دوباره برای چاپ' : reprint ? 'چاپ مجدد کدهای انتخاب‌شده' : 'چاپ کدهای انتخاب‌شده'}
                      {selected.length > 0 && <span>({format(selected.length)})</span>}
                    </PanelAction>
                    {line.units.length > visibleUnits && <button type="button" className={buttonClass} onClick={() => setVisibleUnits(current => current + unitPageSize)}>کدهای بیشتر</button>}
                  </div>
                  {staleSelection && <div className="supply-between">
                    <p role="status">بعضی کدهای انتخاب‌شده دیگر برای این کارتن قابل چاپ نیستند.</p>
                    <button type="button" className={buttonClass} onClick={resetSelection}>پاک کردن انتخاب</button>
                  </div>}
                  {selected.length === maxPrint && <p className="merchant-meta">در هر درخواست می‌توانی حداکثر {format(maxPrint)} برچسب چاپ کنی.</p>}
                  {job.failure && <p role="alert">{job.failure.message}</p>}
                  {printNote && <p role="status">{printNote}</p>}
                </>}
              </div>
            </div>
          );
        })}
      </>}
      {job.units && <UnitLabelSheet units={job.units}
        brandName={supplierSession?.companyName} brandLogo={supplierSession?.logoUrl} />}
    </section>
  );
}
