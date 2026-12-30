import { SupplierCartonDetails } from './SupplierCartonDetails';
import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { fa, PanelAction } from '../common/MerchantUI';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { supplierApi, type SupplierDiscrepancyDto } from '../../services/supplierApi';
import { useToast } from '../../context/ToastContext';

import { useSupplierResource } from './useSupplierResource';


export function canRespondToDiscrepancy(item: { status: string; escalated_at?: string; responded_at?: string; response_due_at: string }) {
  return item.status === 'open' && !item.responded_at && !item.escalated_at && Date.parse(item.response_due_at) > Date.now();
}
function discrepancyStatus(item: SupplierDiscrepancyDto, needsResponse: boolean) {
  if (item.escalated_at) return 'در دست بررسی مدیر';
  if (item.status === 'resolved') return 'رسیدگی شد';
  if (item.responded_at) return 'پاسخ ثبت شد';
  if (needsResponse) return 'نیازمند پاسخ';
  return item.status === 'open' ? 'مهلت پاسخ پایان یافته' : 'در حال پیگیری';
}



export function SupplierDiscrepanciesTab({ initialAwaitingOnly = false }: { initialAwaitingOnly?: boolean }) {
  const resource = useSupplierResource(supplierApi.getDiscrepancies);
  const { success, error } = useToast();

  const [selectedId, setSelectedId] = useState('');
  const [receiptId, setReceiptId] = useState('');
  const [response, setResponse] = useState('');
  const [resolution, setResolution] = useState('');
  const [saving, setSaving] = useState(false);
  const [awaitingOnly, setAwaitingOnly] = useState(initialAwaitingOnly);
  const filterId = useId();
  const replyField = useRef<HTMLTextAreaElement>(null);
  const replyTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (selectedId) replyField.current?.focus();
    else replyTrigger.current?.focus();
  }, [selectedId]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!response.trim() || !selectedId || saving) return;
    setSaving(true);
    try {
      await supplierApi.respondDiscrepancy(selectedId, response.trim(), resolution.trim());
      setSelectedId('');
      setResponse('');
      setResolution('');
      success('پاسخت ثبت شد.');
      await resource.reload();
    } catch (cause: unknown) {
      error(cause instanceof Error ? cause.message : 'ثبت پاسخ انجام نشد.');
    } finally {
      setSaving(false);
    }
  };
  const items = resource.data ?? [];
  const sortedItems = items
    .map(item => ({ item, needsResponse: canRespondToDiscrepancy(item) }))
    .filter(({ needsResponse }) => !awaitingOnly || needsResponse)
    .sort((a, b) => Number(b.needsResponse) - Number(a.needsResponse));

  const awaiting = items.filter(item => canRespondToDiscrepancy(item)).length;
  const pendingText = saving ? 'در حال ثبت پاسخ…' : undefined;
  return (
    <div className="merchant-stack">
      <SupplierSectionHeading title="نتیجه تحویل انبار"
        help="تعداد اعلام‌شده و تحویل‌گرفته را مقایسه کنید. پاسخ خود را تا پایان مهلت ثبت کنید. اگر پرونده به مدیر ارجاع شده باشد، همچنان می‌توانید سابقهٔ پاسخ را ببینید."
        status={!resource.loading && !resource.error && `${fa(awaiting)} مورد نیازمند پاسخ`} />
      <fieldset className="supply-options">
        <legend className="sr-only">فیلتر مغایرت‌ها</legend>
        {([['همه', false], ['نیازمند پاسخ', true]] as const).map(([label, only]) => (
          <label key={label} className="merchant-line">
            <input type="radio" name={filterId} checked={awaitingOnly === only} onChange={() => setAwaitingOnly(only)} />
            {label}
          </label>
        ))}
      </fieldset>
      <SupplierResourceState loading={resource.loading} error={resource.error} retry={resource.reload} />
      {!resource.loading && !resource.error && sortedItems.length === 0 && (
        <SupplierEmptyState title={awaitingOnly ? 'مغایرتی منتظر پاسخ شما نیست.' : 'مغایرتی ثبت نشده است.'}
          description={awaitingOnly ? 'سوابق قبلی در فهرست همهٔ مغایرت‌هاست.' : 'پس از تحویل، اختلاف تعداد یا خرابی احتمالی اینجا نمایش داده می‌شود.'}
          action={awaitingOnly ? <PanelAction onClick={() => setAwaitingOnly(false)}>نمایش همهٔ مغایرت‌ها</PanelAction>
            : <PanelAction onClick={resource.reload}>بررسی دوباره</PanelAction>} />
      )}
      {!resource.loading && !resource.error && sortedItems.length > 0 && <div className="supply-rows">
        {sortedItems.map(({ item, needsResponse }, index) => {
          const expected = item.expected_quantity;
          const received = item.received_quantity;
          const defects = item.defect_count;
          const comparable = [expected, received, defects].every(n => Number.isSafeInteger(n) && n >= 0)
            && defects <= received && expected > 0;
          const replyOpen = needsResponse && selectedId === item.id;
          const panelId = `${filterId}-reply-${item.id}`;
          const due = item.response_due_at && <time dateTime={item.response_due_at}>{new Date(item.response_due_at).toLocaleString('fa-IR')}</time>;
          return (
            <article key={item.id} className="supplier-columns">
              <div className="supply-form supplier-card">
              <div className="supply-between">
                <h3>{item.product_title || <bdi dir="ltr">{item.product_id.slice(0, 8)}</bdi>}</h3>
                <span className="supply-tag" data-pending={needsResponse}>{discrepancyStatus(item, needsResponse)}</span>
              </div>
              {comparable && <>
                <div className="supplier-received" aria-hidden>
                  <span style={{ flexGrow: received - defects }} />
                  <span style={{ flexGrow: defects }} />
                  <span style={{ flexGrow: Math.max(0, expected - received) }} />
                </div>
                <p>از {fa(expected)} عدد اعلام‌شده، {fa(received)} عدد تحویل گرفته شد.
                  {received < expected && <strong> کسری {fa(expected - received)} عدد</strong>}
                  {received > expected && <strong> مازاد {fa(received - expected)} عدد</strong>}
                  {defects > 0 && <span> · {fa(defects)} عدد معیوب</span>}
                </p>
              </>}
              <dl className="supplier-facts">
                {([['تعداد اعلام‌شده', expected], ['تعداد دریافتی', received], ['خراب یا معیوب', defects],
                  ...(comparable ? [[received > expected ? 'مازاد در تحویل' : 'کسری در تحویل', Math.abs(expected - received)] as const] : [])] as const)
                  .map(([label, quantity]) => <div key={label}>
                    <dt>{label}</dt>
                    <dd>{typeof quantity === 'number' ? fa(quantity) + ' عدد' : 'نامشخص'}</dd>
                  </div>)}
              </dl>
              {item.reason && <p>{item.reason}</p>}
              {needsResponse && <div className="supply-between">
                <p>مهلت پاسخ تا {due}</p>
                <PanelAction secondary={!!selectedId || index > 0} hidden={replyOpen} disabled={saving} title={pendingText}
                  aria-controls={panelId} aria-expanded={replyOpen} onClick={event => {
                    replyTrigger.current = event.currentTarget;
                    setSelectedId(item.id);
                    setResponse('');
                    setResolution('');
                  }}>ثبت پاسخ</PanelAction>
              </div>}
              <div id={panelId} hidden={!replyOpen}>
                {replyOpen && <form onSubmit={submit} className="supply-form">
                  <label className="supply-field">پاسخ به مغایرت
                    <textarea ref={replyField} required disabled={saving} title={pendingText} rows={3} value={response} onChange={event => setResponse(event.target.value)} />
                  </label>
                  <label className="supply-field">پیشنهاد برای رسیدگی (اختیاری)
                    <input disabled={saving} title={pendingText} value={resolution} onChange={event => setResolution(event.target.value)} />
                  </label>
                  <div className="merchant-line">
                    <PanelAction type="submit" pending={saving} reason={response.trim() ? undefined : 'پاسخ خود را بنویسید.'}>ارسال پاسخ</PanelAction>
                    <PanelAction secondary disabled={saving} title={pendingText} onClick={() => setSelectedId('')}>انصراف</PanelAction>
                  </div>
                </form>}
              </div>
              </div>
              <div className="merchant-stack">
              <details className="supply-detail supplier-card" open>
                <summary>جزئیات مغایرت</summary>
                <dl className="supply-values">
                  <div><dt>کد پیگیری</dt><dd><bdi dir="ltr">{item.id}</bdi></dd></div>
                  <div><dt>کد بار</dt><dd><bdi dir="ltr">{item.inbound_id}</bdi></dd></div>
                  {!needsResponse && due && <div><dt>مهلت پاسخ</dt><dd>{due}</dd></div>}
                  {item.supplier_response && <div><dt>پاسخ ثبت‌شده</dt><dd>{item.supplier_response}</dd></div>}
                </dl>
              </details>
              {item.inbound_id && <section className="supplier-card">
                <button type="button" className="merchant-link" aria-expanded={receiptId === item.id}
                  onClick={() => setReceiptId(receiptId === item.id ? '' : item.id)}>
                  {receiptId === item.id ? 'بستن رسید تحویل' : 'محتویات و رسید تحویل انبار'}
                </button>
                {receiptId === item.id && <SupplierCartonDetails shipmentId={item.inbound_id} />}
              </section>}
              {needsResponse && <p className="supplier-notice">با گزارش موافق نیستید؟ تعداد مورد انتظار و دلیل اختلاف را در پاسخ بنویسید.</p>}
              </div>
            </article>
          );
        })}
      </div>}
    </div>
  );
}
