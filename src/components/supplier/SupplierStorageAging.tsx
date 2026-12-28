import { useCallback, useRef, useState } from 'react';
import { fa, PanelAction } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { apiRequest } from '../../services/apiClient';
import { SupplierEmptyState, SupplierResourceState } from './SupplierPanel';
import { useSupplierResource } from './useSupplierResource';

interface StorageAgingRow {
  id: string;
  product_title: string;
  variant_name: string;
  spnc: string;
  warehouse_name: string;
  quantity: number | null;
  received_on: string;
  age_days: number;
  fee_starts_on?: string;
}

interface StorageAgingReport {
  fees_enabled: boolean;
  as_of: string;
  warning_count: number;
  warning_days: number;
  unknown_age_count: number;
  unrated_count: number;
  has_more: boolean;
  rows: StorageAgingRow[];
}


const calendar = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long', year: 'numeric' });
const localDate = (date: string) => calendar.format(new Date(`${date}T12:00:00Z`));

export function SupplierStorageAging() {

  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const reportSummary = useRef<HTMLElement>(null);
  const load = useCallback(async () => {
    const result = await apiRequest<StorageAgingReport>(`/supplier/inventory/storage-aging?page=${page}`, { auth: true });
    if (!result || !Array.isArray(result.rows)) throw new Error('سوابق ماندگاری انبار کامل دریافت نشد.');
    return result;
  }, [page]);
  const resource = useSupplierResource(load);
  const report = resource.loading || resource.error ? null : resource.data;
  const showReport = !!report || expanded || page > 0;
  const movePage = (offset: number) => {
    reportSummary.current?.focus();
    setPage(index => index + offset);
  };

  return <section aria-label="ماندگاری موجودی انبار مرکزی">
    {!showReport && <SupplierResourceState rows={1} label="دریافت تاریخ ماندگاری…" loading={resource.loading} error={resource.error} retry={resource.reload} />}
    <details className="supply-detail" hidden={!showReport} open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary ref={reportSummary}>
        تاریخ دریافت و ماندگاری کالاها
        {report && report.warning_count > 0 && <span className="supply-tag">{fa(report.warning_count)} هشدار</span>}
      </summary>
      <div className="supply-form">
        {showReport && <SupplierResourceState loading={resource.loading} error={resource.error} retry={resource.reload} />}
        {report && <>
          <div className="merchant-line">
            <h3>ماندگاری موجودی انبار مرکزی</h3>
            <HelpExplainer title="ماندگاری موجودی انبار مرکزی"
              text="تاریخ ارزیابی، آغاز بازهٔ محاسبهٔ هزینه است. مبالغ ثبت‌شده را در گزارش مالی ببینید. هشدارها ردیف‌های نزدیک به این تاریخ یا پس از آن را نشان می‌دهند." />
          </div>
          {report.warning_count > 0 && <p className="merchant-meta">{fa(report.warning_count)} ردیف به تاریخ ارزیابی رسیده یا حداکثر {fa(report.warning_days)} روز با آن فاصله دارد.</p>}
          {report.rows.length ? <ul className="supply-rows">
            {report.rows.map(row => <li key={row.id} className="supply-form">
              <strong>{row.product_title || 'کالای ثبت‌شده'}</strong>
              <p>{[row.variant_name, row.warehouse_name].filter(Boolean).join(' · ')} {row.spnc && <bdi dir="ltr">{row.spnc}</bdi>}</p>
              <dl className="supply-values">
                <div><dt>تعداد در انبار</dt><dd>{row.quantity === null ? 'نامشخص' : fa(row.quantity)}</dd></div>
                <div><dt>تاریخ دریافت</dt><dd><time dateTime={row.received_on}>{localDate(row.received_on)}</time></dd></div>
                <div><dt>مدت ماندگاری</dt><dd>{fa(row.age_days)} روز</dd></div>
                {report.fees_enabled && <div>
                  <dt>آغاز بازهٔ ارزیابی هزینه</dt>
                  <dd>{row.fee_starts_on ? <time dateTime={row.fee_starts_on}>{localDate(row.fee_starts_on)}</time> : '—'}</dd>
                </div>}
              </dl>
            </li>)}
          </ul> : <SupplierEmptyState title="تاریخ معتبری برای نمایش نداریم." description="پس از ثبت دریافت کالا در انبار، ماندگاری آن اینجا نمایش داده می‌شود."
            action={<PanelAction secondary onClick={resource.reload}>به‌روزرسانی</PanelAction>} />}
          {!report.fees_enabled && <p className="merchant-meta">ارزیابی هزینهٔ انبارداری غیرفعال است.</p>}
          {report.unknown_age_count > 0 && <p>تاریخ دریافت {fa(report.unknown_age_count)} ردیف قابل تأیید نیست.</p>}
          {report.unrated_count > 0 && <p>اطلاعات {fa(report.unrated_count)} ردیف برای ارزیابی هزینه کامل نیست.</p>}
        </>}
        {(page > 0 || report?.has_more) && <nav aria-label="صفحه‌های ماندگاری موجودی" className="supply-between">
          <button type="button" onClick={() => movePage(-1)} disabled={page === 0 || resource.loading}
            title={resource.loading ? 'در حال دریافت…' : page === 0 ? 'صفحهٔ اول است.' : undefined}>صفحه قبل</button>
          <span role="status">صفحه {fa(page + 1)}</span>
          <button type="button" onClick={() => movePage(1)} disabled={!report?.has_more}
            title={resource.loading ? 'در حال دریافت…' : resource.error || (!report?.has_more ? 'صفحهٔ آخر است.' : undefined)}>صفحه بعد</button>
        </nav>}
      </div>
    </details>
  </section>;
}
