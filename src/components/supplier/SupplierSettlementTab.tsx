import { ChevronDown } from 'lucide-react';
import { Metric, PanelAction, PanelIssue, PanelTitle, fa, faText } from '../common/MerchantUI';
import React, { useRef, useState } from 'react';
import { ApiError } from '../../services/apiClient';
import { supplierApi } from '../../services/supplierApi';
import { supplierSettlementApi } from '../../services/supplierSettlementApi';
import { useToast } from '../../context/ToastContext';
import { useSupplierResource } from './useSupplierResource';
import { SupplierResourceState } from './SupplierPanel';
import { AccountStatement } from '../common/AccountStatement';
import { latinDigits, SupplierSettlementAccounts } from './SupplierSettlementAccounts';

// Live settlement tab (on): supplier balance, manual bank-transfer
// withdrawal requests, storage-fee charges (separate endpoint), payout
// history. The backend computes the balance on read: earned (orders paid
// AND delivered) - reserved (payout requests still pending review)
// - paid - return charges - storage fees = available. Supplier money has NO
// return-window hold; it becomes withdrawable once the order is delivered.
function parseSupplierSettlementAmount(raw: string): number {
  const text = latinDigits(raw.trim());
  if (!/^(?:\d+|\d{1,3}(?:[٬, ]\d{3})+)$/.test(text)) return NaN;
  return Number(text.replace(/[٬, ]/g, ''));
}

const statusLabel = (status: string): string => {
  switch (status) {
    case 'pending': return 'در انتظار بررسی';
    case 'approved': return 'تأیید شد — در انتظار واریز دستی';
    case 'transfer_confirmed': return 'واریز شد';
    case 'rejected': return 'رد شد';
    case 'processing': return 'در حال پردازش';
    case 'completed':
    case 'paid': return 'واریز شد';
    default: return status;
  }
};

export const SupplierSettlementTab: React.FC = () => {
  const [adding, setAdding] = useState(false);
  const { success } = useToast();
  const balance = useSupplierResource(supplierApi.getSettlementBalance);
  const accounts = useSupplierResource(supplierSettlementApi.listAccounts);
  const history = useSupplierResource(supplierApi.getSettlementHistory);
  const fees = useSupplierResource(supplierApi.getStorageFeeCharges);
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [statementRefresh, setStatementRefresh] = useState(0);
  const [amountError, setAmountError] = useState('');
  const [accountError, setAccountError] = useState('');
  const [withdrawalError, setWithdrawalError] = useState<{ message: string; outcomeUnknown: boolean } | null>(null);
  const savedAccounts = accounts.data ?? [];
  const selectedId = savedAccounts.some(account => account.id === accountId) ? accountId
    : savedAccounts.length === 1 ? savedAccounts[0].id : '';

  const selectAccount = (id: string) => {
    setAccountId(id);
    setAccountError('');
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || balance.loading || !balance.data || balance.error || accounts.loading || accounts.error) return;
    if (!selectedId) {
      setAccountError('یکی از حساب‌های بانکی را انتخاب کن.');
      const firstAccount = Array.from(event.currentTarget.elements).find(element => element instanceof HTMLInputElement && element.name === 'settlement-account');
      if (firstAccount instanceof HTMLInputElement) firstAccount.focus();
      return;
    }
    const value = parseSupplierSettlementAmount(amount);
    if (!Number.isSafeInteger(value) || value <= 0) {
      setAmountError('مبلغ برداشت را به‌صورت عدد صحیح و مثبت وارد کن.');
      (event.currentTarget.elements.namedItem('amount') as HTMLInputElement | null)?.focus();
      return;
    }
    submitting.current = true;
    setSaving(true);
    setWithdrawalError(null);
    try {
      await supplierSettlementApi.requestWithdrawal(value, selectedId);
      success('درخواست برداشتت ثبت شد؛ تیم مالی بررسی می‌کند.');
      setAmount('');
      setStatementRefresh(value => value + 1);
      await Promise.all([balance.reload(), history.reload()]);
    } catch (cause: unknown) {
      const outcomeUnknown = !(cause instanceof ApiError) || cause.status === 0 || cause.status === 408 || cause.status >= 500;
      setWithdrawalError({
        message: cause instanceof ApiError ? cause.message : 'نتیجهٔ ثبت درخواست برداشت مشخص نیست.',
        outcomeUnknown,
      });
      if (outcomeUnknown) void history.reload();
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const b = balance.data;
  const charges = fees.data?.charges ?? [];
  const breakdown = b ? [
    ['برداشت‌های تأییدشده و واریزشده', b.paid],
    ['هزینهٔ مرجوعی', b.returnCharges],
    ['مبلغ پایهٔ کالاهای مرجوعی بازپرداخت‌شده', b.returnClawbacks],
    ['تعدیل‌های مالی', b.adjustments],
    ['هزینه‌های انبارداری', b.storageFees],
  ] as const : [];
  const amounts = breakdown.filter(([, value]) => Number.isSafeInteger(value));
  const validBalance = b && !balance.error && Number.isSafeInteger(b.available);
  const balanceFailure = balance.error || (!balance.loading && !validBalance ? 'موجودی قابل برداشت دریافت نشد.' : '');
  return <div className="merchant-stack supply-money">
    <div className="supply-lead">
      <section className="merchant-sheet supply-balance">
        <PanelTitle title="موجودی حساب"
          help="درآمد قطعی، مبلغ پایهٔ سفارش‌های پرداخت‌شده پس از تحویل است. مبلغ درخواست‌های در انتظار بررسی از موجودی قابل برداشت کم می‌شود. تعدیل مثبت به موجودی اضافه و تعدیل منفی کسر می‌شود." />
        <SupplierResourceState loading={balance.loading} label="دریافت موجودی حساب" error={balanceFailure} retry={balance.reload} />
        {!balance.loading && validBalance && <>
          <dl>
            <Metric label="موجودی قابل برداشت" prominent value={b.available} />
            {Number.isSafeInteger(b.reserved) && <Metric label="برداشت در انتظار بررسی" value={b.reserved} />}
            {Number.isSafeInteger(b.earned) && <Metric label="درآمد قطعی" value={b.earned} />}
          </dl>
          {b.available <= 0 && <p className="merchant-meta">فعلاً موجودی قابل برداشت نداری. درخواست‌های قبلی را در سوابق برداشت ببین.</p>}
          {amounts.length > 0 && <details className="supply-fold">
            <summary>جزئیات موجودی <ChevronDown size={16} aria-hidden /></summary>
            <dl>{amounts.map(([label, value]) => <Metric key={label} label={String(label)} value={Number(value)} />)}</dl>
          </details>}
        </>}
      </section>
      <section className="merchant-stack supply-payout">
        <PanelTitle title="درخواست برداشت" help="نام صاحب حساب را مطابق اطلاعات بانک وارد کن. پس از تأیید درخواست، تیم مالی واریز بانکی را انجام می‌دهد و شمارهٔ پیگیری را در سوابق برداشت ثبت می‌کند." />
        <SupplierResourceState label="دریافت حساب‌های بانکی" rows={2} loading={accounts.loading && !accounts.data}
          error={accounts.error} retry={accounts.reload} />
        {accounts.data && !accounts.error && (
          <SupplierSettlementAccounts accounts={savedAccounts} selectedId={selectedId} onSelect={selectAccount}
            onAdded={id => { selectAccount(id); success('حساب بانکی ذخیره شد.'); void accounts.reload(); }}
            adding={adding} setAdding={setAdding} disabled={saving || accounts.loading} selectionError={accountError} />
        )}
        {!adding && savedAccounts.length > 0 && !accounts.error && validBalance && (
          <form id="supplier-settlement-withdrawal" onSubmit={submit} noValidate className="merchant-stack">
            <label>مبلغ برداشت (تومان)
              <input required disabled={saving} aria-busy={saving || undefined} type="text" inputMode="numeric" dir="ltr" name="amount" value={faText(amount)}
                onChange={event => { setAmount(event.target.value); setAmountError(''); }} aria-invalid={!!amountError}
                aria-describedby={amountError ? 'supplier-payout-amount-error' : undefined} placeholder="مبلغ برداشت"
                className="mt-1 w-full rounded-lg border bg-white" />
              {amountError && <span id="supplier-payout-amount-error" role="alert" className="block text-sm">{amountError}</span>}
            </label>
            {withdrawalError && <div role="alert" className="merchant-issue">
              <p>{withdrawalError.message}</p>
              {withdrawalError.outcomeUnknown && <p>سوابق برداشت را بررسی کن. اگر لازم شد دوباره درخواست بدهی، همان مبلغ و حساب بانکی را وارد کن.</p>}
            </div>}
            <PanelAction type="submit" pending={saving} reason={balance.loading || accounts.loading ? 'در حال بررسی موجودی و حساب مقصد…' : undefined}>
              ثبت درخواست برداشت
            </PanelAction>
          </form>
        )}
      </section>
    </div>
    <section aria-labelledby="supplier-settlement-history" className="merchant-stack">
      <h2 id="supplier-settlement-history">سوابق برداشت</h2>
      <SupplierResourceState label="دریافت سوابق برداشت" rows={2} loading={history.loading} error={history.error} retry={history.reload} />
      {!history.loading && !history.error && (!history.data?.length ? <div className="merchant-links">
        <p role="status" className="merchant-meta">هنوز درخواستی برای برداشت ثبت نشده است. نتیجهٔ درخواست‌ها را اینجا می‌بینی.</p>
        <button type="button" className="merchant-link" onClick={() => void history.reload()}>بررسی دوباره</button>
      </div> : <ul className="supply-ledger">
        {history.data.map(item => {
          const reference = item.transfer_reference || (item as typeof item & { transferReference?: string }).transferReference;
          return <li key={item.id}>
            <div className="merchant-links">
              <strong>{Number.isSafeInteger(item.amount) ? fa(item.amount) + ' تومان' : '—'}</strong>
              <span>{statusLabel(item.status)}</span>
            </div>
            <div className="merchant-links merchant-meta">
              {item.created_at && <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleDateString('fa-IR')}</time>}
              {item.shaba && <span>{item.account_holder && <>{item.account_holder} · </>}شبا <bdi dir="ltr">IR••••{faText(item.shaba.slice(-4))}</bdi></span>}
              {reference && <span>شمارهٔ پیگیری <bdi dir="ltr">{faText(reference)}</bdi></span>}
            </div>
          </li>;
        })}
      </ul>)}
    </section>
    <AccountStatement role="supplier" refresh={statementRefresh} />
    {fees.error ? <PanelIssue retry={fees.reload}>هزینه‌های انبارداری دریافت نشد.</PanelIssue>
      : <details className="supply-fold">
        <summary>هزینه‌های انبارداری <ChevronDown size={16} aria-hidden /></summary>
        <SupplierResourceState loading={fees.loading} error="" retry={fees.reload} rows={2} label="دریافت هزینه‌های انبارداری" />
        {!fees.loading && (!charges.length ? <div className="merchant-links">
          <p className="merchant-meta">هزینه‌ای ثبت نشده است. هزینهٔ نگهداری هر کالا اینجا نمایش داده می‌شود.</p>
          <button type="button" className="merchant-link" onClick={() => void fees.reload()}>بررسی دوباره</button>
        </div> : <ul className="supply-ledger">
          {charges.map(charge => <li key={charge.id}>
            <div className="merchant-links">
              <span>{charge.productTitle || 'کالا'}</span>
              <strong>{fa(charge.amountToman)} تومان</strong>
            </div>
            <p className="merchant-meta">{charge.warehouseName || 'انبار مرکزی'} · {new Date(charge.feeDate).toLocaleDateString('fa-IR')} · {fa(charge.qty)} واحد × {fa(charge.feeUnitDayToman)} تومان در روز</p>
            <p className="merchant-meta">{charge.goodsClass === 'returned' ? 'کالای مرجوعی' : charge.goodsClass === 'stagnant' ? 'کالای راکد' : 'کالای عادی'}{charge.estimated ? ' · وزن یا ابعاد تخمینی' : ''}</p>
          </li>)}
        </ul>)}
      </details>}
  </div>;
};
