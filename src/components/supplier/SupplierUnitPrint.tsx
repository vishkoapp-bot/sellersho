import { useEffect, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { useStore } from '../../context/StoreContext';
import { ApiError } from '../../services/apiClient';
import { supplierApi } from '../../services/supplierApi';
import type { PrintUnitsRequest, UnitLabelListResponse, UnitLabelRow } from '../../services/unitsApi';
import { UNIT_STATUS_LABELS, type UnitStatus } from '../../utils/unitStatus';
import { UnitLabelSheet } from '../common/UnitLabelSheet';
import { PRINT_MARK_WARNING, SERIAL_UNAVAILABLE, useUnitPrint } from '../common/useUnitPrint';
import { fa, faText, PanelAction, PanelLoading } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { SupplierEmptyState } from './SupplierPanel';

const PRINTABLE_STATUSES = ['in_stock', 'defined', 'reserved', 'quarantined'] as const;
const PAGE_LIMIT = 100;
const MAX_PRINT = 500;
type Filters = { variant_id: string; status: typeof PRINTABLE_STATUSES[number]; unprinted_only: boolean };
const defaults: Filters = { variant_id: '', status: 'in_stock', unprinted_only: true };

export function SupplierUnitPrint({ productId, variants, onInitialAvailability }: {
  productId: string;
  variants: { id: string; variant_name: string }[];
  onInitialAvailability: (available: boolean) => void;
}) {
  const { supplierSession } = useStore();
  const { success } = useToast();
  const job = useUnitPrint();
  const [filters, setFilters] = useState(defaults);
  const [result, setResult] = useState<UnitLabelListResponse | null>(null);
  const [selected, setSelected] = useState<UnitLabelRow[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [count, setCount] = useState('');
  const [printingNext, setPrintingNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [hasUnfiltered, setHasUnfiltered] = useState(false);

  const getPage = (query: Filters, cursor?: string) => supplierApi.getUnitLabels(productId, {
    ...query, variant_id: query.variant_id || undefined, limit: PAGE_LIMIT, cursor,
  });
  const showError = (cause: unknown) => setMessage(cause instanceof ApiError && [404, 501].includes(cause.status)
    ? SERIAL_UNAVAILABLE : cause instanceof Error ? cause.message : 'دریافت برچسب‌ها انجام نشد.');

  useEffect(() => {
    let current = true;
    setLoading(true);
    setMessage('');
    setLoadFailed(false);
    setResult(null);
    setHasUnfiltered(false);
    async function load() {
      try {
        const page = await getPage(filters);
        let unfilteredTotal = page.total_for_filter;
        if (!unfilteredTotal && filters.unprinted_only) {
          unfilteredTotal = (await getPage({ ...filters, unprinted_only: false })).total_for_filter;
        }
        if (!current) return;
        setHasUnfiltered(unfilteredTotal > 0);
        setResult(page);
        const initial = filters === defaults && refresh === 0;
        if (initial && unfilteredTotal === 0) {
          const other = await Promise.all(PRINTABLE_STATUSES.slice(1).map(status => getPage({ ...filters, status, unprinted_only: false })));
          if (current) onInitialAvailability(other.some(page => page.total_for_filter > 0));
        } else if (initial) onInitialAvailability(true);
      } catch (cause) {
        if (!current) return;
        showError(cause);
        setLoadFailed(true);
        if (filters === defaults && refresh === 0) onInitialAvailability(false);
      } finally {
        if (current) setLoading(false);
      }
    }
    void load();
    return () => { current = false; };
  }, [productId, filters, refresh, onInitialAvailability]);

  function choose(rows: UnitLabelRow[]) {
    job.clear();
    setSelected(rows);
    setConfirmed(false);
  }

  function changeFilters(patch: Partial<Filters>) {
    choose([]);
    setCount('');
    setFilters(previous => ({ ...previous, ...patch }));
  }

  async function more(selectAll: boolean) {
    if (!result || loading) return;
    if (selectAll && result.total_for_filter > MAX_PRINT) {
      setMessage('برای هر درخواست حداکثر ۵۰۰ واحد انتخاب کنید.');
      return;
    }
    setLoading(true);
    setMessage('');
    try {
      let page = result;
      while (page.next_cursor) {
        const next = await getPage(filters, page.next_cursor);
        page = { ...next, units: [...page.units, ...next.units] };
        if (!selectAll) break;
      }
      setResult(page);
      if (selectAll) choose(page.units);
    } catch (cause) {
      showError(cause);
      setLoadFailed(true);
    } finally { setLoading(false); }
  }

  const printed = selected.filter(row => row.print_count > 0).length;
  const conflict = job.failure?.conflict === true;
  const reprint = printed > 0 || conflict;
  const nextCount = count === '' ? Math.min(result?.units.length ?? 0, MAX_PRINT) : Number(count);
  const nextAllowed = filters.variant_id && filters.unprinted_only && Number.isInteger(nextCount) && nextCount > 0 && nextCount <= MAX_PRINT;

  async function print(selection: Omit<PrintUnitsRequest, 'idempotency_key'>) {
    setPrintingNext(!!selection.count);
    const units = await job.print(JSON.stringify(selection), idempotency_key => supplierApi.printUnitLabels(productId, { ...selection, idempotency_key }));
    if (!units) return;
    setSelected([]);
    setConfirmed(false);
    setRefresh(value => value + 1);
    if (units.length) success(selection.count ? `${fa(units.length)} برچسب بعدی چاپ شد` : `چاپ ${fa(units.length)} برچسب ثبت شد.`);
    else setMessage('واحدی برای چاپ وجود ندارد.');
  }

  const badCodes = job.failure?.codes ?? [];
  const codesToPrint = selected.map(row => row.code).filter(code => !badCodes.includes(code));
  const shown = job.units ?? selected.map(row => ({ ...row, barcode_value: row.code }));
  const printCounts = Object.fromEntries(selected.map(row => [row.code, row.print_count]));

  const retry = () => { job.clear(); setRefresh(value => value + 1); };
  if (message === SERIAL_UNAVAILABLE || job.failure?.message === SERIAL_UNAVAILABLE) {
    return <SupplierEmptyState title={SERIAL_UNAVAILABLE} description="وضعیت واحدها را دوباره بررسی کنید."
      action={<PanelAction secondary onClick={retry}>تلاش مجدد</PanelAction>} />;
  }

  const nextReason = !filters.variant_id ? 'ابتدا یک تنوع را انتخاب کنید.' :
    !filters.unprinted_only ? 'فقط برای واحدهای چاپ‌نشده در دسترس است.' :
      !nextAllowed ? 'تعداد باید بین ۱ تا ۵۰۰ باشد.' : undefined;
  const unavailable = loading ? 'در حال دریافت واحدها…' : job.busy ? 'در حال ثبت چاپ…' : undefined;
  return <div className="supply-form">
    <fieldset className="supply-form" disabled={!!unavailable} title={unavailable} aria-busy={!!unavailable || undefined}>
      <div className="supply-pair">
        <label className="supply-field">تنوع<select value={filters.variant_id} onChange={event => changeFilters({ variant_id: event.target.value })}>
          <option value="">همه تنوع‌ها</option>
          {variants.map(variant => <option key={variant.id} value={variant.id}>{variant.variant_name}</option>)}
        </select></label>
        <label className="supply-field">وضعیت<select value={filters.status} onChange={event => changeFilters({ status: event.target.value as Filters['status'] })}>
          {PRINTABLE_STATUSES.map(status => <option key={status} value={status}>{UNIT_STATUS_LABELS[status]}</option>)}
        </select></label>
      </div>
      <label className="merchant-line"><input type="checkbox" checked={filters.unprinted_only} onChange={event => changeFilters({ unprinted_only: event.target.checked })} /> فقط چاپ‌نشده</label>
      {result && <>
        <strong>{fa(result.total_for_filter)} واحد</strong>
        {result.units.length === 0 && (filters.unprinted_only && hasUnfiltered ?
          <SupplierEmptyState title="همهٔ واحدها چاپ شده‌اند." description="برای چاپ مجدد، واحدها را ببینید."
            action={<PanelAction secondary onClick={() => changeFilters({ unprinted_only: false })}>نمایش واحدهای چاپ‌شده</PanelAction>} /> :
          <SupplierEmptyState title="بدون واحد" description="برای این وضعیت واحدی پیدا نشد. تنوع یا وضعیت دیگری را بررسی کنید."
            action={<PanelAction secondary onClick={() => changeFilters({ ...defaults, unprinted_only: false })}>نمایش همهٔ واحدهای موجود</PanelAction>} />)}
        {result.units.length > 0 && <>
          <div className="merchant-links">
            <button type="button" onClick={() => choose(result.units.slice(-PAGE_LIMIT))}>انتخاب همه (صفحه)</button>
            <button type="button" aria-label={`انتخاب همه (${fa(result.total_for_filter)})`} onClick={() => void more(true)}>انتخاب همه ({result.total_for_filter})</button>
          </div>
          <ul className="supply-rows">
            {result.units.map(row => <li key={row.code}><label className="merchant-line">
              <input type="checkbox" checked={selected.some(unit => unit.code === row.code)} onChange={event => {
                if (event.target.checked && selected.length === MAX_PRINT) {
                  setMessage('برای هر درخواست حداکثر ۵۰۰ واحد انتخاب کنید.');
                  return;
                }
                const codes = new Set(selected.map(unit => unit.code));
                if (event.target.checked) codes.add(row.code);
                else codes.delete(row.code);
                choose(result.units.filter(unit => codes.has(unit.code)));
              }} />
              <code dir="ltr">{row.code}</code> {faText(row.variant_name)} · {UNIT_STATUS_LABELS[row.status as UnitStatus]}
              {row.print_count > 0 && <span>تعداد ثبت چاپ {fa(row.print_count)}{row.printed_at && <> · اولین ثبت چاپ <bdi>{faText(row.printed_at)}</bdi></>}</span>}
            </label></li>)}
          </ul>
          {result.next_cursor && <button type="button" className="underline" onClick={() => void more(false)}>واحدهای بیشتر</button>}
        </>}
      </>}
      <div className="merchant-line">
        <strong>{fa(selected.length)} انتخاب‌شده · {fa(printed)} دارای ثبت چاپ</strong>
        <HelpExplainer title="ثبت چاپ" text={PRINT_MARK_WARNING} />
      </div>
      {reprint && <label className="merchant-line"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> می‌دانم این‌ها چاپ مجدد هستند</label>}
      <PanelAction data-unit-print pending={job.busy && !printingNext} reason={!codesToPrint.length ? 'واحدهای مورد نظر را انتخاب کنید.' :
        reprint && !confirmed ? 'برای ادامه، چاپ مجدد را تأیید کنید.' : undefined}
        onClick={() => void print({ unit_codes: codesToPrint, ...(reprint ? { reprint: true } : {}) })}>
        {reprint ? 'چاپ مجدد همان کدها' : 'چاپ'}
      </PanelAction>
      <label className="supply-field supply-rule">تعداد برچسب‌های بعدی
        <input type="number" dir="ltr" inputMode="numeric" disabled={!filters.variant_id} title={!filters.variant_id ? nextReason : undefined}
          min={1} max={MAX_PRINT} value={count || nextCount || ''} onChange={event => { job.clear(); setCount(event.target.value); }} />
      </label>
      <PanelAction secondary reason={nextReason} pending={job.busy && printingNext} aria-label={`چاپ ${fa(nextCount || 0)} برچسب بعدی`}
        onClick={() => void print({ variant_id: filters.variant_id, count: nextCount, unprinted_only: true })}>چاپ {nextCount || ''} برچسب بعدی</PanelAction>
    </fieldset>
    {loading && <PanelLoading rows={2} label="در حال دریافت واحدها…" />}
    {message && <p role={loadFailed ? 'alert' : 'status'}>{message}</p>}
    {loadFailed && !loading && <PanelAction secondary onClick={retry}>تلاش مجدد</PanelAction>}
    {job.failure && <p role="alert">{job.failure.message}</p>}
    {shown.length > 0 && <UnitLabelSheet preview printable={job.units !== null} units={shown} printCountByCode={printCounts}
      brandName={supplierSession?.companyName} brandLogo={supplierSession?.logoUrl} />}
  </div>;
}
