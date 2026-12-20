import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { ApiError } from '../../services/apiClient';
import { contractApi, isContractRevision, isContractText, type AdminContractRevision, type ContractParty, type ContractRevision } from '../../services/contractApi';
import { SupplierDialog } from '../supplier/SupplierDialog';

const parties = { seller: 'فروشندگان', supplier: 'تأمین‌کنندگان' } as const;
const digits = new Intl.NumberFormat('fa-IR', { useGrouping: false });
const button = 'min-h-11 rounded-lg border border-brand-border px-3 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50';
const primary = 'min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white hover:bg-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50';

function downloadText(party: ContractParty, text: string, version?: number) {
  const blob = new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' });
  const link = document.createElement('a');
  link.download = `sellersho-${party}-${version ? 'v' + version : 'draft'}.txt`;
  link.href = URL.createObjectURL(blob);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function AdminContractsEditor() {
  const { updateContracts } = useStore();
  const [party, setParty] = useState<ContractParty>('seller');
  const [published, setPublished] = useState<Record<ContractParty, AdminContractRevision> | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<ContractParty, string>>>({});
  const [review, setReview] = useState<(ContractRevision & { party: ContractParty }) | null>(null);
  const [readError, setReadError] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const saving = useRef(false);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    const request = new AbortController();
    contractApi.adminContracts(request.signal)
      .then(result => {
        if (request.signal.aborted) return;
        setPublished(result);
      })
      .catch(() => { if (!request.signal.aborted) setReadError(true); });
    return () => request.abort();
  }, [readAttempt]);

  const ready = published !== null;
  useEffect(() => {
    // The short loading state may be too close to the end of the document
    // to scroll to the requested heading. Wait for the editor to be mounted.
    if (!ready || window.location.hash !== '#admin-contracts') return;
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [ready]);

  async function publishReview() {
    if (!review || !approved || saving.current) return;
    saving.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const saved = await contractApi.publish(review.party, review.version, review.text, approved);
      setPublished(current => current && { ...current, [review.party]: saved });
      updateContracts(review.party === 'seller'
        ? { sellerContractVersion: saved.version, sellerContractText: saved.text }
        : { supplierContractVersion: saved.version, supplierContractText: saved.text });
      setDrafts(current => ({ ...current, [review.party]: undefined }));
      setReview(null);
      setNotice({ text: `نسخهٔ ${digits.format(saved.version)} قرارداد ${parties[review.party]} منتشر شد.` });
    } catch (cause) {
      if (cause instanceof ApiError && cause.body?.code === 'contract_version_changed' && isContractRevision(cause.body.published)) {
        const latest = cause.body.published;
        setDrafts(current => ({ ...current, [review.party]: current[review.party] ?? review.text }));
        setPublished(current => current && { ...current, [review.party]: latest });
        setReview(null);
        setNotice({ error: true, text: 'نسخهٔ فعال تغییر کرده است. پیش‌نویس شما حفظ شد. متن نسخهٔ فعال را بررسی کنید و دوباره انتشار را تأیید کنید.' });
      } else {
        setNotice({ error: true, text: cause instanceof Error ? cause.message : 'انتشار قرارداد انجام نشد. دوباره تلاش کنید.' });
      }
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }

  const active = published?.[party];
  const initialText = active?.proposal ?? active?.text ?? '';
  const draft = drafts[party] ?? initialText;
  const draftID = `admin-contract-${party}-text`;
  const valid = isContractText(draft);
  const changed = valid && (!active?.available || draft.trim() !== active.text.trim());

  return (
    <section ref={section} tabIndex={-1} id="admin-contracts" aria-labelledby="admin-contracts-title" className="min-w-0 scroll-mt-20 space-y-3 rounded-xl border border-brand-border bg-white p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:p-5">
      <h3 id="admin-contracts-title" className="font-extrabold text-slate-900">قراردادهای همکاری</h3>
      {!active ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700" role={readError ? 'alert' : 'status'}>
          {readError ? <><span>نسخه‌های فعال قرارداد دریافت نشدند.</span>
            <button type="button" className={button} onClick={() => { setReadError(false); setReadAttempt(value => value + 1); }}>تلاش دوباره</button></>
            : 'در حال دریافت قراردادها…'}
        </div>
      ) : <>
        <div role="group" aria-label="انتخاب قرارداد" className="grid grid-cols-2 gap-2">
          {(Object.keys(parties) as ContractParty[]).map(key => <button type="button" key={key} aria-pressed={party === key}
            className={`${button} ${party === key ? 'bg-brand-soft text-brand-deep' : 'text-slate-700 hover:bg-brand-bg'}`}
            onClick={() => { setParty(key); setNotice(null); }}>{parties[key]}</button>)}
        </div>
        <div id={`admin-contract-${party}`} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={draftID} className="text-sm font-bold text-slate-900">متن قرارداد {parties[party]}</label>
            <span className="rounded-md bg-brand-soft px-2 py-1 text-xs font-bold text-brand-deep">
              {active.proposal ? 'پیش‌نویس پیشنهادی' : <>{active.available ? 'نسخهٔ فعال' : 'نسخهٔ غیرفعال'} {digits.format(active.version)}</>}
            </span>
          </div>
          {!active.available && <div role="status" id={draftID + '-state'} className="rounded-lg bg-amber-50 p-3 text-sm leading-7 text-amber-950">
            <p className="font-bold">ثبت‌نام رسمی تا انتشار این قرارداد غیرفعال است.</p>
            {active.proposal && <p>متن عمومی نیست. پیش از انتشار، مشخصات رسمی سلرشو، راه تماس، تعرفه‌ها و زمان تسویه را تکمیل و با مشاور حقوقی بررسی کنید.</p>}
          </div>}
          <textarea key={party} id={draftID} rows={9} value={draft} aria-invalid={Boolean(draft) && !valid}
            aria-describedby={draft && !valid ? draftID + '-error' : !active.available ? draftID + '-state' : undefined}
            onChange={event => {
            const value = event.currentTarget.value;
            setDrafts(current => ({ ...current, [party]: value }));
            setNotice(null);
          }} className="w-full min-w-0 resize-y rounded-xl border border-brand-border bg-brand-bg p-3 text-sm leading-7 text-slate-900 focus-visible:outline-2 focus-visible:outline-brand" />
          {draft && !valid && <p id={draftID + '-error'} className="text-sm leading-7 text-rose-800">
            متن کامل قرارداد را بدون عبارت آزمایشی، جای خالی یا نشانه‌گذاری قالب وارد کنید.
          </p>}
          {changed && active.available && <details className="rounded-lg border border-brand-border px-3 text-sm">
            <summary className="min-h-11 cursor-pointer py-3 font-bold text-brand-deep">متن نسخهٔ فعال</summary>
            <p className="pb-3 whitespace-pre-wrap break-words leading-7 text-slate-700">{active.text || 'متنی برای این نسخه منتشر نشده است.'}</p>
          </details>}
          {!review && notice && <p role={notice.error ? 'alert' : 'status'} className={`text-sm leading-7 ${notice.error ? 'text-rose-800' : 'text-brand-deep'}`}>{notice.text}</p>}
          {draft !== initialText && <p className="text-sm leading-6 text-slate-600">ویرایش‌ها با بستن صفحه از دست می‌روند. برای نگه‌داشتن متن بدون انتشار، فایل را دریافت کنید.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={!changed} onClick={() => {
              setNotice(null);
              setApproved(false);
              setReview({ party, version: active.version, text: draft.trim() });
            }}>بازبینی و انتشار</button>
            <button type="button" className={button} disabled={!draft.trim()} onClick={() =>
              downloadText(party, draft, active.available && draft === active.text ? active.version : undefined)}>
              دریافت فایل متنی
            </button>
          </div>
        </div>
      </>}
      {review && <SupplierDialog wide titleId="admin-contract-confirm-title" descriptionId="admin-contract-confirm-description" onDismiss={busy ? undefined : () => setReview(null)}>
        <div className="space-y-3">
          <h3 id="admin-contract-confirm-title" className="text-base font-extrabold">بازبینی قرارداد {parties[review.party]}</h3>
          <p id="admin-contract-confirm-description" className="text-sm leading-7 text-slate-700">پس از انتشار، {parties[review.party]} هنگام ورود متن این نسخه را برای تأیید می‌بینند.</p>
          <div tabIndex={0} role="region" aria-label="متن پیش‌نویس قرارداد" className="max-h-[45dvh] overflow-y-auto rounded-lg border border-brand-border bg-brand-bg p-3 text-sm leading-7 whitespace-pre-wrap break-words focus-visible:outline-2 focus-visible:outline-brand">
            {review.text.split(/(^[۰-۹0-9]+\. [^\r\n]+)/m).map((part, index) =>
              index % 2 ? <strong key={index} className="text-brand-deep">{part}</strong> : part)}
          </div>
          <label className="flex min-h-11 items-start gap-2 text-sm font-bold leading-7">
            <input type="checkbox" className="mt-1 size-5 shrink-0" checked={approved} disabled={busy} onChange={event => setApproved(event.target.checked)} />
            متن کامل این نسخه را بازبینی کرده‌ام و تأیید می‌کنم که برای انتشار رسمی مجاز است.
          </label>
          {notice && <p role="alert" className="text-sm leading-7 text-rose-800">{notice.text}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" autoFocus className={button} disabled={busy} onClick={() => { setReview(null); setNotice(null); }}>بازگشت به ویرایش</button>
            <button type="button" className={primary} disabled={busy || !approved} onClick={() => void publishReview()}>{busy ? 'در حال انتشار…' : `انتشار نسخهٔ ${digits.format(review.version + 1)}`}</button>
          </div>
        </div>
      </SupplierDialog>}
    </section>
  );
}
