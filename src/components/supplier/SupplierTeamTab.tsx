import { SupplierResourceState, SupplierSectionHeading, SupplyDialogTitle } from './SupplierPanel';
import { SupplierDialog } from './SupplierDialog';
import { fa, faText, inputDigits, PanelAction } from '../common/MerchantUI';
import React, { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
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


export const SupplierTeamTab: React.FC<{ summary?: boolean }> = ({ summary = false }) => {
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

  const add = <PanelAction aria-haspopup="dialog" onClick={() => setShowForm(true)}><UserPlus aria-hidden size={20} />افزودن همکار</PanelAction>;
  const busyReason = saving ? 'در حال ثبت اطلاعات…' : undefined;
  const lockReason = busyReason || (invite ? 'برای تغییر، «ویرایش موبایل و نقش» را بزنید.' : undefined);
  const resendReason = resendIn > 0 ? `ارسال دوباره تا ${fa(resendIn)} ثانیه` : undefined;
  const codeReason = expired ? 'مهلت کد تمام شده است. کد تازه بگیرید.' : undefined;
  const submitReason = invite ? codeReason || (code.length !== 6 ? 'کد شش‌رقمی همکار را وارد کنید.' : undefined) : resendReason;
  const updateReason = updatingId ? 'در حال ثبت تغییر دسترسی…' : undefined;
  return (
    <div className="merchant-stack">
      <SupplierSectionHeading title={summary ? "دسترسی همکاران" : "همکاران من"}
        status={!loading && !loadError && (members.length
          ? `${fa(members.filter(member => member.isActive).length)} همکار فعال`
          : 'هنوز همکاری ندارید. برای هر نفر یک حساب با دسترسی مشخص بسازید.')}
        action={!summary && !loadError && add} />
      <SupplierResourceState loading={loading} error={loadError} retry={() => setLoadAttempt(attempt => attempt + 1)} />
      {summary && !loadError && !loading && <>
        {members.slice(0, 3).map(member => <div key={member.id} className="supply-between">
          <strong>{member.fullName}</strong>
          <span>{member.isActive ? SUPPLIER_ROLES.find(role => role.key === member.roleKey)?.label : 'غیرفعال'}</span>
        </div>)}
        {add}
        <p className="merchant-meta">هر همکار با حساب خودش وارد می‌شود. فقط دسترسی‌های موردنیازش را انتخاب کنید.</p>
      </>}
      {!summary && !loading && !loadError && members.length > 0 && (
        <ul className="supply-rows">
          {members.map(member => (
            <li key={member.id} className="supply-team-member">
              <div>
                <div className="merchant-line">
                  <h3>{member.fullName}</h3>
                  <span className="supply-tag">{member.isActive ? 'فعال' : 'غیرفعال'}</span>
                </div>
                <p className="merchant-line merchant-meta">
                  <bdi dir="ltr">@{member.username}</bdi>
                  <bdi dir="ltr">{faText(member.mobile)}</bdi>
                </p>
              </div>
              <label className="supply-field">نقش
                <select aria-label={`نقش ${member.fullName}`} disabled={updatingId !== null} title={updateReason}
                  value={member.roleKey} onChange={event => void update(member, { roleKey: event.target.value })}>
                  {SUPPLIER_ROLES.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <PanelAction secondary disabled={updatingId !== null} title={updateReason} pending={updatingId === member.id}
                aria-label={`${member.isActive ? 'غیرفعال‌کردن' : 'فعال‌کردن'} ${member.fullName}`}
                onClick={() => void update(member, { active: !member.isActive })}>
                {member.isActive ? 'غیرفعال‌کردن' : 'فعال‌کردن'}
              </PanelAction>
            </li>
          ))}
        </ul>
      )}
      {showForm && (
        <SupplierDialog titleId="supplier-team-new-member" onDismiss={saving ? undefined : closeForm}>
          <SupplyDialogTitle id="supplier-team-new-member" title={invite ? 'تأیید شمارهٔ همکار' : 'افزودن همکار'}
            detail={invite ? 'مرحلهٔ ۲ از ۲' : 'مرحلهٔ ۱ از ۲'} onClose={closeForm} busy={saving}
            help="هر همکار با حساب خودش وارد می‌شود. نقش هر نفر را بر اساس کارش انتخاب کنید. نام کاربری باید ۳ تا ۵۰ نویسه باشد. از حروف لاتین، عدد، نقطه، خط تیره یا زیرخط استفاده کنید. کد تأیید برای شمارهٔ همکار فرستاده می‌شود." />
          <form onSubmit={submit} className="supply-form">
            <fieldset disabled={saving} title={busyReason} className="supply-form">
              {MEMBER_FIELDS.map(({ key, label, ...inputProps }) => (
                <label key={key} className="supply-field">{label}
                  <input {...inputProps} autoFocus={key === 'fullName'} required disabled={key === 'mobile' && invite !== null}
                    title={key === 'mobile' ? lockReason : busyReason} value={form[key]} onChange={event => setForm(current => ({
                      ...current, [key]: key === 'fullName' ? event.target.value : inputDigits(event.target.value)
                    }))} />
                </label>
              ))}
            </fieldset>
            <label className="supply-field">نقش و دسترسی
              <select aria-describedby="supplier-team-role-help" disabled={saving || invite !== null} title={lockReason}
                value={form.roleKey} onChange={event => setForm(current => ({ ...current, roleKey: event.target.value }))}>
                {SUPPLIER_ROLES.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <p id="supplier-team-role-help" className="merchant-meta">{SUPPLIER_ROLES.find(role => role.key === form.roleKey)?.description}</p>
            {invite && (
              <div className="supply-form supply-rule">
                <p id="supplier-team-code-help" role="status">
                  {expired ? 'مهلت کد تأیید تمام شد.' : invite.deliveryUnconfirmed
                    ? 'وضعیت ارسال مشخص نیست. در صورت دریافت پیامک، کد را وارد کنید.'
                    : <>کد تأیید به <bdi dir="ltr">{faText(form.mobile)}</bdi> ارسال شد.</>}
                </p>
                <label className="supply-field">کد تأیید موبایل
                  <input autoFocus type="text" aria-describedby="supplier-team-code-help" dir="ltr" inputMode="numeric"
                    autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} disabled={saving || expired}
                    title={busyReason || codeReason} value={code} onChange={event => setCode(inputDigits(event.target.value).replace(/\D/g, ''))} />
                </label>
                <div className="merchant-links">
                  <button type="button" disabled={saving || resendIn > 0} title={busyReason || resendReason} aria-busy={pending === 'send' || undefined}
                    onClick={() => void sendInvite()}>{resendReason || 'ارسال دوباره کد'}</button>
                  <button type="button" disabled={saving} title={busyReason} onClick={editInvite}>ویرایش موبایل و نقش</button>
                </div>
              </div>
            )}
            {saveError && <p role="alert">{saveError}</p>}
            <PanelAction type="submit" pending={saving} reason={submitReason}>{invite ? 'تأیید و ثبت همکار' : 'ارسال کد تأیید'}</PanelAction>
            <PanelAction secondary disabled={saving} title={busyReason} onClick={closeForm}>انصراف</PanelAction>
          </form>
        </SupplierDialog>
      )}
    </div>
  );
};
