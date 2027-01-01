import { ShippingIllustration } from './SupplierGuide';
import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { GroupedInput, PanelAction, PanelEmpty, PanelIssue, PanelLoading, fa, faText, inputDigits } from '../common/MerchantUI';
import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { supplierApi, type SupplierWarehouseOption, type TapinProbeService } from '../../services/supplierApi';
import { tokenStore } from '../../services/apiClient';
import { isUsableContract } from '../../services/contractApi';
import { newUuid } from '../../services/uuid';
import { ProvinceCityPicker, toLatinDigits } from '../ProvinceCityPicker';
import { SupplierSLACard } from './SupplierSLACard';
import { ContextSupportButton } from '../support/ContextSupportButton';
import { readTapinCheck, type TapinCheck } from './supplierTapinConnection';

import { useToast } from '../../context/ToastContext';
import { Package, RotateCcw, Truck, Plus, Pencil, CheckCircle2, XCircle } from 'lucide-react';

const detailSummaryClass = 'min-h-11 cursor-pointer py-2 text-sm font-bold';
const serviceFieldClass = 'supply-input';
const displayNumber = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? fa(value) : '—';

const formatFaDay = (t: string) => {
  const d = new Date((t || "").slice(0, 10) + "T12:00:00");
  return isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("fa-IR", { day: "numeric", month: "short" }).format(d);
};

type DailySale = { date: string; revenue: number; orders: number };
function AnalyticsChart({ daily: history }: { daily: DailySale[] }) {
  const [period, setPeriod] = useState<7 | 30 | 'custom'>(7);
  const [from, setFrom] = useState(history[0].date);
  const [to, setTo] = useState(history[history.length - 1].date);
  const daily = period === 'custom' ? history.filter(row => row.date >= from && row.date <= to) : history.slice(-period);
  const total = daily.reduce((sum, row) => sum + row.revenue, 0);
  const previous = period === 7 && history.length >= 14
    ? history.slice(-14, -7).reduce((sum, row) => sum + row.revenue, 0) : 0;
  const delta = previous ? Math.round((total - previous) / previous * 100) : 0;
  const max = Math.max(...daily.map(day => day.revenue));
  return <>
    <div className="merchant-tabs" role="group" aria-label="بازهٔ نمودار">
      {([7, 30, 'custom'] as const).map(value => <button type="button" key={value} aria-pressed={value === period}
        onClick={() => setPeriod(value)}>{value === 'custom' ? 'انتخاب تاریخ' : fa(value) + ' روز اخیر'}</button>)}
    </div>
    {period === 'custom' && <div className="supply-pair">
      <label className="supply-field">از تاریخ
        <select value={from} onChange={event => setFrom(event.target.value)}>
          {history.map(day => <option key={day.date} value={day.date}>{formatFaDay(day.date)}</option>)}
        </select>
      </label>
      <label className="supply-field">تا تاریخ
        <select value={to} onChange={event => setTo(event.target.value)}>
          {history.map(day => <option key={day.date} value={day.date}>{formatFaDay(day.date)}</option>)}
        </select>
      </label>
    </div>}
    {!daily.length ? <p role="alert">تاریخ پایان باید برابر یا بعد از تاریخ شروع باشد.</p> : <>
    <div className="supplier-total" aria-live="polite">
      <strong>{fa(total)} تومان</strong>
      <span>{fa(daily.reduce((sum, row) => sum + row.orders, 0))} سفارش</span>
      {previous > 0 && <span className="supply-tag" data-pending={delta < 0}>{delta === 0 ? 'بدون تغییر' : fa(Math.abs(delta)) + '٪ ' + (delta > 0 ? 'رشد' : 'کاهش')} نسبت به هفته قبل</span>}
    </div>
    <figure aria-label="نمودار مبلغ پایه فروش در بازهٔ انتخابی" className="supply-sales">
      <div className="supply-between merchant-meta">
        <span>بیشترین فروش روزانه</span>
        <strong>{displayNumber(max)} تومان</strong>
      </div>
      <div className="supply-bars" dir="ltr">
        {daily.map(day => <span key={day.date}
          style={{ blockSize: max > 0 ? (day.revenue / max * 100) + '%' : 0 }}
          title={formatFaDay(day.date) + ' · ' + displayNumber(day.revenue) + ' تومان · ' + displayNumber(day.orders) + ' سفارش'} />)}
      </div>
      <figcaption className="supply-between merchant-meta" dir="ltr">
        <span>{formatFaDay(daily[0].date)}</span>
        {daily.length > 1 && <span>{formatFaDay(daily[daily.length - 1].date)}</span>}
      </figcaption>
    </figure>
    <details className="supply-detail">
      <summary>فروش روزانه</summary>
      <ol className="supply-rows">
        {daily.map(day => <li className="supply-between" key={day.date}>
          <time dateTime={day.date}>{formatFaDay(day.date)}</time>
          <span>{displayNumber(day.orders)} سفارش</span>
          <strong>{displayNumber(day.revenue)} تومان</strong>
        </li>)}
      </ol>
    </details>
    </>}
  </>;
}

export const SupplierAnalyticsTab: React.FC = () => {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = () => {
    setLoading(true);
    setLoadError(null);
    supplierApi.getAnalytics()
      .then((d: any) => { setData(d); })
      .catch((err: any) => { setLoadError(err?.message || "خطا در دریافت تحلیل فروش"); })
      .finally(() => { setLoading(false); });
  };
  useEffect(() => { load(); }, []);

  const available = !loading && !loadError && Number.isFinite(data?.orderCount);
  const daily = (data?.daily ?? []).filter((row: any) => Number.isFinite(row.revenue) && row.date);
  const returns = data?.returns;
  const percent = (r: number) => Number.isFinite(r) ? fa(Math.round(r * 1e3) / 10) + '٪' : '—';
  return <div className="merchant-stack">
    <SupplierSectionHeading title="گزارش فروش"
      description="مبلغ پایه، مبنای تسویهٔ کالاهایت است. در این گزارش فروش کل و روند روزانه را می‌بینی."
      action={available && data.orderCount > 0 && <PanelAction secondary onClick={load}>به‌روزرسانی</PanelAction>} />
    <SupplierResourceState loading={loading} error={loadError || (!available ? 'آمار فروش دریافت نشد.' : '')} retry={load} />
    {available && (data.orderCount === 0 ? (
      <SupplierEmptyState title="هنوز فروشی ثبت نشده است." description="پس از اولین سفارش پرداخت‌شده، آمار فروش و مرجوعی‌ها اینجا نمایش داده می‌شود."
        action={<PanelAction onClick={load}>بررسی دوباره</PanelAction>} />
    ) : <>
      <dl className="merchant-strip">
        <div><dt>مبلغ پایهٔ فروش کل</dt><dd>{displayNumber(data.totalBaseAmount)} تومان</dd></div>
        <div><dt>تعداد فروخته‌شده</dt><dd>{displayNumber(data.totalQuantity)} عدد</dd></div>
        <div><dt>سفارش‌ها</dt><dd>{fa(data.orderCount)}</dd></div>
        {returns && <div><dt>مرجوعی نهایی‌شده</dt><dd>{displayNumber(returns.totalReturned)} عدد</dd></div>}
      </dl>
      <section className="supply-analysis">
        <div className="merchant-sheet merchant-stack">
          <h3>مبلغ پایه فروش در بازهٔ انتخابی</h3>
          {daily.length ? <AnalyticsChart daily={daily} /> : <PanelEmpty title="هنوز گزارشی برای این دوره نداریم."
            detail="فروش روزانهٔ یک ماه اخیر اینجا می‌آید." action={<PanelAction secondary onClick={load}>بررسی دوباره</PanelAction>} />}
        </div>
        <div className="supply-form">
          {!!data.products?.some((item: any) => item.quantity > 0) && <section className="supplier-card">
            <h3>پرفروش‌ترین کالاها از ابتدا</h3>
            <ol className="supply-rows">{data.products.filter((item: any) => item.quantity > 0).slice(0, 3).map((item: any) =>
              <li key={item.productId} className="supply-between">
                <strong>{item.name}</strong><span>{displayNumber(item.quantity)} عدد</span>
                {item.daysLeft != null && item.daysLeft < 7 && <span className="supply-tag" data-pending>رو به اتمام</span>}
              </li>)}</ol>
          </section>}
          <div className="supplier-card supply-form">
          <h3>بررسی کیفیت مرجوعی‌ها</h3>
          {returns ? <>
            <div className="supply-between"><span>سالم برگشته</span><strong>{displayNumber(returns.qcOk)}</strong></div>
            <div className="supply-between"><span>معیوب</span><strong>{displayNumber(returns.qcDefective)}</strong></div>
            <h4>علت‌های پرتکرار</h4>
            {returns.topReasons?.length ? <ul className="supply-rows">
              {returns.topReasons.map((row: any) => <li key={row.reason} className="supply-between">
                <span>{row.reason}</span><strong>{displayNumber(row.count)} بار</strong>
              </li>)}
            </ul> : <p className="merchant-meta">علتی ثبت نشده است. پس از بررسی انبار، گزارش را به‌روز کن.</p>}
          </> : <PanelIssue retry={load}>نتیجهٔ بررسی مرجوعی‌ها دریافت نشد.</PanelIssue>}
          </div>
        </div>
      </section>
      {data.products?.length > 0 && <section>
        <SupplierSectionHeading title="فروش و موجودی هر کالا"
          help="روزهای باقی‌مانده، برآورد مدت ماندگاری موجودی با سرعت فروش ۳۰ روز اخیر است. برای کالاهای بدون فروش در این دوره، «—» نشان می‌دهیم." />
        <ul className="supply-rows">
          {data.products.map((item: any) => <li key={item.productId}>
            <strong>{item.name}</strong>
            <dl className="supply-values">
              <div><dt>تعداد فروش</dt><dd>{displayNumber(item.quantity)}</dd></div>
              <div><dt>مبلغ پایه (تومان)</dt><dd>{displayNumber(item.baseAmount)}</dd></div>
              <div><dt>مرجوعی</dt><dd>{percent(item.returnRate)}{item.returnRate > 0.1 && ' · بالا'}</dd></div>
              <div><dt>موجودی</dt><dd>{displayNumber(item.stock)}</dd></div>
              <div><dt>روزهای باقی‌مانده</dt><dd>{displayNumber(item.daysLeft)}{item.daysLeft != null && item.daysLeft < 7 && ' · رو به اتمام'}</dd></div>
            </dl>
          </li>)}
        </ul>
      </section>}
    </>)}
  </div>;
};

function returnState(item: any) {
  const requests = item.backRequests || [];
  const active = requests.find((request: any) => ['requested', 'approved', 'shipped_back'].includes(request.status));
  const back = active || requests[0];
  const completedQuantity = requests.reduce((sum: number, request: any) => request.status === 'completed' ? sum + request.quantity : sum, 0);
  const maxForForm = item.quantity - completedQuantity;
  return { back, maxForForm, canRequest: !!item.receivedAt && !active && maxForForm > 0 };
}

const RETURN_STATUS_LABELS: Record<string, string> = { requested: "در انتظار بررسی", approved: "تأیید شده", rejected: "رد شده", received: "تحویل گرفته شده", refunded: "وجه برگشت خورده", completed: "تکمیل شده", cancelled: "لغو شده" };
const QC_LABELS: Record<string, string> = { pending: 'در انتظار تحویل', ok: 'سالم و قابل فروش مجدد', defective: 'معیوب' };
const BACK_STATUS_LABELS: Record<string, string> = { requested: "در انتظار بررسی انبار", approved: "تأیید شد — در انتظار ارسال", rejected: "رد شد", shipped_back: "ارسال شد به سمت شما", completed: "تحویل گرفتید", cancelled: "لغو شد" };

export function createSupplierReturnBackSubmitter() {
  let pending: { payload: string; generation: number; key: string } | undefined;
  return async (returnItemId: string, quantity: number, reason: string) => {
    const generation = tokenStore.getGeneration();
    const payload = JSON.stringify([returnItemId, quantity, reason]);
    if (!pending || pending.payload !== payload || pending.generation !== generation) {
      pending = { payload, generation, key: newUuid() };
    }
    const operation = pending;
    const result = await supplierApi.requestCustomerReturnBack(returnItemId, quantity, reason, operation.key);
    if (tokenStore.getGeneration() !== generation) throw new Error("حساب کاربری در زمان ثبت درخواست تغییر کرد.");
    if (!result || typeof result !== 'object' || !('id' in result)
      || typeof result.id !== 'string' || !result.id
      || !('returnItemId' in result) || result.returnItemId !== returnItemId
      || !('quantity' in result) || result.quantity !== quantity
      || !('reason' in result) || result.reason !== reason) {
      throw new Error("پاسخ ثبت درخواست عودت کامل نبود. دوباره تلاش کن.");
    }
    if (pending === operation) pending = undefined;
  };
}
export const SupplierCustomerReturnsTab: React.FC = () => {
  const toPersianDigits = (value: string | number) => typeof value === 'number' ? fa(value) : faText(String(value ?? ''));
  const formatPrice = displayNumber;
  const { success } = useToast();
  const [returns, setReturns] = useState<any[]>([]);
  const [charges, setCharges] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openFormId, setOpenFormId] = useState("");
  const [formQty, setFormQty] = useState("");
  const [formReason, setFormReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [requestReturnBack] = useState(createSupplierReturnBackSubmitter);
  const [busyBackId, setBusyBackId] = useState("");
  const [returnIssue, setReturnIssue] = useState<{ itemId: string; message: string } | null>(null);
  const load = () => {
    setLoading(true);
    setLoadError(null);
    Promise.all([supplierApi.getCustomerReturns(), supplierApi.getReturnShippingCharges()])
      .then(([rs, ch]) => { setReturns(rs); setCharges(ch); })
      .catch((err: any) => { setLoadError(err?.message || "خطا در دریافت مرجوعی‌ها"); })
      .finally(() => { setLoading(false); });
  };
  useEffect(() => { load(); }, []);
  const chargesByReturn = new Map<string, any[]>();
  for (const c of charges) {
    const rid = c.return_id || c.returnId;
    if (!rid) continue;
    const list = chargesByReturn.get(rid) || [];
    list.push(c);
    chargesByReturn.set(rid, list);
  }
  const formatFaDate = (t: string) => {
    if (!t) return "";
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? t : d.toLocaleDateString("fa-IR");
  };
  const submitBack = async (e: React.FormEvent, item: any, maxQty: number) => {
    e.preventDefault();
    if (submitting || loading || busyBackId) return;
    setReturnIssue(null);
    const qty = Number(toLatinDigits(formQty));
    if (!Number.isSafeInteger(qty) || qty <= 0 || qty > maxQty || !formReason.trim()) {
      setReturnIssue({ itemId: item.returnItemId, message: `تعداد را درست وارد کن (حداکثر ${toPersianDigits(maxQty)} عدد) و دلیل درخواست را بنویس.` });
      return;
    }
    setSubmitting(true);
    try {
      await requestReturnBack(item.returnItemId, qty, formReason.trim());
      setOpenFormId("");
      setFormQty("");
      setFormReason("");
      success("درخواست عودت کالا ثبت شد و در انتظار بررسی انبار است.");
      load();
    } catch (cause) {
      setReturnIssue({ itemId: item.returnItemId, message: cause instanceof Error ? cause.message : "ثبت درخواست انجام نشد." });
    }
    finally { setSubmitting(false); }
  };
  const cancelBack = async (back: any, itemId: string) => {
    if (busyBackId || submitting || loading) return;
    setReturnIssue(null);
    setBusyBackId(back.id);
    try {
      await supplierApi.cancelReturnBack(back.id, "لغو توسط تأمین‌کننده");
      success("درخواست عودت لغو شد.");
      load();
    } catch (cause) {
      setReturnIssue({ itemId, message: cause instanceof Error ? cause.message : "لغو درخواست انجام نشد." });
    }
    finally { setBusyBackId(""); }
  };
  const completeBack = async (back: any, itemId: string) => {
    if (busyBackId || submitting || loading) return;
    setReturnIssue(null);
    setBusyBackId(back.id);
    try {
      await supplierApi.completeReturnBack(back.id);
      success("دریافت کالا ثبت شد.");
      load();
    } catch (cause) {
      setReturnIssue({ itemId, message: cause instanceof Error ? cause.message : "ثبت دریافت انجام نشد." });
    }
    finally { setBusyBackId(""); }
  };
  const busyReason = submitting || busyBackId || loading ? 'در حال به‌روزرسانی مرجوعی…' : undefined;
  const next = returns.flatMap(row => row.items ?? []).find(item => {
    const { back, canRequest } = returnState(item);
    return canRequest || back?.status === 'shipped_back';
  });
  return (
    <div className="merchant-stack">
      <SupplierSectionHeading title="برگشت کالا" description="پس از رسیدن کالا به انبار، می‌توانی درخواست بازپس‌گیری بدهی. نتیجهٔ بررسی و کد رهگیری را کنار همان کالا ببین."
        status={!loading && !loadError && returns.length > 0 && fa(returns.length) + ' مرجوعی'} />
      <SupplierResourceState loading={loading} error={loadError ?? ''} retry={load} />
      {!loading && !loadError && returns.length === 0 && <SupplierEmptyState title="هنوز مرجوعی نداری."
        description="وقتی مشتری کالایی را مرجوع کند، وضعیت آن را همین‌جا می‌بینی." action={<PanelAction onClick={load}>بررسی دوباره</PanelAction>} />}
      {!loading && !loadError && returns.map((ret: any, ri: number) => (
        <section key={ret.returnId || ri} className="supplier-columns">
          <div className="supply-form supplier-card">
          <div className="supply-between">
            <h3>سفارش <bdi dir="ltr">{ret.orderNumber || ret.orderId}</bdi></h3>
            <span className="supply-tag">{RETURN_STATUS_LABELS[ret.status] || 'وضعیت نامشخص'}</span>
          </div>
          <div className="supply-between merchant-meta">
            {ret.returnCode && <span>کد مرجوعی <bdi dir="ltr">{ret.returnCode}</bdi></span>}
            <span>{formatFaDate(ret.createdAt)}</span>
          </div>
          {ret.reason && <div className="supplier-notice"><strong>دلیل برگشت از طرف مشتری</strong>{ret.reason}</div>}
          {(ret.items || []).map((item: any) => {
            const { back, maxForForm, canRequest } = returnState(item);
            const secondary = !!openFormId || item !== next;
            const issue = returnIssue?.itemId === item.returnItemId && <p role="alert">{returnIssue?.message}</p>;
            const steps = back ? [
              { label: "درخواست ثبت شد", at: back.createdAt, done: true, icon: <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} /> },
              { label: back.status === "rejected" ? "انبار رد کرد" : "انبار بررسی کرد", at: back.reviewedAt, done: !!back.reviewedAt, icon: back.status === "rejected" ? <XCircle className="w-4 h-4" strokeWidth={1.5} /> : <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} /> },
              { label: "ارسال شد به سمت شما", at: back.shippedAt, done: !!back.shippedAt, icon: <Truck className="w-4 h-4" strokeWidth={1.5} /> },
              { label: "تحویل گرفتید", at: back.completedAt, done: !!back.completedAt, icon: <Package className="w-4 h-4" strokeWidth={1.5} /> },
            ] : [];
            return (
              <div key={item.returnItemId} className="supply-form supply-rule">
                <strong>{item.productTitle}{item.variantName && ' · ' + item.variantName}</strong>
                <div className="supply-between merchant-meta">
                  <span>{fa(item.quantity)} عدد مرجوعی</span>
                  <span>{QC_LABELS[item.qcStatus] || 'نتیجهٔ کیفیت نامشخص'}</span>
                </div>
                {back && (
                  <div className="supply-form">
                    <div className="supply-between">
                      <strong>{BACK_STATUS_LABELS[back.status] || 'وضعیت نامشخص'}</strong>
                      <span>{fa(back.quantity)} عدد درخواستی</span>
                    </div>
                    {back.trackingNumber && <p className="text-sm text-slate-700">کد رهگیری مرسوله برگشتی <bdi dir="ltr" className="font-bold">{back.trackingNumber}</bdi></p>}
                    {back.reviewReason && <p className="text-sm text-slate-700">توضیح انبار {back.reviewReason}</p>}
                    {back.status === 'requested' && <PanelAction secondary disabled={!!busyReason} title={busyReason}
                      pending={busyBackId === back.id} onClick={() => cancelBack(back, item.returnItemId)}>لغو درخواست</PanelAction>}
                    {back.status === 'shipped_back' && <PanelAction secondary={secondary} disabled={!!busyReason} title={busyReason}
                      pending={busyBackId === back.id} onClick={() => completeBack(back, item.returnItemId)}>کالا را تحویل گرفتم</PanelAction>}
                    <details open className="supply-detail">
                      <summary>مراحل بازپس‌گیری</summary>
                      <ol className="space-y-2">
                        {steps.map(step => <li key={step.label} className="flex flex-wrap items-center gap-x-2 text-sm text-slate-700"><span aria-hidden="true">{step.icon}</span><span>{step.label}</span><span className="text-slate-600">{step.done ? formatFaDate(step.at) : back.status === 'rejected' || back.status === 'cancelled' ? '—' : 'در انتظار'}</span></li>)}
                      </ol>
                    </details>
                  </div>
                )}
                {!back && !item.receivedAt && (<p className="text-sm text-slate-600">پس از رسیدن کالا به انبار می‌توانی درخواست بازپس‌گیری بدهی.</p>)}
                {canRequest && openFormId === item.returnItemId ? (
                  <form onSubmit={event => submitBack(event, item, maxForForm)} className="supply-form">
                    <label className="supply-field">تعداد (حداکثر {fa(maxForForm)})
                      <GroupedInput autoFocus required disabled={submitting} title={busyReason} value={formQty} onValueChange={setFormQty} />
                    </label>
                    <label className="supply-field">دلیل بازپس‌گیری
                      <input required disabled={submitting} title={busyReason} value={formReason} onChange={event => setFormReason(event.target.value)} placeholder="مثلاً بررسی کیفیت کالا" />
                    </label>
                    <p className="merchant-meta">هزینهٔ ارسال را جدا از کیف پول می‌پردازی.</p>
                    {issue}
                    <div className="merchant-line">
                      <PanelAction type="submit" pending={submitting} disabled={!!busyReason} title={busyReason}>ثبت درخواست عودت</PanelAction>
                      <PanelAction secondary disabled={submitting} title={busyReason} onClick={() => { setOpenFormId(""); setReturnIssue(null); setFormQty(""); setFormReason(""); }}>انصراف</PanelAction>
                    </div>
                  </form>
                ) : (
                  <>
                    {issue}
                    {canRequest && (
                      <PanelAction secondary={secondary} disabled={!!busyReason} title={busyReason}
                        onClick={() => { setOpenFormId(item.returnItemId); setReturnIssue(null); setFormQty(String(maxForForm)); setFormReason(""); }}>
                        <RotateCcw aria-hidden size={16} />
                        {back ? 'درخواست دوباره بازپس‌گیری' : 'درخواست بازپس‌گیری کالا'}
                      </PanelAction>
                    )}
                  </>
                )}
              </div>
            );
          })}
          <ContextSupportButton role="supplier" kind="return" referenceId={ret.returnId}
            className={'merchant-button justify-center ' + (next || !!openFormId ? 'merchant-secondary' : 'merchant-primary')} />
          </div>
          <div className="merchant-stack">
          <section className="supplier-card supply-form">
            <h3>روند رسیدگی</h3>
            <div className="supply-between"><span>ثبت درخواست مشتری</span>{formatFaDate(ret.createdAt)}</div>
            <div className="supply-between"><span>وضعیت فعلی</span><strong>{RETURN_STATUS_LABELS[ret.status] || 'وضعیت نامشخص'}</strong></div>
            <div className="supply-between"><span>اقلام دریافت‌شده در انبار</span>
              <strong>{fa((ret.items || []).filter((item: any) => item.receivedAt).length)} از {fa(ret.items?.length ?? 0)}</strong>
            </div>
          </section>
          <details open className="supply-detail supplier-card">
            <summary className={detailSummaryClass}>مقصد و هزینهٔ مرجوعی</summary>
            <div className="space-y-2 pb-2">

              {(ret.destinationName || ret.warehouseName) && (<p className="text-slate-600">انبار مقصد: <b>{ret.destinationName || ret.warehouseName}</b>{ret.destinationType === "supplier" ? " (انبار تأمین‌کننده)" : ret.destinationType === "central" ? " (انبار مرکزی)" : ""}{ret.warehouseCity ? ` — ${ret.warehouseCity}` : ""}</p>)}
              {ret.returnShippingBearer ? (ret.returnShippingBearer === "supplier" ? (<p className="rounded-lg bg-amber-50 p-2 text-amber-800">هزینه مرجوعی به عهده شماست{ret.returnShippingAmount != null ? `: ${formatPrice(ret.returnShippingAmount)} تومان` : ""} — پس از تأیید انبار به کیف پول مشتری واریز می‌شود.</p>) : ret.returnShippingBearer === "mixed" ? (<p className="rounded-lg bg-brand-soft p-2 text-brand-deep">بخشی از هزینه مرجوعی به عهده شماست و بخشی به عهده مشتری است{ret.returnShippingAmount != null ? ` (مجموع هزینه مرجوعی: ${formatPrice(ret.returnShippingAmount)} تومان)` : ""}.</p>) : (<p className="rounded-lg bg-slate-50 p-2 text-slate-600">هزینه مرجوعی به عهده مشتری است{ret.returnShippingAmount != null ? ` (${formatPrice(ret.returnShippingAmount)} تومان)` : ""}.</p>)) : (<p className="rounded-lg bg-slate-50 p-2 text-slate-600">انبار هنوز هزینهٔ مرجوعی را تعیین نکرده است.</p>)}
              {(chargesByReturn.get(ret.returnId) || []).map((ch: any) => (<p key={ch.id} className="rounded-lg border border-amber-100 bg-white p-2 text-xs leading-6 text-slate-700"><span className="font-bold">توضیح تسویه ({ch.bearer === "supplier" ? "به عهده شما" : "به عهده مشتری"}، {formatPrice(ch.amount)} تومان): </span>{ch.reason}</p>))}
            </div>
          </details>
          </div>
        </section>
      ))}
    </div>
  );
};


const WAREHOUSE_EMPTY_FORM = { name: "", provinceName: "", cityName: "", address: "", postalCode: "", phone: "", tapinShopId: "", tapinToken: "" };
export type WarehouseForm = typeof WAREHOUSE_EMPTY_FORM;
// Pure helpers for the ProvinceCityPicker wiring, so the rules are
// unit-testable in the tsx --test + renderToStaticMarkup harness (no DOM):
// a province picked from the dataset list clears a stale city, a free-text
// province keeps it; edit mode copies the saved Persian name strings into
// the form and the picker resolves them by name (matchedProvince/matchedCity).
export const warehouseFormFromItem = (w: any): WarehouseForm => ({ name: w.name, provinceName: w.provinceName, cityName: w.cityName, address: w.address || "", postalCode: w.postalCode || "", phone: w.phone || "", tapinShopId: w.tapinShopId || "", tapinToken: "" });
export const applyWarehouseProvinceChange = (form: WarehouseForm, value: string, fromList: boolean): WarehouseForm => fromList ? { ...form, provinceName: value, cityName: "" } : { ...form, provinceName: value };
export const SupplierMyWarehousesTab: React.FC<{ onShipping?: () => void }> = ({ onShipping }) => {
  const [directStatus, setDirectStatus] = useState('');
  const canCheckShipping = Boolean(onShipping);
  useEffect(() => {
    if (!canCheckShipping) return;
    let current = true;
    void supplierApi.getShippingMethods().then(rows => {
      if (current) setDirectStatus(rows.find(row => row.method === 'direct')?.status ?? 'disabled');
    }, () => { if (current) setDirectStatus('unknown'); });
    return () => { current = false; };
  }, [canCheckShipping]);
  const { success, error } = useToast();
  const [items, setItems] = useState<SupplierWarehouseOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierWarehouseOption | null>(null);
  const [form, setForm] = useState(WAREHOUSE_EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const load = async () => {
    setLoading(true);
    setLoadError("");
    try {
      setItems(await supplierApi.getMyWarehouses());
    } catch (cause: unknown) {
      setLoadError(cause instanceof Error ? cause.message : "دریافت اطلاعات انجام نشد.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const openCreate = () => {
    setEditing(null);
    setForm(WAREHOUSE_EMPTY_FORM);
    setFormOpen(true);
  };
  const openEdit = (w: SupplierWarehouseOption) => {
    setEditing(w);
    setForm(warehouseFormFromItem(w));
    setFormOpen(true);
  };
  const keepToken = editing?.tapinConnected && editing.tapinShopId === form.tapinShopId.trim()
    && form.cityName === editing.cityName && form.provinceName === editing.provinceName;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (![form.name, form.provinceName, form.cityName, form.address, form.tapinShopId].every(value => value.trim())) {
      error("نام، استان، شهر، نشانی و شناسهٔ فروشگاه تاپین را وارد کنید.");
      return;
    }
    if (!/^[0-9]{10}$/.test(form.postalCode)) { error("کد پستی باید دقیقاً ۱۰ رقم باشد."); return; }
    if (!/^0[0-9]{10}$/.test(form.phone)) { error("تلفن را با صفر و پیش‌شماره وارد کنید."); return; }
    if (!keepToken && !form.tapinToken.trim()) { error("توکن تاپین این انبار را وارد کنید."); return; }
    setSaving(true);
    try {
      const saved = editing ? await supplierApi.updateMyWarehouse(editing.id, form) : await supplierApi.createMyWarehouse(form);
      if (!saved?.tapinConnected || !saved.id || (editing && saved.id !== editing.id)) {
        throw new Error("ثبت اتصال تاپین این انبار تأیید نشد. اطلاعات را بررسی کنید.");
      }
      success(editing ? "انبار ویرایش شد." : "انبار ثبت شد.");
      resetLookup(); setFormOpen(false);
      setEditing(null);
      setForm(WAREHOUSE_EMPTY_FORM);
      await load();
    } catch (cause: unknown) {
      error(cause instanceof Error ? cause.message : "ذخیره انجام نشد.");
    } finally {
      setSaving(false);
    }
  };
  const [lookup, setLookup] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const normalized = (text: string) => toLatinDigits(text).replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim().toLowerCase();
  const matching = items.filter(w => (!missingOnly || !w.tapinConnected) &&
    normalized([w.name, w.provinceName, w.cityName, w.address, w.postalCode].join(' ')).includes(normalized(lookup)));
  const resetLookup = () => { setLookup(''); setMissingOnly(false); };
  return (
    <div className="merchant-stack">
      <SupplierSectionHeading title="انبارهای من" description="برای هر انبار، فروشگاه تاپین همان مبدأ را معرفی کنید. هزینهٔ ارسال با حساب همان انبار محاسبه می‌شود. با تغییر شهر یا شناسهٔ فروشگاه، توکن را دوباره وارد کنید."
        status={!loading && !loadError && items.length > 0 && fa(items.length) + ' انبار ثبت‌شده'}
        action={!formOpen && (loading || (items.length > 0 && !loadError)) && <PanelAction pending={loading} onClick={openCreate}><Plus aria-hidden size={16} />ثبت انبار جدید</PanelAction>} />
      <SupplierResourceState loading={loading} error={loadError} retry={load} />
      {onShipping && directStatus && directStatus !== 'enabled' && !formOpen && items.some(item => item.tapinConnected) &&
        <div className="supply-between supplier-notice">
          <span role="status">{directStatus === 'requested' ? 'ارسال مستقیم در انتظار تأیید مدیر است. تا آن زمان کالاهای این انبار قابل ارسال نیستند.'
            : directStatus === 'unknown' ? 'وضعیت ارسال مستقیم دریافت نشد.' : 'برای ارسال از انبار خودتان، درخواست فعال‌سازی ارسال مستقیم بدهید.'}</span>
          <PanelAction secondary onClick={onShipping}>بررسی روش ارسال</PanelAction>
        </div>}
      {items.length === 0 && !loading && !loadError && !formOpen && <SupplierEmptyState title="هنوز انباری ثبت نکرده‌ای."
        description="برای ارسال مستقیم، نشانی انبار و اتصال تاپین آن را ثبت کنید."
        action={<PanelAction onClick={openCreate}><Plus aria-hidden size={16} />ثبت انبار جدید</PanelAction>} />}
      {formOpen && (
        <form onSubmit={submit} className="merchant-sheet supply-form">
          <h3>{editing ? "ویرایش انبار" : "ثبت انبار جدید"}</h3>
          <fieldset disabled={saving} className="supply-form">
          <label className="supply-field">نام انبار<input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثلاً کارخانه کرج" className={serviceFieldClass} /></label>
          <div className="supply-pair">
            <ProvinceCityPicker required labelClassName="supply-field"
              province={form.provinceName}
              city={form.cityName}
              onProvinceChange={(value, fromList) => setForm((f) => applyWarehouseProvinceChange(f, value, fromList))}
              onCityChange={(value) => setForm((f) => ({ ...f, cityName: value }))}
              inputClassName={serviceFieldClass}
              provinceId="supplier-warehouse-province"
              cityId="supplier-warehouse-city"
            />
          </div>
          <label className="supply-field">نشانی کامل
            <input required value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} />
          </label>
          <div className="supply-pair">
            <label className="supply-field">کد پستی (۱۰ رقم)
              <input required value={faText(form.postalCode)} onChange={e => setForm({ ...form, postalCode: inputDigits(e.target.value) })}
                inputMode="numeric" dir="ltr" maxLength={10} />
            </label>
            <label className="supply-field">تلفن با پیش‌شماره (۱۱ رقم)
              <input required value={faText(form.phone)} onChange={e => setForm({ ...form, phone: inputDigits(e.target.value) })}
                type="tel" dir="ltr" maxLength={11} />
            </label>
          </div>
          <div className="supply-rule">
            <SupplierSectionHeading title="تاپین این انبار"
              help="در پنل تاپین از بخش یکپارچه‌سازی و مدیریت توکن، شناسه و توکن فروشگاه همین نشانی را بردارید. هنگام ذخیره، دسترسی بررسی می‌شود."
              action={<a className="merchant-link" target="_blank" rel="noopener noreferrer" href="https://docs.tapin.ir/GetToken/">راهنمای دریافت توکن</a>} />
            <div className="supply-pair">
              <label className="supply-field">شناسهٔ فروشگاه تاپین
                <input required dir="ltr" autoComplete="off" value={form.tapinShopId}
                  onChange={e => setForm({ ...form, tapinShopId: inputDigits(e.target.value) })} />
              </label>
              <label className="supply-field">توکن تاپین
                <input required={!keepToken} dir="ltr" type="password" autoComplete="new-password" value={form.tapinToken}
                  onChange={e => setForm({ ...form, tapinToken: e.target.value })} />
                {keepToken && <span className="merchant-meta">برای حفظ توکن ثبت‌شده، این فیلد را خالی بگذارید.</span>}
              </label>
            </div>
          </div>
          </fieldset>
          <div className="merchant-line">
            <PanelAction type="submit" pending={saving}>بررسی و ذخیرهٔ انبار</PanelAction>
            <PanelAction secondary disabled={saving} title={saving ? 'در حال ذخیرهٔ انبار…' : undefined}
              onClick={() => { resetLookup(); setFormOpen(false); setEditing(null); setForm(WAREHOUSE_EMPTY_FORM); }}>انصراف</PanelAction>
          </div>
        </form>
      )}
      {!loading && !loadError && !formOpen && items.length > 0 && <>
        <div className="pickup-tools">
          <input type="search" className="supply-input" aria-label="جست‌وجوی انبار" placeholder="نام انبار، شهر یا کد پستی"
            value={lookup} onChange={e => setLookup(e.target.value)} />
          <label><input type="checkbox" checked={missingOnly} onChange={e => setMissingOnly(e.target.checked)} />
            بدون اتصال تاپین ({fa(items.filter(w => !w.tapinConnected).length)})</label>
        </div>
        {!matching.length ? <SupplierEmptyState title="انباری با این مشخصات پیدا نشد." description="نام یا شهر دیگری را جست‌وجو کنید."
          action={<PanelAction secondary onClick={resetLookup}>پاک کردن فیلترها</PanelAction>} /> :
        <div className="pickup-register">
          <div className="register-head" aria-hidden="true"><span>انبار</span><span>نشانی و تماس</span><span>تاپین</span><span>عملیات</span></div>
          <ul className="supply-rows">
            {matching.map(w => <li key={w.id}>
              <div><h3>{w.name}</h3><span className="merchant-meta">{w.isActive ? 'فعال' : 'غیرفعال (مدیر)'}{w.isDefault && ' · پیش‌فرض'}</span></div>
              <div>
                <p>{[w.provinceName, w.cityName, w.address].filter(Boolean).join('، ')}</p>
                <div className="merchant-line merchant-meta">
                  {w.postalCode && <span>کد پستی <bdi dir="ltr">{faText(w.postalCode)}</bdi></span>}
                  {w.phone && <span>تلفن <bdi dir="ltr">{faText(w.phone)}</bdi></span>}
                </div>
              </div>
              <div><span className="supply-tag" data-stage={w.tapinConnected ? 'connected' : 'missing'}>
                {w.tapinConnected ? 'تاپین ثبت شده' : 'تاپین ثبت نشده'}</span>
                {w.tapinConnected && <p className="merchant-meta">شناسهٔ فروشگاه تاپین · <bdi>{w.tapinShopId}</bdi></p>}</div>
              <PanelAction secondary onClick={() => openEdit(w)} aria-label={'ویرایش انبار ' + w.name}>
                <Pencil aria-hidden size={16} strokeWidth={1.5} />{w.tapinConnected ? 'ویرایش' : 'تکمیل اطلاعات'}
              </PanelAction>
            </li>)}
          </ul>
        </div>}
      </>}
    </div>
  );
};

const SHIPPING_METHOD_META: Record<string, { title: string; description: string }> = {
  direct: { title: 'ارسال مستقیم', description: 'کالا نزد شما می‌ماند. بسته‌بندی و ارسال با شماست.' },
  warehouse: { title: 'ارسال از انبار مرکزی', description: 'کالا را به انبار سلرشو می‌فرستید. سلرشو سفارش مشتری را ارسال می‌کند.' },
};
const SHIPPING_METHOD_ORDER = ['direct', 'warehouse'];
const SHIPPING_STATUS_META: Record<string, string> = {
  enabled: 'فعال', requested: 'در انتظار تأیید', disabled: 'غیرفعال',
};

// Tapin connection card (gaps 1-3) — rendered at the bottom of the
// shipping-methods tab, where live renders its Tapin block (wn).
// The supplier creates their own Tapin account, then pastes the shop
// id + API token from the Tapin panel (یکپارچه‌سازی ← مدیریت توکن).
// The token is write-only: it is never displayed, and the backend
// never returns it.
const TAPIN_SIGNUP_URL = "https://my.tapin.ir/authentication/login?utm_source=selersho&utm_medium=supplier_panel&utm_campaign=tapin_signup";

export const SupplierTapinCard: React.FC<{ primary?: boolean }> = ({ primary = true }) => {
  const { success, error } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [configured, setConfigured] = useState(false);
  const [savedShopId, setSavedShopId] = useState("");
  const [inputShopId, setInputShopId] = useState("");
  const [inputToken, setInputToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [testService, setTestService] = useState<TapinProbeService>('tipax');
  const [testResult, setTestResult] = useState<TapinCheck | null>(null);
  // E6: passive freshness signal — the last manual test, not an auto-test.
  const [lastTestedAt, setLastTestedAt] = useState<Date | null>(null);
  const testAbortRef = useRef<AbortController | null>(null);
  const testTimedOutRef = useRef(false);
  const hasPendingChanges = inputShopId.trim() !== savedShopId || !!inputToken.trim();
  const displayedResult = hasPendingChanges ? null : testResult;
  const testPassed = displayedResult?.kind === 'active' || displayedResult?.kind === 'verified';

  const load = () => {
    setLoading(true);
    setLoadError('');
    supplierApi.getTapinSettings()
      .then((res) => {
        setConfigured(!!res.tapinConnected);
        setSavedShopId(res.tapinShopId || "");
        setInputShopId(res.tapinShopId || "");
      })
      .catch((cause: unknown) => { setLoadError(cause instanceof Error ? cause.message : 'تنظیمات تاپین دریافت نشد.'); })
      .finally(() => { setLoading(false); });
  };
  useEffect(() => { load(); }, []);
  useEffect(() => () => { testAbortRef.current?.abort(); }, []);

  const save = async () => {
    if (!inputShopId.trim()) { error("شناسه فروشگاه تاپین را وارد کن."); return; }
    if (!configured && !inputToken.trim()) { error("توکن تاپین را وارد کن."); return; }
    setSaving(true);
    try {
      const res = await supplierApi.updateTapinSettings({
        shopId: inputShopId.trim(),
        token: inputToken.trim() ? inputToken.trim() : undefined,
      });
      if (!res?.tapinConnected) throw new Error("ذخیرهٔ تنظیمات تاپین تأیید نشد.");
      setConfigured(true);
      setSavedShopId(res.tapinShopId || "");
      setInputShopId(res.tapinShopId || "");
      setInputToken("");
      setTestResult(null);
      setLastTestedAt(null);
      success("تنظیمات تاپین ذخیره شد. حالا می‌توانی اتصال را تست کنی.");
    } catch (err: any) {
      error(err?.message || "ذخیره اتصال تاپین انجام نشد.");
    } finally {
      setSaving(false);
    }
  };

  // The test button doubles as cancel while the selected service is checked.
  const test = async () => {
    if (testing) { testAbortRef.current?.abort(); return; }
    if (!configured || hasPendingChanges) return;
    const controller = new AbortController();
    testAbortRef.current = controller;
    testTimedOutRef.current = false;
    setTesting(true);
    setTestResult(null);
    const timer = setTimeout(() => { testTimedOutRef.current = true; controller.abort(); }, 15000);
    try {
      const res = await supplierApi.testTapinConnection(controller.signal, testService);
      setTestResult(readTapinCheck(res, testService));
    } catch (err: any) {
      if (testTimedOutRef.current) {
        setTestResult({ kind: "error", message: "تست طول کشید، دوباره تلاش کن." });
      } else if (controller.signal.aborted) {
        setTestResult({ kind: "error", message: "تست لغو شد." });
      } else {
        setTestResult({ kind: "error", message: err?.message || "برقراری ارتباط با تاپین ممکن نشد." });
      }
    } finally {
      clearTimeout(timer);
      testAbortRef.current = null;
      setTesting(false);
      setLastTestedAt(new Date());
    }
  };

  // E6: no auto-test on mount — the connection status comes from the
  // stored tapinConnected flag; testing is an explicit user action.

  const disconnect = async () => {
    setDisconnecting(true);
    try {
      await supplierApi.deleteTapinSettings();
      setConfigured(false);
      setSavedShopId("");
      setInputShopId("");
      setInputToken("");
      setTestResult(null);
      setLastTestedAt(null);
      success("اتصال تاپین قطع شد.");
    } catch (err: any) {
      error(err?.message || "قطع اتصال تاپین انجام نشد.");
    } finally {
      setDisconnecting(false);
    }
  };

  const busyReason = saving ? 'در حال ذخیرهٔ تنظیمات…' : disconnecting ? 'در حال قطع اتصال…' : testing ? 'در حال بررسی اتصال…' : undefined;
  const status = !configured ? 'تنظیم نشده' : testing ? 'در حال بررسی اتصال'
    : hasPendingChanges ? 'تغییرات ذخیره نشده' : testPassed
      ? displayedResult?.kind === 'verified' ? 'توکن پست تأیید شد' : 'تیپاکس فعال'
      : displayedResult?.kind === 'inactive' ? 'سرویس تیپاکس غیرفعال'
        : displayedResult?.kind === 'invalid' ? testService === 'post' ? 'دسترسی پست تأیید نشد' : 'اتصال نامعتبر'
          : 'تنظیم‌شده، نیاز به تست';
  return (
    <section className="supply-form supply-rule">
      <SupplierSectionHeading title="اتصال تاپین برای مرسوله‌های قدیمی"
        help="این حساب برای پیگیری مرسوله‌های قبلی است. برای محاسبهٔ هزینه و ثبت مرسولهٔ جدید، به «انبارهای من» بروید و تاپین همان انبار را تنظیم کنید."
        action={!loading && !loadError && <span className="supply-tag">{status}</span>} />
      {loading && <><p role="status" className="sr-only">در حال بارگذاری…</p><PanelLoading label="دریافت تنظیمات اتصال" rows={2} /></>}
      {!loading && loadError && <PanelIssue retry={load}>{loadError}</PanelIssue>}
      {!loading && !loadError && (
        <form onSubmit={event => { event.preventDefault(); if (!saving) void save(); }} className="supply-form">
          {(!configured || displayedResult?.kind === 'invalid') && <div className="merchant-line">
            <a href="https://docs.tapin.ir/GetToken/" target="_blank" rel="noopener noreferrer" className="merchant-link">راهنمای دریافت توکن</a>
            <a href={TAPIN_SIGNUP_URL} target="_blank" rel="noopener noreferrer" className="merchant-link">ثبت‌نام در تاپین</a>
          </div>}
          <div className="supply-pair">
            <label htmlFor="supplier-tapin-shop" className="supply-field">شناسهٔ فروشگاه تاپین
              <input id="supplier-tapin-shop" type="text" required disabled={!!busyReason} title={busyReason}
                value={inputShopId} onChange={event => setInputShopId(inputDigits(event.target.value))} dir="ltr" />
            </label>
            <label htmlFor="supplier-tapin-token" className="supply-field">توکن تاپین
              <input id="supplier-tapin-token" type="password" required={!configured} disabled={!!busyReason} title={busyReason}
                aria-describedby={configured ? 'supplier-tapin-token-help' : undefined}
                value={inputToken} onChange={event => setInputToken(event.target.value)} dir="ltr" autoComplete="off" />
              {configured && <span id="supplier-tapin-token-help" className="merchant-meta">برای نگه‌داشتن توکن فعلی، این بخش را خالی بگذار.</span>}
            </label>
          </div>
          <div className="merchant-line">
            <PanelAction type="submit" pending={saving} disabled={!!busyReason} title={busyReason}
              secondary={!primary || (configured && !hasPendingChanges)}>ذخیره تنظیمات تاپین</PanelAction>
            {configured && <PanelAction secondary disabled={!!busyReason} pending={disconnecting} title={busyReason}
              onClick={() => void disconnect()}>قطع اتصال</PanelAction>}
          </div>
          {configured && <>
            <div className="supply-filters">
              <label htmlFor="supplier-tapin-test-service" className="supply-field">نوع بررسی تاپین
                <select id="supplier-tapin-test-service" value={testService} disabled={!!busyReason} title={busyReason}
                  onChange={event => {
                    setTestService(event.target.value === 'post' ? 'post' : 'tipax');
                    setTestResult(null);
                    setLastTestedAt(null);
                  }}>
                  <option value="tipax">سرویس تیپاکس</option>
                  <option value="post">توکن پست</option>
                </select>
              </label>
              <PanelAction secondary={!primary || hasPendingChanges} className="supply-check"
                disabled={saving || disconnecting || hasPendingChanges}
                title={hasPendingChanges ? 'تنظیمات جدید را ذخیره کن.' : busyReason} onClick={() => void test()}>
                {testing ? 'لغو تست اتصال' : 'تست اتصال'}
              </PanelAction>
            </div>
            {hasPendingChanges && <p className="merchant-meta">برای آزمایش شناسه یا توکن جدید، ابتدا تنظیمات را ذخیره کن.</p>}
            {displayedResult && <p role="status" className="merchant-meta">
              {displayedResult.message}{testService === 'tipax' && !testPassed && ' در سفارش‌ها می‌توانی کد رهگیری را دستی ثبت کنی.'}
            </p>}
            {!hasPendingChanges && !testing && lastTestedAt && <p className="merchant-meta">آخرین تست <bdi>{lastTestedAt.toLocaleString('fa-IR')}</bdi></p>}
          </>}
        </form>
      )}
    </section>
  );
};

export const SupplierShippingMethodsTab: React.FC<{ onWarehouses?: () => void }> = ({ onWarehouses }) => {
  const { supplierSession } = useStore();
  const [methods, setMethods] = useState<{method: string; status: string}[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selection, setSelection] = useState('');
  const [pendingMethod, setPendingMethod] = useState('');
  const [message, setMessage] = useState('');
  const attempt = useRef(0);
  const lock = useRef(false);
  const load = async (requested?: string) => {
    const id = ++attempt.current;
    setLoading(true);
    setLoadError('');
    setMessage('');
    try {
      const rows = await supplierApi.getShippingMethods();
      if (id !== attempt.current) return;
      setMethods(rows);
      if (requested && !rows.some(row => row.method === requested && ['requested', 'enabled'].includes(row.status))) {
        setMessage('درخواست در فهرست ثبت نشده است. وضعیت روش ارسال را بررسی و دوباره تلاش کن.');
      }
    } catch {
      if (id === attempt.current) setLoadError(requested ? 'ثبت درخواست قابل تأیید نیست. وضعیت را دوباره دریافت کن.' : 'وضعیت روش‌ها دریافت نشد.');
    } finally {
      if (id === attempt.current) setLoading(false);
    }
  };
  useEffect(() => { void load(); return () => { attempt.current++; }; }, []);
  const request = async (method: string) => {
    if (lock.current) return;
    lock.current = true;
    setPendingMethod(method);
    setMessage('');
    try {
      // Read back the persisted state even if the response was lost after commit.
      await supplierApi.requestShippingMethod(method).catch(() => undefined);
      await load(method);
    } finally {
      lock.current = false;
      setPendingMethod('');
    }
  };
  const statusOf = (method: string) => methods.find(row => row.method === method)?.status ?? 'disabled';
  const actions = SHIPPING_METHOD_ORDER.filter(method => statusOf(method) === 'disabled');
  const direct = statusOf('direct') === 'enabled';
  const warehouse = statusOf('warehouse') === 'enabled';
  const route = direct && warehouse ? 'طبق روش انتخابی هر کالا' : direct ? 'ارسال مستقیم از انبار شما'
    : warehouse ? 'ارسال از انبار مرکزی' : 'هنوز روشی فعال نیست. مسیر پیش‌فرض انبار مرکزی است.';
  const selected = actions.includes(selection) ? selection : '';
  return (
    <div className="merchant-stack shipping-methods">
      <section className="supply-form">
        <SupplierSectionHeading title="روش ارسال"
          help="اگر فقط ارسال مستقیم فعال باشد، همهٔ سفارش‌ها را خودت می‌فرستی. اگر هر دو روش فعال باشند، کالایی که فقط در انبار شما موجود است مستقیم ارسال می‌شود. در بقیهٔ موارد تنظیم کالا ملاک است. تا پیش از فعال شدن ارسال مستقیم، مسیر پیش‌فرض انبار مرکزی است. تغییر روش روی سفارش‌های قبلی اثری ندارد." />
        <SupplierResourceState loading={loading} error={loadError} retry={() => void load()} rows={2} />
        {!loading && !loadError && <>
          <div className="supply-between method-route">
            <strong>{route}</strong>
            <button type="button" disabled={!!pendingMethod} title={pendingMethod ? 'در حال ثبت درخواست' : undefined} onClick={() => void load()}>به‌روزرسانی</button>
          </div>
          {message && <p role="alert">{message}</p>}
          <h3>چه کسی سفارش را ارسال می‌کند؟</h3>
          <ul className="supplier-methods">
            {SHIPPING_METHOD_ORDER.map(method => {
              const meta = SHIPPING_METHOD_META[method];
              const status = statusOf(method);
              return <li key={method} data-selected={selected === method || status === 'enabled'}>
                <label>
                  {status === 'disabled' && <input type="radio" name="supplier-method" checked={selected === method}
                    disabled={!!pendingMethod} onChange={() => setSelection(method)} />}
                  <span>
                    <strong>{method === 'direct' ? 'خودم ارسال می‌کنم' : 'سلرشو ارسال می‌کند'}</strong>
                    <span className="supply-tag" role="status">{SHIPPING_STATUS_META[status] || 'وضعیت نامشخص'}</span>
                    <span className="merchant-meta">{meta.description}</span>
                  </span>
                  <ShippingIllustration kind={method === 'warehouse' ? 'warehouse' : 'direct'} />
                </label>
              </li>;
            })}
          </ul>
          <details className="supply-detail">
            <summary>مقایسه هزینه‌ها و مسئولیت‌ها</summary>
            <p>برای ارسال مستقیم، هزینهٔ بسته‌بندی و حمل هر سفارش را بررسی کنید. برای انبار مرکزی، هزینهٔ ارسال محموله و انبارداری را هم در نظر بگیرید. مبالغ طبق شرایط همکاری شما تعیین می‌شوند.</p>
          </details>
          {!!actions.length && <PanelAction className="supplier-activate" pending={!!pendingMethod}
            reason={selected ? undefined : 'ابتدا روش دلخواه را انتخاب کنید.'}
            onClick={() => { if (selected) void request(selected); }}>
            {selected ? 'درخواست فعال‌سازی ' + SHIPPING_METHOD_META[selected].title : 'درخواست فعال‌سازی'}
          </PanelAction>}
          {selected && <p className="merchant-meta">پس از تأیید، روش جدید برای سفارش‌های بعدی فعال می‌شود.</p>}
        </>}
      </section>
      {onWarehouses && <div className="supply-between pickup-link">
        <h3>قدم بعدی</h3>
        <p>برای ارسال مستقیم، نشانی محل ارسال و اتصال تاپین هر انبار را بررسی کنید.</p>
        <PanelAction secondary={actions.length > 0} onClick={onWarehouses}>تنظیم تاپین هر انبار</PanelAction>
      </div>}
      {supplierSession?.permissions?.includes('supplier.manage') && <details className="supply-fold">
        <summary>حساب قدیمی تاپین</summary>
        <SupplierTapinCard primary={!onWarehouses && !actions.length} />
      </details>}
      <SupplierSLACard />
    </div>
  );
};

// The demand-insight tab lives in its own file; re-exported here so
// SupplierDashboardView keeps importing it from this module unchanged.
export { SupplierDemandInsightTab } from './SupplierDemandInsightTab';

export const SupplierContractTab: React.FC = () => {
  const { supplierSession, platformSettings } = useStore();
  const text = platformSettings.contracts?.supplierContractText?.trim() || '';
  const version = platformSettings.contracts?.supplierContractVersion || 0;
  const signed = supplierSession?.signedContractVersion;
  const available = isUsableContract({ version, text });
  return <section className="merchant-stack">
    <SupplierSectionHeading title="قرارداد تأمین و توزیع"
      status={available && 'نسخهٔ ' + fa(version)}
      description="اینجا می‌توانی وضعیت امضا و متن نسخهٔ فعلی قرارداد را مرور کنی." />
    {typeof signed === 'number' && signed > 0 && <p className="merchant-meta">
      {!available ? <>نسخهٔ {fa(signed)} را قبلاً امضا کرده‌ای.</> : signed >= version
        ? <>قرارداد به‌روز است. نسخهٔ {fa(signed)} را امضا کرده‌ای.</>
        : <>نسخهٔ {fa(signed)} را امضا کرده‌ای. برای ادامهٔ کار باید نسخهٔ جدید را تأیید کنی.</>}
    </p>}
    {available ? <div className="merchant-sheet supply-contract">
      <div className="supply-between">
        <h3 id="supplier-contract-text">متن قرارداد</h3>
        <PanelAction secondary onClick={() => window.print()}>چاپ قرارداد</PanelAction>
      </div>
      <p className="whitespace-pre-line">{text}</p>
    </div> : <PanelIssue retry={() => window.location.reload()}>متن تأییدشدهٔ قرارداد فعلاً در دسترس نیست.</PanelIssue>}
  </section>;
};
