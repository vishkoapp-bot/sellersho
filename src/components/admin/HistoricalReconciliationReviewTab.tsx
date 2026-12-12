import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ClipboardCheck, FileSearch, RefreshCw, Save, Search, X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { historicalReviewApi, type HistoricalInventoryReportFilters, type HistoricalInventoryReportRow, type HistoricalReviewStatus } from '../../services/adminApi';
import { toPersianDigits } from '../../utils/formatters';
import {
  extractSpncxErrorCode, isSpncxUnavailable, spncxAdminApi, SPNCX_UNAVAILABLE,
  type ReconciliationReport,
} from '../../services/spncxAdminApi';
import { SpncxCheckResult, SpncxCode, SpncxError, SpncxEvidenceRows } from './AdminSpncxTab';

// ---------------------------------------------------------------------------
// Plain-Persian labels for the backend's classification codes.
// Every code the backend can emit (classifyHistoricalRow +
// measurementClassification in historical_reconciliation_report.go)
// must have an entry here — see the test's coverage assertions.
// ---------------------------------------------------------------------------

export const CLASSIFICATION_LABELS: Record<string, string> = {
  MATCHED: 'بدون مغایرت در گزارش',
  LEGACY_ONLY: 'فقط عدد قدیمی هست؛ در دفتر جدید چیزی ثبت نشده',
  CANONICAL_ONLY: 'دفتر انبار ردیف دارد و موجودی قدیمی صفر است',
  QUANTITY_MISMATCH: 'عدد قدیمی با قابل‌فروشِ دفتر جدید نمی‌خواند',
  EVIDENCE_INSUFFICIENT: 'بعضی ردیف‌های دفتر تطبیق‌نیافته‌اند',
  MEASUREMENT_MISSING: 'کالا در انبار هست ولی اندازه و وزنش ثبت نشده',
  CATALOG_ONLY_MEASUREMENT_MISSING: 'کالا فقط در کاتالوگ هست؛ نه موجودی دارد نه اندازه',
  MEASUREMENT_UNVERIFIED: 'اندازه‌ها ثبت شده ولی مورد اختلاف است',
  PHYSICAL_PRESENCE_UNCONFIRMED: 'حضور فیزیکی کالا تأیید نشده',
};

export const MEASUREMENT_LABELS: Record<string, string> = {
  VERIFIED: 'هر چهار اندازه ثبت شده است',
  PHYSICAL_MEASUREMENT_MISSING: 'کالای فیزیکی هست ولی اندازه ندارد',
  MEASUREMENT_UNVERIFIED: 'اندازه‌ها ثبت شده ولی مورد اختلاف است',
  PHYSICAL_PRESENCE_UNCONFIRMED: 'حضور فیزیکی کالا تأیید نشده',
  CATALOG_ONLY_MEASUREMENT_MISSING: 'فقط رکورد کاتالوگ است؛ نه موجودی، نه اندازه',
};

const REVIEW_STATUSES: Array<{ value: HistoricalReviewStatus; label: string; explanation: string }> = [
  { value: 'needs_review', label: 'نیازمند بررسی', explanation: 'پرونده را برای بررسی در صف قرار می‌دهد.' },
  { value: 'in_review', label: 'در حال بررسی', explanation: 'در حال بررسی هستم؛ هنوز تصمیم نهایی نگرفته‌ام.' },
  { value: 'awaiting_evidence', label: 'منتظر مدرک', explanation: 'برای تصمیم‌گیری به مدرک یا اطلاعات بیشتری نیاز دارم.' },
  { value: 'approved_for_correction', label: 'تأیید برای اصلاح', explanation: 'مغایرت تأیید شده است. اجرای اصلاح در فرایند جداگانه انجام می‌شود.' },
  { value: 'rejected', label: 'رد شده', explanation: 'شواهد از نتیجه یا اصلاح پیشنهادی پشتیبانی نمی‌کند.' },
  { value: 'resolved', label: 'حل‌شده', explanation: 'اختلاف قبلاً برطرف شده است. محل یا مرجع اصلاح را در دلیل ثبت کنید.' },
  { value: 'indeterminate', label: 'غیرقابل تعیین تکلیف', explanation: 'با اطلاعات موجود نمی‌شود تکلیف این اختلاف را مشخص کرد.' },
];

const reviewLabel = (value: string) => REVIEW_STATUSES.find((item) => item.value === value)?.label || value;
const reviewExplanation = (value: string) => REVIEW_STATUSES.find((item) => item.value === value)?.explanation || '';

const classificationLabel = (code: string) => CLASSIFICATION_LABELS[code] || code;
const measurementLabel = (code: string) => MEASUREMENT_LABELS[code] || code;

// Balance-status codes from inventory_balances (unknown codes fall back
// to the raw code so nothing is ever hidden).
const BALANCE_STATUS_LABELS: Record<string, string> = {
  sellable: 'قابل‌فروش',
  quarantine: 'قرنطینه',
  damaged: 'خراب',
  reserved: 'رزروشده',
  in_transit: 'در راه',
  returned: 'مرجوعی',
  held: 'نگه‌داشته‌شده',
  expired: 'منقضی‌شده',
};

const LOCATION_TYPE_LABELS: Record<string, string> = {
  warehouse: 'انبار',
  bin: 'قفسه',
  in_transit: 'در راه',
  supplier: 'انبار تأمین‌کننده',
};

// inventory_movements.reference_type is free-form; known values are
// translated, anything else is shown as-is.
const MOVEMENT_REFERENCE_LABELS: Record<string, string> = {
  inbound: 'ورود به انبار',
  inbound_received: 'ورود به انبار',
  qc: 'کنترل کیفیت',
  qc_pass: 'کنترل کیفیت (قبول)',
  qc_passed: 'کنترل کیفیت (قبول)',
  qc_failed: 'کنترل کیفیت (رد)',
  qc_deadline_review: 'بازبینی مهلت کنترل کیفیت',
  putaway: 'جابه‌جایی به قفسه',
  putaway_confirmed: 'جابه‌جایی به قفسه',
  transfer: 'جابه‌جایی',
  transfer_confirmed: 'جابه‌جایی',
  order: 'سفارش',
  order_capture: 'ثبت سفارش',
  order_cancel: 'لغو سفارش',
  order_status: 'تغییر وضعیت سفارش',
  return_requested: 'درخواست مرجوعی',
  returned: 'مرجوعی',
  return_rejected: 'رد مرجوعی',
  adjustment: 'اصلاح دستی',
  reservation: 'رزرو',
};

const fa = (value: number | string) => toPersianDigits(value);

export const formatFaDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('fa-IR');
};

// ---------------------------------------------------------------------------
// The difference compares two recorded quantities. It does not establish
// physical shortage or surplus or settle unrelated evidence questions.
// ---------------------------------------------------------------------------

export type VerdictKey = 'matched' | 'surplus' | 'shortage' | 'review';

export const deriveVerdict = (row: Pick<HistoricalInventoryReportRow, 'difference' | 'classifications'>): { key: VerdictKey; label: string; pillClass: string } => {
  if (row.difference > 0 || row.difference < 0) {
    return {
      key: row.difference > 0 ? 'shortage' : 'surplus',
      label: 'اختلاف در عدد موجودی',
      pillClass: 'bg-amber-50 text-amber-900',
    };
  }
  if (row.classifications.some(code => code !== 'MATCHED')) {
    const onlyCatalog = row.classifications.every(code => code === 'CATALOG_ONLY_MEASUREMENT_MISSING');
    return {
      key: 'review',
      label: onlyCatalog ? 'فقط در کاتالوگ' : 'عددها برابرند، شواهد نیاز به بررسی دارد',
      pillClass: 'bg-slate-100 text-slate-800',
    };
  }
  return { key: 'matched', label: 'مطابقت دارد', pillClass: 'bg-emerald-50 text-emerald-700' };
};

export const differenceGloss = (row: Pick<HistoricalInventoryReportRow, 'difference'>): string => {
  if (row.difference > 0) return `عدد قدیمی ${fa(row.difference)} عدد بیشتر نشان می‌دهد`;
  if (row.difference < 0) return `دفتر جدید ${fa(-row.difference)} عدد بیشتر نشان می‌دهد`;
  return 'عدد قدیمی و قابل‌فروشِ دفتر جدید می‌خوانند';
};

export const formatSignedDifference = (difference: number): string => {
  if (difference > 0) return `+${fa(difference)}`;
  if (difference < 0) return `−${fa(-difference)}`;
  return fa(0);
};

// Next step, derived in the frontend from the classifications — the
// backend emits no per-row recommendation.
export const nextStepForRow = (row: Pick<HistoricalInventoryReportRow, 'classifications'>): string => {
  const codes = row.classifications;
  if (codes.includes('EVIDENCE_INSUFFICIENT')) return 'مالک، مکان و وضعیت ردیف‌های تطبیق‌نیافته را با اسناد انبار بررسی کنید.';
  if (codes.includes('LEGACY_ONLY')) return 'عدد قدیمی را با شمارش کالا و اسناد ورود انبار مقایسه کنید.';
  if (codes.includes('CANONICAL_ONLY')) return 'ردیف‌های دفتر انبار و منشأ عدد قدیمی را بررسی کنید.';
  if (codes.includes('QUANTITY_MISMATCH')) return 'عدد قدیمی و قابل‌فروشِ دفتر جدید را با شمارش واقعی مقایسه کنید.';
  if (codes.includes('MEASUREMENT_MISSING')) return 'اندازه و وزن کالا را در فرایند اندازه‌گیری انبار تکمیل کنید.';
  if (codes.includes('CATALOG_ONLY_MEASUREMENT_MISSING')) return 'اگر برای این کالا موجودی انتظار دارید، حضورش را با انبار بررسی کنید.';
  if (codes.includes('MEASUREMENT_UNVERIFIED')) return 'اندازه‌های مورد اختلاف را بازبینی کنید.';
  if (codes.includes('PHYSICAL_PRESENCE_UNCONFIRMED')) return 'حضور فیزیکی کالا در انبار را تأیید کنید.';
  return 'نیازی به اقدام نیست. نتیجه بررسی را در صورت نیاز ثبت کنید.';
};

const primaryClassification = (row: HistoricalInventoryReportRow): string => row.classification || row.classifications[0] || 'MATCHED';
const secondaryClassifications = (row: HistoricalInventoryReportRow): string[] => {
  const primary = primaryClassification(row);
  return row.classifications.filter((code) => code !== primary);
};

const locationLabel = (item: HistoricalInventoryReportRow['locationBreakdown'][number]): string => {
  const place = item.warehouseName || LOCATION_TYPE_LABELS[item.locationType] || item.locationKey;
  const bin = item.binCode ? `، قفسه ${item.binCode}` : '';
  return `${place}${bin} · وضعیت: ${BALANCE_STATUS_LABELS[item.status] || item.status} · ${fa(item.quantity)} عدد · ${item.reconciled ? 'تطبیق‌شده' : 'تطبیق‌نیافته'}`;
};

export interface HistoricalReconciliationRowCardProps {
  row: HistoricalInventoryReportRow;
  onReview: (row: HistoricalInventoryReportRow) => void;
  opening?: boolean;
  disabled?: boolean;
}

// Evidence count for the card footer: the summary list ships the
// server-side count (lists are empty there); full rows and test fixtures
// fall back to the shipped list lengths.
const evidenceCount = (row: HistoricalInventoryReportRow): number =>
  row.evidenceTotal ?? displayedEvidenceCount(row);

const displayedEvidenceCount = (row: HistoricalInventoryReportRow): number =>
  row.locationBreakdown.length + row.activeReservations.length + row.movements.length + row.measurementEvidence.length;

const controlStyle = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/25';
const secondaryButtonStyle = 'inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50';
const primaryButtonStyle = 'inline-flex items-center justify-center gap-2 rounded-xl bg-brand-deep px-4 py-2.5 text-sm font-bold text-white hover:bg-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50';

function ReviewStatusBadge({ row }: { row: HistoricalInventoryReportRow }) {
  const tone = row.reviewStatus === 'resolved' ? 'bg-emerald-50 text-emerald-800'
    : row.reviewStatus === 'awaiting_evidence' ? 'bg-amber-50 text-amber-900'
    : 'bg-slate-100 text-slate-700';
  return <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${tone}`}>{reviewLabel(row.reviewStatus)}</span>;
}

function QuantityComparison({ row, detailed = false }: { row: HistoricalInventoryReportRow; detailed?: boolean }) {
  const metrics = [
    { label: 'موجودی قدیمی', value: fa(row.legacyStock) },
    { label: 'قابل‌فروش در دفتر انبار', value: fa(row.canonicalSellableQuantity) },
    { label: 'اختلاف عددی', value: formatSignedDifference(row.difference) },
  ];
  return <div className="space-y-2">
    <dl className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-200 rounded-xl bg-slate-50 text-center">
      {metrics.map(metric => <div key={metric.label} className="px-1.5 py-2.5 sm:px-3">
        <dt className="text-xs leading-5 text-slate-600">{metric.label}</dt>
        <dd className="font-mono text-lg font-bold text-slate-950"><bdi>{metric.value}</bdi></dd>
      </div>)}
    </dl>
    <p className="text-xs leading-5 text-slate-600">{differenceGloss(row)}</p>
    {detailed && <dl className="grid gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-xs sm:grid-cols-3">
      <div><dt className="text-slate-600">کل ردیف‌های دفتر به عدد کالا</dt><dd className="font-bold">{fa(row.canonicalQuantity)}</dd></div>
      <div><dt className="text-slate-600">موجودی ثبت‌شده در انبار، قفسه یا در راه</dt><dd className="font-bold">{fa(row.physicalQuantity)}</dd></div>
      <div><dt className="text-slate-600">تعداد واحد در گردش‌های ثبت‌شده</dt><dd className="font-bold">{fa(row.movementQuantity)}</dd></div>
    </dl>}
  </div>;
}

export const HistoricalReconciliationRowCard: React.FC<HistoricalReconciliationRowCardProps> = ({ row, onReview, opening, disabled }) => {
  const verdict = deriveVerdict(row);
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="wrap-anywhere font-bold text-slate-950">{row.productTitle}</h3>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs leading-5 text-slate-600">
            <span>شناسه کالا <bdi className="wrap-anywhere">{row.productId}</bdi></span>
            {row.supplierId && <span>تأمین‌کننده ثبت‌شده <bdi className="wrap-anywhere">{row.supplierId}</bdi></span>}
          </div>
        </div>
        <ReviewStatusBadge row={row} />
      </header>
      <QuantityComparison row={row} />
      <div className="space-y-2 text-xs leading-5 text-slate-700">
        <span className={`inline-block rounded-lg px-2.5 py-1 font-bold ${verdict.pillClass}`}>{verdict.label}</span>
        <p>{classificationLabel(primaryClassification(row))}</p>
        {row.unreconciledRows > 0 && <p>{fa(row.unreconciledRows)} ردیف از {fa(row.canonicalRows)} ردیف تطبیق‌نیافته‌اند.</p>}
      </div>
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
        <span className="text-xs text-slate-600">{fa(evidenceCount(row))} ردیف شواهد</span>
        <button type="button" disabled={disabled} aria-haspopup="dialog" onClick={() => onReview(row)} className={secondaryButtonStyle}>
          <FileSearch size={16} aria-hidden="true" />{opening ? 'در حال دریافت پرونده…' : 'باز کردن پرونده'}
        </button>
      </footer>
    </article>
  );
};

function EvidenceSection({ title, count, defaultOpen = false, children }: {
  title: string;
  count: number;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  if (count === 0) return null;
  return <details open={defaultOpen || undefined} className="group rounded-xl border border-slate-200 bg-white">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-brand">
      <span>{title} <span className="ms-1 font-normal text-slate-600">{fa(count)}</span></span>
      <ChevronDown size={16} aria-hidden="true" className="text-slate-500 group-open:rotate-180" />
    </summary>
    <ul className="divide-y divide-slate-100 border-t border-slate-100 px-3 text-xs leading-6 text-slate-700">{children}</ul>
  </details>;
}

function ReviewDialog({ row, onClose, onSave }: {
  row: HistoricalInventoryReportRow;
  onClose: () => void;
  onSave: (status: HistoricalReviewStatus, reason: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [nextStatus, setNextStatus] = useState<HistoricalReviewStatus | ''>('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState('');
  const verdict = deriveVerdict(row);
  const shown = displayedEvidenceCount(row);
  const total = evidenceCount(row);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !nextStatus || !reason.trim()) return;
    setSubmitting(true);
    setSaveError('');
    try {
      await onSave(nextStatus, reason.trim());
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : 'ثبت تصمیم انجام نشد. دوباره تلاش کنید.');
      setSubmitting(false);
    }
  };

  const evidenceFlags = [
    { label: 'ورود به انبار', present: row.hasInboundEvidence },
    { label: 'کنترل کیفیت', present: row.hasQCEvidence },
    { label: 'جابه‌جایی به قفسه', present: row.hasPutawayEvidence },
    { label: 'سند مالی مرتبط', present: row.hasLedgerEvidence },
  ];

  return <dialog ref={dialog} dir="rtl" aria-labelledby="historical-review-title" onCancel={event => {
    event.preventDefault();
    if (!submitting) onClose();
  }} className="m-auto max-h-[94dvh] w-[calc(100%-1rem)] max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white text-slate-950 shadow-2xl backdrop:bg-slate-950/50 sm:w-[calc(100%-3rem)]">
    <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
      <div className="min-w-0">
        <h2 id="historical-review-title" className="wrap-anywhere text-base font-extrabold sm:text-lg">پرونده تطبیق {row.productTitle}</h2>
        <p className="mt-1 wrap-anywhere text-xs text-slate-600">شناسه کالا <bdi>{row.productId}</bdi></p>
      </div>
      <button type="button" aria-label="بستن پرونده" className={secondaryButtonStyle} disabled={submitting} onClick={onClose}><X size={16} aria-hidden="true" /></button>
    </header>

    <div className="space-y-6 p-4 sm:p-6">
      <section className="space-y-3" aria-labelledby="historical-compare-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="historical-compare-title" className="text-sm font-extrabold">مقایسه موجودی</h3>
          <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${verdict.pillClass}`}>{verdict.label}</span>
        </div>
        <QuantityComparison row={row} detailed />
        <div className="space-y-2 rounded-xl bg-brand-bg p-3 text-sm leading-6 text-slate-800">
          <ul className="list-disc space-y-0.5 ps-5">
            {[primaryClassification(row), ...secondaryClassifications(row)].map(code => <li key={code}>{classificationLabel(code)}</li>)}
          </ul>
          <p>{nextStepForRow(row)}</p>
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="historical-evidence-title">
        <h3 id="historical-evidence-title" className="text-sm font-extrabold">شواهد پرونده</h3>
        <p className="text-sm leading-6 text-slate-700">اندازه و وزن کالا: {measurementLabel(row.measurementClassification)}{row.measurementStatus === 'disputed' && row.hasMeasurement ? '، همراه با اختلاف ثبت‌شده' : ''}.</p>
        <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {evidenceFlags.map(flag => <div key={flag.label} className="rounded-xl bg-slate-50 px-3 py-2 leading-5">
            <dt className="text-slate-600">{flag.label}</dt>
            <dd className="font-bold">{flag.present ? 'ثبت شده' : 'یافت نشد'}</dd>
          </div>)}
        </dl>
        {shown === 0 && <p className="text-sm text-slate-600">ردیف شواهدی برای نمایش ثبت نشده است.</p>}
        {shown < total && <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">{fa(shown)} ردیف از {fa(total)} ردیف شواهد نمایش داده شده است.</p>}
        <div className="space-y-2">
          <EvidenceSection title="مکان‌ها و وضعیت‌ها" count={row.locationBreakdown.length} defaultOpen>
            {row.locationBreakdown.map((item, index) => <li key={`${item.locationKey}-${item.status}-${index}`} className="wrap-anywhere py-2">{locationLabel(item)}</li>)}
          </EvidenceSection>
          <EvidenceSection title="رزروهای فعال" count={row.activeReservations.length}>
            {row.activeReservations.map(item => <li key={item.id} className="wrap-anywhere py-2">{fa(item.quantity)} عدد برای سفارش <bdi>{item.referenceId}</bdi></li>)}
          </EvidenceSection>
          <EvidenceSection title="گردش‌های انبار" count={row.movements.length}>
            {row.movements.map(item => <li key={item.id} className="wrap-anywhere py-2">
              {MOVEMENT_REFERENCE_LABELS[item.referenceType] || item.referenceType} · {fa(item.quantity)} عدد · {formatFaDate(item.createdAt)}
              {item.fromStatus || item.toStatus ? ` · از ${BALANCE_STATUS_LABELS[item.fromStatus || ''] || item.fromStatus || '—'} به ${BALANCE_STATUS_LABELS[item.toStatus || ''] || item.toStatus || '—'}` : ''}
              {item.referenceId && <span className="block text-slate-600">مرجع <bdi>{item.referenceId}</bdi></span>}
            </li>)}
          </EvidenceSection>
          <EvidenceSection title="سوابق اندازه و وزن" count={row.measurementEvidence.length}>
            {row.measurementEvidence.map(item => <li key={item.id} className="wrap-anywhere py-2">
              {fa(item.newLengthMm)} × {fa(item.newWidthMm)} × {fa(item.newHeightMm)} میلی‌متر، {fa(item.newWeightGrams)} گرم · {formatFaDate(item.createdAt)}
              {item.reason && <span className="block">{item.reason}</span>}
              <span className="block text-slate-600">مرجع <bdi>{item.id}</bdi></span>
            </li>)}
          </EvidenceSection>
        </div>
      </section>

      <form onSubmit={event => void submit(event)} className="space-y-3 border-t border-slate-200 pt-4" aria-labelledby="historical-decision-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="historical-decision-title" className="text-sm font-extrabold">ثبت تصمیم</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">وضعیت فعلی <ReviewStatusBadge row={row} /></div>
        </div>
        {row.lastReviewReason && <div className="rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-700">
          <p className="font-bold">آخرین تصمیم {row.lastReviewedAt && <span className="font-normal text-slate-600">· {formatFaDate(row.lastReviewedAt)}</span>}</p>
          <p className="whitespace-pre-wrap wrap-anywhere">{row.lastReviewReason}</p>
        </div>}
        <label className="block space-y-1 text-sm font-bold">نتیجه بررسی
          <select className={controlStyle} required value={nextStatus} disabled={submitting} aria-describedby="historical-status-detail" onChange={event => setNextStatus(event.target.value as HistoricalReviewStatus | '')}>
            <option value="" disabled>یک نتیجه انتخاب کنید</option>
            {REVIEW_STATUSES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <p id="historical-status-detail" className="text-xs leading-6 text-slate-600">{nextStatus ? reviewExplanation(nextStatus) : 'نتیجه را براساس شواهد همین کالا انتخاب کنید.'}</p>
        <label className="block space-y-1 text-sm font-bold">دلیل تصمیم
          <textarea className={`${controlStyle} min-h-24`} required disabled={submitting} value={reason} onChange={event => setReason(event.target.value)} placeholder="چه چیزی را بررسی کردید و چرا این نتیجه را انتخاب کردید؟" />
        </label>
        <p className="text-xs leading-6 text-slate-600">این تصمیم در سوابق بررسی ثبت می‌شود و موجودی را تغییر نمی‌دهد.{row.evidenceIds.length > 0 && ` ${fa(row.evidenceIds.length)} مرجع از شواهد به تصمیم پیوند می‌خورد.`}</p>
        {saveError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{saveError}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={submitting || !nextStatus || !reason.trim()} className={primaryButtonStyle}><Save size={16} aria-hidden="true" />{submitting ? 'در حال ثبت…' : 'ثبت تصمیم'}</button>
          <button type="button" disabled={submitting} onClick={onClose} className={secondaryButtonStyle}>انصراف</button>
        </div>
      </form>
    </div>
  </dialog>;
}

type CaptureRetryState = { busy: boolean; errorCode: string | null; done: boolean; failed?: boolean };

const historicalSpncxChecks = new Set(['V1', 'V1b', 'V1c', 'V3', 'V6b', 'V12']);

export function SpncxReconciliationPanel({ report, onRetryCapture, retryState }: {
  report: ReconciliationReport | null;
  onRetryCapture?: (orderId: string) => void;
  retryState?: Record<string, CaptureRetryState>;
}) {
  if (!report) return null;
  return <section dir="rtl" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
    <h2 className="font-bold">واحدهای سریال‌دار</h2>
    <p>زمان گزارش <SpncxCode>{report.generated_at}</SpncxCode></p>
    {report.checks.filter(check => historicalSpncxChecks.has(check.id)).map(check =>
      <SpncxCheckResult key={check.id} check={check} />)}
    <h3 className="font-semibold">محموله‌های نگه‌داشته‌شده و مهلت ۳۰ روزه بررسی</h3>
    <SpncxEvidenceRows rows={report.held_lots} />
    <h3 className="font-semibold">کسری پوشش برای بررسی</h3>
    <SpncxEvidenceRows rows={report.coverage_gaps} />
    <h3 className="font-semibold">ثبت‌های ناموفق سفارش</h3>
    {!report.failed_captures.length && <p>موردی ثبت نشده است.</p>}
    <ul className="space-y-2">{report.failed_captures.map(item => {
      const state = retryState && Object.hasOwn(retryState, item.order_id) ? retryState[item.order_id] : undefined;
      return <li key={item.order_id} className="space-y-2 rounded-xl bg-slate-50 p-3">
        <p>شناسه سفارش <SpncxCode>{item.order_id}</SpncxCode></p>
        <p>کد ناموفق <SpncxCode>{item.failure}</SpncxCode></p>
        <p>حالت <SpncxCode>{item.mode}</SpncxCode> · زمان <SpncxCode>{item.at}</SpncxCode></p>
        {onRetryCapture && !state?.done && <button type="button" disabled={state?.busy}
          className="rounded-xl border border-slate-300 px-3 py-2 font-semibold disabled:opacity-50"
          onClick={() => onRetryCapture(item.order_id)}>
          {state?.busy ? 'در حال تلاش مجدد…' : 'تلاش مجدد ثبت سفارش'}
        </button>}
        {state?.done && <p role="status">ثبت سفارش تکمیل شد.</p>}
        {(state?.failed || state?.errorCode != null) &&
          <SpncxError code={state?.errorCode ?? null} fallback="تلاش مجدد برای ثبت سفارش انجام نشد." />}
      </li>;
    })}</ul>
  </section>;
}

export const HistoricalReconciliationReviewTab: React.FC<{ enableSpncx?: boolean }> = ({ enableSpncx = true }) => {
  const { success, warning } = useToast();
  const [report, setReport] = useState<{ rows: HistoricalInventoryReportRow[]; total: number; nextCursor: string }>({ rows: [], total: 0, nextCursor: '' });
  const [pageLoading, setPageLoading] = useState<'first' | 'more' | null>('first');
  const [pageError, setPageError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [draftFilters, setDraftFilters] = useState<HistoricalInventoryReportFilters>({});
  const [filters, setFilters] = useState<HistoricalInventoryReportFilters>({});
  const [selected, setSelected] = useState<HistoricalInventoryReportRow | null>(null);
  const [openingId, setOpeningId] = useState('');
  const reportRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);

  const [spncxReport, setSpncxReport] = useState<ReconciliationReport | null>(null);
  const [spncxFailure, setSpncxFailure] = useState<{ code: string | null; unavailable: boolean } | null>(null);
  const [captureUnavailable, setCaptureUnavailable] = useState(false);
  const [retryState, setRetryState] = useState<Record<string, CaptureRetryState>>({});
  const captureRequests = useRef(new Set<string>());

  useEffect(() => {
    if (!enableSpncx) return;
    let active = true;
    const loadSpncx = async () => {
      try {
        const report = await spncxAdminApi.getReconciliation();
        if (active) setSpncxReport(report);
      } catch (cause) {
        const code = extractSpncxErrorCode(cause);
        if (active) setSpncxFailure({ code, unavailable: isSpncxUnavailable(cause, code) });
      }
    };
    void loadSpncx();
    return () => { active = false; };
  }, [enableSpncx]);

  const retrySpncxCapture = async (orderId: string) => {
    if (captureUnavailable || captureRequests.current.has(orderId)) return;
    captureRequests.current.add(orderId);
    const update = (state: CaptureRetryState) => setRetryState(previous => ({ ...previous, [orderId]: state }));
    update({ busy: true, errorCode: null, done: false });
    try {
      const result = await spncxAdminApi.retryCapture(orderId);
      update({ busy: false, errorCode: null, done: result.captured, failed: !result.captured });
    } catch (cause) {
      const code = extractSpncxErrorCode(cause);
      const unavailable = isSpncxUnavailable(cause, code);
      if (unavailable) setCaptureUnavailable(true);
      update({ busy: false, errorCode: code, done: false, failed: !unavailable });
    } finally {
      captureRequests.current.delete(orderId);
    }
  };


  const loadReport = useCallback(async (cursor?: string) => {
    reportRequest.current?.abort();
    const request = new AbortController();
    reportRequest.current = request;
    setPageLoading(cursor ? 'more' : 'first');
    setPageError('');
    if (!cursor) setReport({ rows: [], total: 0, nextCursor: '' });
    try {
      const response = await historicalReviewApi.report({ ...filters, limit: 50, cursor, signal: request.signal });
      if (!request.signal.aborted) setReport(previous => ({
        rows: cursor ? [...previous.rows, ...response.rows] : response.rows,
        total: response.total,
        nextCursor: response.hasMore ? response.nextCursor : '',
      }));
    } catch (cause) {
      if (!request.signal.aborted) setPageError(cause instanceof Error ? cause.message : 'گزارش تطبیق دریافت نشد.');
    } finally {
      if (!request.signal.aborted) setPageLoading(null);
    }
  }, [filters]);

  useEffect(() => {
    void loadReport();
    return () => { reportRequest.current?.abort(); };
  }, [loadReport]);

  useEffect(() => () => { detailRequest.current?.abort(); }, []);

  const openReview = async (row: HistoricalInventoryReportRow) => {
    detailRequest.current?.abort();
    const request = new AbortController();
    detailRequest.current = request;
    setOpeningId(row.productId);
    setDetailError('');
    try {
      const full = await historicalReviewApi.row(row.productId, request.signal);
      if (!request.signal.aborted) setSelected(full);
    } catch (cause) {
      if (!request.signal.aborted) {
        const message = cause instanceof Error ? cause.message : 'دریافت جزئیات کالا انجام نشد.';
        setDetailError(message);
      }
    } finally {
      if (!request.signal.aborted) setOpeningId('');
    }
  };

  const submitReview = async (row: HistoricalInventoryReportRow, status: HistoricalReviewStatus, reason: string) => {
    const response = await historicalReviewApi.review(row.productId, { status, reason, evidence: row.evidenceIds });
    const currentStatus = response.currentStatus ?? response.reviewStatus;
    setReport(previous => {
      const removeRow = filters.reviewStatus && filters.reviewStatus !== currentStatus;
      return {
        ...previous,
        rows: removeRow
          ? previous.rows.filter(item => item.productId !== row.productId)
          : previous.rows.map(item => item.productId === row.productId ? { ...item, reviewStatus: currentStatus } : item),
        total: removeRow ? Math.max(0, previous.total - 1) : previous.total,
      };
    });
    if (response.supersededReplay) {
      warning('این تصمیم قبلاً ثبت شده و تصمیم جدیدتری برای کالا وجود دارد.');
    } else {
      success('تصمیم برای این کالا ثبت شد.');
    }
    setSelected(null);
  };

  const hasFilters = Boolean(filters.query || filters.classification || filters.reviewStatus);
  const clearFilters = () => {
    setDetailError('');
    setDraftFilters({});
    setFilters({});
  };
  const changeFilters = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDetailError('');
    setFilters({ ...draftFilters, query: draftFilters.query?.trim() });
  };

  return <div dir="rtl" className="space-y-4 pb-6 text-slate-950">
    <section aria-labelledby="historical-report-title" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-brand-bg p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-brand-border bg-white text-brand-deep"><ClipboardCheck size={21} aria-hidden="true" /></div>
          <div>
            <h2 id="historical-report-title" className="text-lg font-extrabold sm:text-xl">تطبیق سوابق انبار</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-700">موجودی قدیمی و موجودی قابل‌فروش دفتر انبار را مقایسه کنید. پرونده کالا را برای دیدن شواهد و ثبت تصمیم باز کنید.</p>
          </div>
        </div>
        <button type="button" onClick={() => void loadReport()} disabled={Boolean(pageLoading || openingId)} className={secondaryButtonStyle}>
          <RefreshCw size={16} aria-hidden="true" className={pageLoading === 'first' ? 'animate-spin motion-reduce:animate-none' : ''} />به‌روزرسانی گزارش
        </button>
      </div>
      <div className="space-y-3 p-4 sm:p-5">
        <form onSubmit={changeFilters} aria-label="جست‌وجو و فیلتر گزارش" className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1.4fr_1fr_1fr_auto]">
          <label className="block space-y-1 text-sm font-bold">جست‌وجوی کالا
            <span className="relative block">
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute start-3 top-3 text-slate-500" />
              <input type="search" value={draftFilters.query ?? ''} maxLength={120} onChange={event => setDraftFilters(previous => ({ ...previous, query: event.target.value }))} placeholder="نام، شناسه کالا یا شناسه تأمین‌کننده" className={controlStyle + ' ps-9'} />
            </span>
          </label>
          <label className="block space-y-1 text-sm font-bold">نوع مغایرت
            <select value={draftFilters.classification ?? ''} onChange={event => setDraftFilters(previous => ({ ...previous, classification: event.target.value }))} className={controlStyle}>
              <option value="">همه انواع</option>
              {Object.entries(CLASSIFICATION_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
          <label className="block space-y-1 text-sm font-bold">وضعیت بررسی
            <select value={draftFilters.reviewStatus ?? ''} onChange={event => setDraftFilters(previous => ({ ...previous, reviewStatus: event.target.value as HistoricalReviewStatus || undefined }))} className={controlStyle}>
              <option value="">همه وضعیت‌ها</option>
              {REVIEW_STATUSES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <button type="submit" disabled={Boolean(openingId)} className={primaryButtonStyle}>اعمال فیلترها</button>
        </form>
        <details className="group rounded-xl bg-slate-50 px-3 text-sm text-slate-700">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl py-2.5 font-bold focus-visible:outline-2 focus-visible:outline-brand">
            <ChevronDown size={16} aria-hidden="true" className="group-open:rotate-180" />راهنمای خواندن گزارش
          </summary>
          <p className="border-t border-slate-200 py-2 leading-6">اختلاف از کم کردن «قابل‌فروش در دفتر انبار» از «موجودی قدیمی» به‌دست می‌آید. اختلاف مثبت یعنی عدد قدیمی بیشتر است. برای ارزیابی موجودی فیزیکی، شواهد پرونده و شمارش انبار را بررسی کنید. ثبت تصمیم فقط در سوابق بررسی اثر دارد.</p>
        </details>
      </div>
    </section>

    <section aria-labelledby="historical-results-title" aria-busy={Boolean(pageLoading)} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 id="historical-results-title" className="text-sm font-extrabold">پرونده‌های کالا</h3>
          {!pageLoading && !pageError && <p role="status" className="text-sm text-slate-600">نمایش {fa(report.rows.length)} از {fa(report.total)} کالا</p>}
        </div>
        {hasFilters && <button type="button" onClick={clearFilters} disabled={Boolean(openingId)} className={secondaryButtonStyle}>پاک کردن فیلترها</button>}
      </div>
      {detailError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{detailError}</p>}
      {pageLoading === 'first' && <p role="status" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">در حال دریافت پرونده‌ها…</p>}
      {pageError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
        <p>{pageError}</p><button type="button" onClick={() => void loadReport(report.nextCursor || undefined)} className={secondaryButtonStyle}>تلاش دوباره</button>
      </div>}
      {!pageLoading && !pageError && report.rows.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
        {report.nextCursor ? 'برای دیدن پرونده‌های باقی‌مانده، موارد بیشتر را نمایش دهید.' : hasFilters ? 'کالایی با فیلترهای انتخاب‌شده پیدا نشد.' : 'پرونده‌ای برای نمایش وجود ندارد.'}
      </p>}
      {report.rows.length > 0 && <div className="grid gap-3 lg:grid-cols-2">
        {report.rows.map(row => <HistoricalReconciliationRowCard key={row.productId} row={row} opening={openingId === row.productId} disabled={Boolean(openingId || pageLoading)} onReview={item => void openReview(item)} />)}
      </div>}
      {report.nextCursor && !pageError && <div className="flex justify-center pt-1">
        <button type="button" onClick={() => void loadReport(report.nextCursor)} disabled={Boolean(pageLoading || openingId)} className={secondaryButtonStyle}>
          {pageLoading === 'more' ? 'در حال دریافت موارد بیشتر…' : 'نمایش موارد بیشتر'}<ArrowLeft size={16} aria-hidden="true" />
        </button>
      </div>}
    </section>

    {enableSpncx && <>
      {(spncxFailure?.unavailable || captureUnavailable) && <p role="status">{SPNCX_UNAVAILABLE}</p>}
      {spncxFailure && (!spncxFailure.unavailable || spncxFailure.code !== null) &&
        <SpncxError code={spncxFailure.code} fallback={spncxFailure.unavailable ? SPNCX_UNAVAILABLE : 'گزارش واحدهای سریال‌دار دریافت نشد.'} />}
      <SpncxReconciliationPanel report={spncxReport} retryState={retryState}
        onRetryCapture={captureUnavailable ? undefined : orderId => void retrySpncxCapture(orderId)} />
    </>}

    {selected && <ReviewDialog key={selected.productId} row={selected} onClose={() => setSelected(null)} onSave={(status, reason) => submitReview(selected, status, reason)} />}
  </div>;
};
