import { Check, Plus } from 'lucide-react';
import React, { useRef, useState } from 'react';
import { supplierSettlementApi, type SupplierSettlementAccount } from '../../services/supplierSettlementApi';
import { isValidIranianSheba } from '../../utils/validators';

export const latinDigits = (value: string) =>
  value.replace(/[۰-۹٠-٩]/g, digit => String('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩'.indexOf(digit) % 10));

const cardColors = [
  'from-[#251a43] to-[#49356f]',
  'from-[#172c3c] to-[#29556a]',
  'from-[#25352b] to-[#41634e]',
];

interface SettlementAccountsProps {
  accounts: SupplierSettlementAccount[];
  selectedId: string;
  onSelect: (id: string) => void;
  onAdded: (id: string) => void;
  disabled: boolean;
  selectionError?: string;
}

export function SupplierSettlementAccounts({ accounts, selectedId, onSelect, onAdded, disabled, selectionError }: SettlementAccountsProps) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h4 id="supplier-settlement-accounts-heading" className="text-sm font-bold text-slate-700">حساب بانکی مقصد</h4>
        {!adding && (
          <button type="button" disabled={disabled} onClick={() => setAdding(true)} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">
            <Plus aria-hidden="true" size={16} /> افزودن حساب بانکی
          </button>
        )}
      </div>
      {accounts.length > 0 && (
        <fieldset aria-labelledby="supplier-settlement-accounts-heading" aria-describedby={selectionError ? 'supplier-settlement-account-error' : undefined} disabled={disabled} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
          {accounts.map(account => (
            <label key={account.id} className="relative block min-w-0 cursor-pointer">
              <input
                type="radio" form="supplier-settlement-withdrawal" name="settlement-account" value={account.id}
                checked={selectedId === account.id} onChange={() => onSelect(account.id)} className="peer sr-only"
                aria-label={`${account.bank_name}، ${account.account_holder}، چهار رقم آخر کارت ${account.card_last4}، چهار رقم آخر شبا ${account.shaba_last4}`}
              />
              <span className={`relative flex min-h-36 flex-col justify-between gap-3 overflow-hidden rounded-[18px] border border-white/15 bg-linear-to-br p-4 text-white shadow-sm peer-checked:ring-2 peer-checked:ring-brand peer-checked:ring-offset-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-brand peer-disabled:opacity-70 ${cardColors[Number(account.card_last4.slice(-1)) % cardColors.length]}`}>
                <span aria-hidden="true" className="pointer-events-none absolute -bottom-24 -left-10 size-52 rounded-full border border-white/10 ring-[14px] ring-white/10" />
                <span className="relative flex items-start justify-between gap-3">
                  <span className="min-w-0 break-words text-sm font-bold leading-5">{account.bank_name}</span>
                  <span aria-hidden="true" className="flex shrink-0 items-center gap-2">
                    {selectedId === account.id && <span className="grid size-5 place-items-center rounded-full bg-white text-brand-deep"><Check size={13} /></span>}
                    <span className="relative block h-5 w-7 rounded-[5px] border border-[#e8d6aa] bg-linear-to-br from-[#f0dfad] to-[#a7854b] before:absolute before:inset-x-0 before:top-1/2 before:border-t before:border-[#81683d] after:absolute after:inset-y-0 after:left-1/2 after:border-l after:border-[#81683d]" />
                  </span>
                </span>
                <bdi dir="ltr" className="relative block text-left font-mono text-sm font-semibold tracking-[0.12em] sm:text-base">•••• •••• •••• {account.card_last4}</bdi>
                <span className="relative flex flex-wrap items-baseline justify-between gap-2 text-xs">
                  <span className="min-w-0 break-words font-bold">{account.account_holder}</span>
                  <span className="shrink-0 text-white/90">شبا <bdi dir="ltr" className="font-mono">IR••••{account.shaba_last4}</bdi></span>
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {selectionError && <p id="supplier-settlement-account-error" role="alert" className="text-xs text-rose-700">{selectionError}</p>}
      {!accounts.length && !adding && <p className="rounded-xl bg-[#f8f6fc] p-3 text-sm leading-6 text-slate-700">برای ثبت برداشت، ابتدا حساب بانکی مقصد را اضافه کن.</p>}
      {adding && <SettlementAccountForm onAdded={id => { setAdding(false); onAdded(id); }} onCancel={() => setAdding(false)} disabled={disabled} />}
    </div>
  );
}

const inputClass = 'mt-1 min-h-11 w-full rounded-xl border border-[#e6e2f0] bg-white px-3 text-sm font-normal focus-visible:ring-2 focus-visible:ring-brand aria-invalid:border-rose-500';

type BankField = 'holder' | 'card' | 'shaba';
const fields: { name: BankField; label: string; placeholder: string }[] = [
  { name: 'holder', label: 'نام و نام خانوادگی صاحب حساب', placeholder: 'مثلاً علی رضایی' },
  { name: 'card', label: 'شماره کارت', placeholder: '0000 0000 0000 0000' },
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
    <form onSubmit={submit} noValidate autoComplete="off" className="rounded-xl border border-[#e6e2f0] bg-[#f8f6fc] p-3 sm:p-4">
      <fieldset disabled={disabled || saving} className="min-w-0 space-y-3">
        {fields.map(({ name, label, placeholder }) => (
          <label key={name} className="block text-sm font-bold text-slate-700">{label}
            <input required name={name} value={data[name]} placeholder={placeholder} dir={name === 'holder' ? 'auto' : 'ltr'}
              maxLength={name === 'holder' ? 100 : 40} inputMode={name === 'card' ? 'numeric' : undefined} className={inputClass}
              aria-invalid={invalid?.name === name} aria-describedby={invalid?.name === name ? `supplier-settlement-${name}-error` : undefined}
              onChange={event => { setData({ ...data, [name]: event.target.value }); if (invalid?.name === name) setInvalid(null); setServerError(''); }} />
            {invalid?.name === name && <span id={`supplier-settlement-${name}-error`} role="alert" className="mt-1 block text-xs text-rose-700">{invalid.message}</span>}
          </label>
        ))}
        <p className="text-xs leading-6 text-slate-600">اعتبار شماره شبا با رقم کنترلی بررسی می‌شود. نام صاحب حساب را مطابق اطلاعات بانک وارد کن.</p>
        {serverError && <p role="alert" className="text-sm text-rose-700">{serverError}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="min-h-11 rounded-lg bg-brand-deep px-3 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50">{saving ? 'در حال ذخیره…' : 'ذخیره حساب بانکی'}</button>
          <button type="button" onClick={onCancel} className="min-h-11 rounded-lg px-3 text-sm font-bold text-brand-deep hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">انصراف</button>
        </div>
      </fieldset>
    </form>
  );
}
