import { OfficeFacts, OfficeList } from './OfficeList';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, RefreshCw, RotateCcw } from 'lucide-react';
import { adminReturnsApi, type AdminReturnCase, type AdminReturnDecision } from '../../services/adminReturnsApi';
import { ApiError } from '../../services/apiClient';
import { formatPrice, toPersianDigits } from '../../utils/formatters';
import { useCursorList } from '../common/useCursorList';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { SupplierEmptyState, SupplierResourceState } from '../supplier/SupplierResourceState';

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50';
const secondary = button + ' border border-slate-200 bg-white text-slate-700 hover:bg-brand-bg';
const primary = button + ' bg-brand-deep text-white hover:bg-brand';
const danger = button + ' bg-rose-700 text-white hover:bg-rose-800';
const dateFormatter = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeZone: 'Asia/Tehran' });

const stages = new Map([
  ['requested', { label: 'در انتظار بررسی', tone: 'bg-amber-50 text-amber-900' }],
  ['approved', { label: 'تأییدشده', tone: 'bg-brand-soft text-brand-deep', next: 'در انتظار ارسال کالا از طرف مشتری.' }],
  ['shipped', { label: 'در مسیر بازگشت', tone: 'bg-sky-50 text-sky-900', next: 'ثبت دریافت و نتیجهٔ بررسی کالا در پنل انبار انجام می‌شود.' }],
  ['received', { label: 'دریافت‌شده', tone: 'bg-emerald-50 text-emerald-800', next: 'رسیدگی به مبلغ مرجوعی پس از بررسی دریافت در گردش‌کار مالی انجام می‌شود.' }],
  ['refunded', { label: 'وجه مسترد شد', tone: 'bg-emerald-50 text-emerald-800' }],
  ['completed', { label: 'تکمیل‌شده', tone: 'bg-emerald-50 text-emerald-800' }],
  ['rejected', { label: 'ردشده', tone: 'bg-rose-50 text-rose-800' }],
  ['cancelled', { label: 'لغوشده', tone: 'bg-slate-100 text-slate-700' }],
]);

const qcLabels = new Map([['pending', 'در انتظار بررسی'], ['ok', 'سالم'], ['defective', 'معیوب']]);
const bearerLabels = new Map([['customer', 'مشتری'], ['supplier', 'تأمین‌کننده'], ['mixed', 'مشتری و تأمین‌کننده']]);
type ReturnRef = Pick<AdminReturnCase,'id'|'returnCode'>;
const returnCode = (row: ReturnRef) => row.returnCode || row.id;

function ReturnStatus({ status }: { status: string }) {
  const stage = stages.get(status);
  return <span className={'shrink-0 rounded-md px-2 py-1 text-xs font-bold ' + (stage?.tone || 'bg-slate-100 text-slate-700')}>{stage?.label || 'وضعیت نامشخص'}</span>;
}

function Reference({ children }: { children: string }) {
  return <bdi dir="ltr" className="font-mono [overflow-wrap:anywhere]">{children}</bdi>;
}

function Fact({ term, value }: { term: string; value?: ReactNode }) {
  if (value == null || value === '') return null;
  return <div className="min-w-0"><dt className="text-xs text-slate-500">{term}</dt><dd className="mt-1 text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">{value}</dd></div>;
}

function DateValue({ value }: { value?: string }) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : <time dateTime={value}>{dateFormatter.format(date)}</time>;
}

function ReturnDetails({ record, onDismiss, onChange }: { record: ReturnRef; onDismiss: () => void; onChange: (row: AdminReturnCase) => void }) {
  const id = useId();
  const [detail, setDetail] = useState<AdminReturnCase | null>(null);
  const [failure, setFailure] = useState(false);
  const [reload, setReload] = useState(0);
  const [decision, setDecision] = useState<AdminReturnDecision | null>(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const decisionOpener = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void adminReturnsApi.getDetail(record.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setDetail(result);
    }).catch(() => {
      if (!controller.signal.aborted) setFailure(true);
    });
    return () => controller.abort();
  }, [record.id, reload]);

  useEffect(() => { if (decision) note.current?.focus(); }, [decision]);

  const dismiss = () => {
    if (submitting.current) return;
    if (decision) {
      setDecision(null);
      setError('');
      requestAnimationFrame(() => decisionOpener.current?.focus());
      return;
    }
    onDismiss();
  };

  const confirm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || detail?.status !== 'requested' || !decision) return;
    const adminNote = note.current?.value.trim() ?? '';
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const saved = await adminReturnsApi.decide(detail.id, decision, adminNote);
      const updated = { ...detail, ...saved, adminNote: saved.adminNote ?? adminNote, items: detail.items };
      setDetail(updated);
      onChange(updated);
      setDecision(null);
      setFeedback(decision === 'approve' ? 'تأیید درخواست ثبت شد.' : 'رد درخواست ثبت شد.');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        setDecision(null);
        setDetail(null);
        setReload(value => value + 1);
        setError('درخواست در انتظار بررسی نیست. وضعیت پرونده دوباره دریافت می‌شود.');
      } else {
        setError('ثبت تصمیم انجام نشد. دوباره تلاش کنید.');
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const code = returnCode(detail ?? record);
  const destination = detail ? [detail.destinationName, detail.destinationCity].filter(Boolean).join('، ') ||
    (detail.destinationType === 'supplier' ? 'انبار تأمین‌کننده' : detail.destinationType === 'central' ? 'انبار مرکزی' : '') : '';
  const next = detail && stages.get(detail.status)?.next;

  return (
    <SupplierDialog titleId={id} onDismiss={dismiss} wide>
      <SupplierDialogHeading id={id} title={'مرجوعی ' + code} onClose={() => { if (!submitting.current) onDismiss(); }} busy={busy} />
      <div className="space-y-3">
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {feedback && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{feedback}</p>}
        {!detail && <SupplierResourceState loading={!failure} error="جزئیات مرجوعی دریافت نشد." retry={() => { setFailure(false); setReload(value => value + 1); }} />}
        {detail && <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-sm font-extrabold text-slate-900">سفارش <Reference>{detail.orderNumber || detail.orderId}</Reference></p>
            <ReturnStatus status={detail.status} />
          </div>
          {detail.reason && <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm leading-6 text-slate-800"><p className="font-bold">دلیل مرجوعی</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{detail.reason}</p></div>}
          <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3">
            <Fact term="تاریخ درخواست" value={detail.createdAt && <DateValue value={detail.createdAt} />} />
            <Fact term="مقصد بازگشت" value={destination} />
            <Fact term="کد رهگیری" value={detail.trackingNumber && <Reference>{detail.trackingNumber}</Reference>} />
            <Fact term="تاریخ ارسال" value={detail.shippedAt && <DateValue value={detail.shippedAt} />} />
            <Fact term="هزینهٔ ارسال مرجوعی" value={detail.returnShippingAmount == null ? undefined : formatPrice(detail.returnShippingAmount) + ' تومان'} />
            <Fact term="پرداخت‌کنندهٔ هزینه" value={bearerLabels.get(detail.returnShippingBearer ?? '')} />
          </dl>
          <section className="rounded-lg border border-slate-200 p-3">
            <h4 className="text-sm font-extrabold text-slate-900">کالاهای مرجوعی</h4>
            {detail.items?.length ? <ul className="mt-1 divide-y divide-slate-100">
              {detail.items.map(item => <li key={item.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2 text-sm">
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <p className="font-bold text-slate-800">{item.title || <>ردیف سفارش <Reference>{item.orderItemId}</Reference></>}</p>
                  {item.variantName && <p className="text-xs text-slate-600">{item.variantName}</p>}
                </div>
                <span className="whitespace-nowrap text-slate-700">{toPersianDigits(item.qty)} عدد</span>
                {item.qcStatus && <span className="rounded bg-slate-100 px-2 py-1 text-xs text-slate-700">{qcLabels.get(item.qcStatus) || 'وضعیت بررسی نامشخص'}</span>}
              </li>)}
            </ul> : <p className="mt-2 text-sm text-slate-600">ردیفی برای این مرجوعی در دسترس نیست.</p>}
          </section>
          {detail.adminNote && <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700"><p className="font-bold">یادداشت بررسی</p><p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{detail.adminNote}</p></div>}
          {next && <p className="rounded-lg bg-brand-bg p-3 text-sm leading-6 text-brand-deep">{next}</p>}
          {detail.status === 'requested' && (decision ? (
            <form onSubmit={confirm} className="space-y-2 rounded-lg border border-brand-border bg-brand-bg p-3">
              <label className="grid gap-1 text-sm font-bold text-slate-800">
                {decision === 'approve' ? 'یادداشت تأیید برای مشتری' : 'دلیل رد برای مشتری'} <span className="font-normal text-slate-600">(اختیاری)</span>
                <textarea ref={note} rows={2} maxLength={1000} disabled={busy} className="w-full rounded-lg border border-slate-300 bg-white p-2 font-normal" />
              </label>
              <div className="flex gap-2">
                <button type="submit" disabled={busy} className={decision === 'approve' ? primary : danger}>{busy ? 'در حال ثبت…' : decision === 'approve' ? 'ثبت تأیید' : 'ثبت رد'}</button>
                <button type="button" disabled={busy} onClick={dismiss} className={secondary}>انصراف</button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
              <button type="button" className={primary} onClick={event => { decisionOpener.current = event.currentTarget; setDecision('approve'); }}>تأیید مرجوعی</button>
              <button type="button" className={secondary + ' text-rose-800'} onClick={event => { decisionOpener.current = event.currentTarget; setDecision('reject'); }}>رد مرجوعی</button>
            </div>
          ))}
        </>}
      </div>
    </SupplierDialog>
  );
}

export function AdminSupportReturnsTab() {
  const { items, loading, pending, error, retry, refresh, loadMore } = useCursorList(adminReturnsApi.getPage, 'خطا در دریافت مرجوعی‌ها');
  const [selected, setSelected] = useState<ReturnRef | null>(() => {
    const id = new URLSearchParams(window.location.search).get('return');
    return id ? {id} : null;
  });
  const [changes, setChanges] = useState<Record<string, AdminReturnCase>>({});

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">درخواست‌های مشتریان و وضعیت بازگشت کالا</p>
        <button type="button" className={secondary} disabled={pending} onClick={() => { setChanges({}); refresh(); }}><RefreshCw size={16} aria-hidden="true" /> به‌روزرسانی</button>
      </div>
      <OfficeList rows={items.map(item => changes[item.id] ?? item)} open={setSelected} action="بررسی مرجوعی"
        render={item => <OfficeFacts title={<Reference>{returnCode(item)}</Reference>} rows={[
          ['وضعیت', <ReturnStatus status={item.status} />], ['تاریخ', <DateValue value={item.createdAt} />],
          ['علت درخواست', item.reason || '—'],
        ]} />}>
      {items.length > 0 && <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {items.map(item => {
          const row = changes[item.id] ?? item;
          const code = returnCode(row);
          return <li key={row.id} data-office-row={row.id} className="flex flex-wrap items-center justify-between gap-2 p-3 sm:px-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-extrabold text-slate-900">مرجوعی <Reference>{code}</Reference></p>
              {row.reason && <p className="mt-1 line-clamp-1 text-xs text-slate-600 [overflow-wrap:anywhere]">{row.reason}</p>}
              <p className="mt-1 text-xs text-slate-500"><DateValue value={row.createdAt} /></p>
            </div>
            <ReturnStatus status={row.status} />
            <button type="button" aria-label={'جزئیات مرجوعی ' + code} aria-haspopup="dialog" onClick={() => setSelected(row)} className={secondary}>جزئیات <ArrowLeft size={15} aria-hidden="true" /></button>
          </li>;
        })}
      </ul>}
      <SupplierResourceState loading={loading} error={error ? 'خطا در دریافت مرجوعی‌ها' : ''} retry={retry} />
      {!pending && !error && items.length === 0 && <SupplierEmptyState icon={<RotateCcw />} title="مرجوعی ثبت‌شده‌ای وجود ندارد." />}
      {loadMore && !error && <button type="button" className={secondary} disabled={pending} onClick={loadMore}>نمایش مرجوعی‌های بیشتر</button>}
      </OfficeList>
      {selected && <ReturnDetails key={selected.id} record={selected} onDismiss={() => setSelected(null)} onChange={row => setChanges(previous => ({ ...previous, [row.id]: row }))} />}
    </section>
  );
}
