import { Plus } from 'lucide-react';
import { PanelAction, faText } from '../common/MerchantUI';
import React, { useRef, useState } from 'react';
import { supplierSettlementApi, type SupplierSettlementAccount } from '../../services/supplierSettlementApi';
import { isValidIranianSheba } from '../../utils/validators';

export const latinDigits = (value: string) =>
  value.replace(/[۰-۹٠-٩]/g, digit => String('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩'.indexOf(digit) % 10));

interface SettlementAccountsProps {
  accounts: SupplierSettlementAccount[];
  selectedId: string;
  onSelect: (id: string) => void;
  onAdded: (id: string) => void;
  disabled: boolean;
  selectionError?: string;
  adding: boolean;
  setAdding: (open: boolean) => void;
}

export function SupplierSettlementAccounts({
  accounts, selectedId, onSelect, onAdded, disabled, selectionError, adding, setAdding,
}: SettlementAccountsProps) {
  return <div className="merchant-stack">
    <div className="merchant-links">
      <h3 id="supplier-settlement-accounts-heading">{adding ? 'حساب بانکی جدید' : 'حساب بانکی مقصد'}</h3>
      {!adding && accounts.length > 0 && <button type="button" disabled={disabled}
        onClick={() => setAdding(true)} className="merchant-link">
        <Plus aria-hidden size={16} />افزودن حساب بانکی
      </button>}
    </div>
    {adding
      ? <SettlementAccountForm onAdded={id => { setAdding(false); onAdded(id); }} onCancel={() => setAdding(false)} disabled={disabled} />
      : accounts.length ? <>
        <fieldset aria-labelledby="supplier-settlement-accounts-heading" className="supply-accounts"
          aria-describedby={selectionError ? 'supplier-settlement-account-error' : undefined} disabled={disabled}>
          {accounts.map(account => <label key={account.id}>
            <input type="radio" form="supplier-settlement-withdrawal" name="settlement-account" value={account.id}
              checked={selectedId === account.id} onChange={() => onSelect(account.id)}
              aria-label={`${account.bank_name}، ${account.account_holder}، چهار رقم آخر کارت ${faText(account.card_last4)}، چهار رقم آخر شبا ${faText(account.shaba_last4)}`} />
            <span>
              <strong>{account.bank_name}</strong>
              <bdi dir="ltr">•••• •••• •••• {faText(account.card_last4)}</bdi>
              <span className="merchant-links">{account.account_holder}
                <span>شبا <bdi dir="ltr">IR••••{faText(account.shaba_last4)}</bdi></span>
              </span>
            </span>
          </label>)}
        </fieldset>
        {selectionError && <p id="supplier-settlement-account-error" role="alert">{selectionError}</p>}
      </> : <>
        <p className="merchant-meta" role="status">هنوز حسابی ثبت نکرده‌ای. برای برداشت، حساب بانکی مقصد را اضافه کن.</p>
        <PanelAction disabled={disabled} onClick={() => setAdding(true)}>
          <Plus aria-hidden size={16} />افزودن حساب بانکی
        </PanelAction>
      </>}
  </div>;
}

const inputClass = 'mt-1 w-full rounded-lg border bg-white px-3 font-normal';

type BankField = 'holder' | 'card' | 'shaba';
const fields: { name: BankField; label: string; placeholder: string }[] = [
  { name: 'holder', label: 'نام و نام خانوادگی صاحب حساب', placeholder: 'مطابق اطلاعات بانک' },
  { name: 'card', label: 'شماره کارت', placeholder: '۱۶ رقم' },
  { name: 'shaba', label: 'شماره شبا', placeholder: 'IR…' },
];

function SettlementAccountForm({ onAdded, onCancel, disabled }: { onAdded: (id: string) => void; onCancel: () => void; disabled: boolean }) {
  const [data, setData] = useState({ holder: '', card: '', shaba: '' });
  const [invalid, setInvalid] = useState<{ name: BankField; message: string } | null>(null);
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || savingRef.current) return;
    const holder = data.holder.trim();
    const card = latinDigits(data.card).replace(/[\s-]/g, '');
    const rawShaba = latinDigits(data.shaba).replace(/[\s-]/g, '').toUpperCase();
    const shaba = rawShaba.startsWith('IR') ? rawShaba : `IR${rawShaba}`;
    const error = !holder || [...holder].length > 100
      ? { name: 'holder', message: 'نام صاحب حساب را وارد کن.' } as const
      : !/^\d{16}$/.test(card)
        ? { name: 'card', message: 'شماره کارت بانکی ۱۶ رقمی را وارد کن.' } as const
        : !isValidIranianSheba(shaba)
          ? { name: 'shaba', message: 'شماره شبای معتبر را با IR و ۲۴ رقم بعد از آن وارد کن.' } as const
          : null;
    setInvalid(error);
    setServerError('');
    if (error) {
      (event.currentTarget.elements.namedItem(error.name) as HTMLInputElement | null)?.focus();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const account = await supplierSettlementApi.addAccount({ account_holder: holder, card_number: card, shaba });
      if (typeof account?.id !== 'string' || !account.id) throw new Error('ذخیره حساب بانکی تأیید نشد.');
      setData({ holder: '', card: '', shaba: '' });
      onAdded(account.id);
    } catch (cause) {
      setServerError(cause instanceof Error ? cause.message : 'ذخیره حساب بانکی انجام نشد.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate autoComplete="off" className="supply-account-form">
      <fieldset disabled={disabled || saving} className="min-w-0 space-y-3">
        {fields.map(({ name, label, placeholder }) => (
          <label key={name} className="block text-sm font-bold text-slate-700">{label}
            <input autoFocus={name === 'holder'} required name={name} value={name === 'holder' ? data[name] : faText(data[name])} placeholder={placeholder} dir={name === 'holder' ? 'auto' : 'ltr'}
              maxLength={name === 'holder' ? 100 : 40} inputMode={name === 'card' ? 'numeric' : undefined} className={inputClass}
              aria-invalid={invalid?.name === name} aria-describedby={invalid?.name === name ? `supplier-settlement-${name}-error` : undefined}
              onChange={event => { setData({ ...data, [name]: event.target.value }); if (invalid?.name === name) setInvalid(null); setServerError(''); }} />
            {invalid?.name === name && <span id={`supplier-settlement-${name}-error`} role="alert" className="mt-1 block text-xs text-rose-700">{invalid.message}</span>}
          </label>
        ))}
        {serverError && <p role="alert" className="text-sm text-rose-700">{serverError}</p>}
        <div className="flex flex-wrap gap-2">
          <PanelAction type="submit" pending={saving}>ذخیره حساب بانکی</PanelAction>
          <PanelAction secondary onClick={onCancel}>انصراف</PanelAction>
        </div>
      </fieldset>
    </form>
  );
}
