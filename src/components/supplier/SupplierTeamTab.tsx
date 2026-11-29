import { SupplierSectionHeading } from './SupplierSectionHeading';
import { SupplierDialog, SupplierDialogHeading } from './SupplierDialog';
import { SupplierEmptyState, SupplierResourceState } from './SupplierResourceState';
import React, { useEffect, useState } from 'react';
import { UserPlus, UserCheck, UserX, ShieldCheck } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { supplierTeamApi, SupplierMember, SUPPLIER_ROLES } from '../../services/supplierTeamApi';
import { ApiError } from '../../services/apiClient';
import { useStore } from '../../context/StoreContext';

const EMPTY_MEMBER_FORM = { fullName: '', username: '', mobile: '', roleKey: 'products' };
const MEMBER_FIELDS = [
  { key: 'fullName', label: 'نام و نام خانوادگی', type: 'text', maxLength: 100, autoComplete: 'name' },
  { key: 'username', label: 'نام کاربری', type: 'text', maxLength: 50, minLength: 3, pattern: '[a-zA-Z0-9_.\\-]{3,50}', dir: 'ltr' },
  { key: 'mobile', label: 'شماره موبایل همکار', type: 'tel', maxLength: 11, pattern: '09[0-9]{9}', dir: 'ltr', autoComplete: 'off' },
] as const;
const fieldClass = 'mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60';
const persianNumber = new Intl.NumberFormat('fa-IR');
const normalizeDigits = (value: string) => value.replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) - (digit >= '۰' ? 0x06f0 : 0x0660)));

export const SupplierTeamTab: React.FC = () => {
  const { supplierSession } = useStore();
  const supplierId = supplierSession?.supplierId || '';
  const { success, error } = useToast();
  const [members, setMembers] = useState<SupplierMember[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_MEMBER_FORM);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pending, setPending] = useState<'send' | 'create' | null>(null);
  const [saveError, setSaveError] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [invite, setInvite] = useState<{ expiresAt: number; deliveryUnconfirmed: boolean } | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const saving = pending !== null;
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const expired = invite !== null && invite.expiresAt <= now;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    supplierTeamApi.list(supplierId)
      .then(items => { if (!cancelled) setMembers(items); })
      .catch((err: unknown) => { if (!cancelled) setLoadError(err instanceof Error ? err.message : 'فهرست همکاران دریافت نشد.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [supplierId, loadAttempt]);

  useEffect(() => {
    if (!showForm || (!invite && resendAt === 0)) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [showForm, invite, resendAt]);

  const sendInvite = async () => {
    if (saving || resendAt > Date.now()) return;
    setPending('send');
    setSaveError('');
    try {
      const delivery = await supplierTeamApi.sendInviteOTP({ mobile: form.mobile, roleKey: form.roleKey });
      const receivedAt = Date.now();
      setNow(receivedAt);
      setResendAt(receivedAt + delivery.resendAfter * 1000);
      setInvite({ expiresAt: receivedAt + delivery.expiresIn * 1000, deliveryUnconfirmed: delivery.deliveryUnconfirmed ?? false });
      setCode('');
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'ارسال پیامک تأیید انجام نشد.');
    } finally {
      setPending(null);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!invite) {
      await sendInvite();
      return;
    }
    if (invite.expiresAt <= Date.now()) return;
    setPending('create');
    setSaveError('');
    try {
      const created = await supplierTeamApi.create({
        ...form,
        fullName: form.fullName.trim(),
        username: form.username.trim(),
        code,
      });
      setMembers(prev => [created, ...prev]);
      setShowForm(false);
      setForm(EMPTY_MEMBER_FORM);
      setInvite(null);
      setCode('');
      success('حساب همکار ساخته شد.');
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409) {
        setInvite(null);
        setCode('');
        setSaveError(`${err.message} اطلاعات را اصلاح کن و کد تازه بگیر.`);
      } else {
        setSaveError(err instanceof Error ? err.message : 'ساختن حساب انجام نشد.');
      }
    } finally {
      setPending(null);
    }
  };
  const update = async (member: SupplierMember, updates: { active?: boolean; roleKey?: string }) => {
    if (updatingId) return;
    setUpdatingId(member.id);
    try {
      await supplierTeamApi.update(supplierId, member.id, updates);
      setMembers(prev => prev.map(item => item.id === member.id
        ? { ...item, isActive: updates.active ?? item.isActive, roleKey: updates.roleKey ?? item.roleKey }
        : item));
      success('دسترسی همکار تغییر کرد.');
    } catch (err: unknown) {
      error(err instanceof Error ? err.message : 'تغییر دسترسی انجام نشد.');
    } finally {
      setUpdatingId(null);
    }
  };
  const editInvite = () => {
    setInvite(null);
    setCode('');
    setSaveError('');
  };
  const closeForm = () => {
    setShowForm(false);
    editInvite();
  };

  return (
    <div className="space-y-4 pb-6">
      <SupplierSectionHeading title="همکاران من" description="برای هر همکار حساب جدا بساز و دسترسی‌اش را تعیین کن." icon={<ShieldCheck />}
        action={<button type="button" aria-haspopup="dialog" onClick={() => setShowForm(true)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-deep px-4 text-sm font-bold text-white hover:bg-[#382660] focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"><UserPlus aria-hidden="true" className="size-4" /> افزودن همکار</button>} />
      <SupplierResourceState loading={loading} error={loadError} retry={() => setLoadAttempt(attempt => attempt + 1)} />
      {!loading && !loadError && members.length === 0 && <SupplierEmptyState icon={<UserPlus />} title="هنوز حساب همکاری ثبت نشده است." description="با «افزودن همکار» برای اولین نفر حساب بساز." />}
      {!loading && !loadError && members.length > 0 && (
        <ul className="space-y-2.5">
          {members.map(member => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-[#e6e2f0] bg-white p-4 shadow-sm">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="break-words text-base font-extrabold text-[#261b41]">{member.fullName}</h3>
                  <span className={`rounded-lg px-2 py-1 text-xs font-bold ${member.isActive ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{member.isActive ? 'فعال' : 'غیرفعال'}</span>
                </div>
                <p className="mt-1 flex flex-wrap gap-x-2 break-all text-sm text-slate-600"><bdi dir="ltr">@{member.username}</bdi><bdi dir="ltr">{member.mobile}</bdi></p>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs font-bold text-slate-700">نقش
                  <select aria-label={`نقش ${member.fullName}`} disabled={updatingId !== null} value={member.roleKey} onChange={event => void update(member, { roleKey: event.target.value })} className={fieldClass}>
                    {SUPPLIER_ROLES.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <button disabled={updatingId !== null} type="button" onClick={() => void update(member, { active: !member.isActive })} className={`flex min-h-11 items-center gap-1 rounded-xl px-3 py-2 text-sm font-bold focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60 ${member.isActive ? 'text-rose-700 hover:bg-rose-50' : 'bg-brand-soft text-brand-deep'}`}>
                  {member.isActive ? <UserX aria-hidden="true" className="size-4" /> : <UserCheck aria-hidden="true" className="size-4" />}
                  {member.isActive ? 'غیرفعال‌کردن' : 'فعال‌کردن'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {showForm && (
        <SupplierDialog titleId="supplier-team-new-member" onDismiss={saving ? undefined : closeForm}>
          <SupplierDialogHeading id="supplier-team-new-member" title="افزودن همکار" onClose={closeForm} busy={saving} />
          <form onSubmit={submit} className="space-y-3">
            <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
              {MEMBER_FIELDS.map(({ key, label, ...inputProps }) => (
                <label key={key} className="block text-sm font-bold text-slate-700">{label}
                  <input {...inputProps} autoFocus={key === 'fullName'} required disabled={key === 'mobile' && invite !== null} value={form[key]} onChange={event => setForm(current => ({ ...current, [key]: key === 'mobile' ? normalizeDigits(event.target.value) : event.target.value }))} className={fieldClass} />
                </label>
              ))}
            </fieldset>
            <label className="block text-sm font-bold text-slate-700">نقش و دسترسی
              <select aria-describedby="supplier-team-role-help" disabled={saving || invite !== null} value={form.roleKey} onChange={event => setForm(current => ({ ...current, roleKey: event.target.value }))} className={fieldClass}>
                {SUPPLIER_ROLES.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <p id="supplier-team-role-help" className="rounded-xl bg-brand-bg p-3 text-sm leading-6 text-slate-700">{SUPPLIER_ROLES.find(role => role.key === form.roleKey)?.description}</p>
            {invite && (
              <div className="space-y-2 rounded-xl border border-[#e6e2f0] p-3">
                <p id="supplier-team-code-help" role="status" className="text-sm leading-6 text-slate-700">
                  {expired ? 'مهلت کد تأیید تمام شد. کد تازه بگیر.' : invite.deliveryUnconfirmed
                    ? 'وضعیت ارسال هنوز مشخص نیست. اگر همکار پیامک را دریافت کرد، کد را وارد کن.'
                    : <>کد تأیید به <bdi dir="ltr">{form.mobile}</bdi> ارسال شد. کد را از همکار بگیر و تا ۵ دقیقه وارد کن.</>}
                </p>
                <label className="block text-sm font-bold text-slate-700">کد تأیید موبایل
                  <input autoFocus type="text" aria-describedby="supplier-team-code-help" dir="ltr" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} disabled={saving || expired} value={code} onChange={event => setCode(normalizeDigits(event.target.value).replace(/\D/g, ''))} className={fieldClass} />
                </label>
                <div className="flex flex-wrap gap-x-4">
                  <button type="button" disabled={saving || resendIn > 0} onClick={() => void sendInvite()} className="min-h-11 text-sm font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand disabled:text-slate-500">{resendIn > 0 ? `ارسال دوباره تا ${persianNumber.format(resendIn)} ثانیه` : 'ارسال دوباره کد'}</button>
                  <button type="button" disabled={saving} onClick={editInvite} className="min-h-11 text-sm font-bold text-brand-deep focus-visible:ring-2 focus-visible:ring-brand">ویرایش موبایل و نقش</button>
                </div>
              </div>
            )}
            {saveError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{saveError}</p>}
            <div className="flex flex-wrap gap-2">
              <button disabled={saving || (invite ? expired || code.length !== 6 : resendIn > 0)} type="submit" className="min-h-11 rounded-xl bg-brand-deep px-4 py-2 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">
                {pending === 'send' ? 'در حال ارسال…' : pending === 'create' ? 'در حال ثبت…' : invite ? 'تأیید و ثبت همکار' : resendIn > 0 ? `ارسال کد تا ${persianNumber.format(resendIn)} ثانیه` : 'ارسال کد تأیید'}
              </button>
              <button disabled={saving} type="button" onClick={closeForm} className="min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 focus-visible:ring-2 focus-visible:ring-brand">انصراف</button>
            </div>
          </form>
        </SupplierDialog>
      )}
    </div>
  );
};
