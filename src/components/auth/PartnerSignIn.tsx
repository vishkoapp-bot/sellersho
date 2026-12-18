import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, PackageOpen, Store } from 'lucide-react';
import { AuthRequestSupersededError, useAuth } from '../../context/AuthContext';
import { authApi, pendingOtpNotice } from '../../services/authApi';
import { ApiError } from '../../services/apiClient';
import { isValidIranianMobile, normalizeDigits, normalizeIranianMobile } from '../../utils/validators';
import type { SupplierEntry } from './supplierEntry';

type Props = {
  role: 'seller' | 'supplier';
  onBack: () => void;
  verify: (mobile: string, otp: string) => Promise<void>;
  initial?: SupplierEntry;
};

const persian = new Intl.NumberFormat('fa-IR', { minimumIntegerDigits: 2, useGrouping: false });
const secondsLeft = (until: number) => Math.max(0, Math.ceil((until - Date.now()) / 1000));

export function SellerSignIn({ onBack }: Pick<Props, 'onBack'>) {
  const { authenticate } = useAuth();
  return <PartnerSignIn role="seller" onBack={onBack} verify={async (phone, code) => {
    await authenticate(() => authApi.verifyOTP(phone, code));
  }} />;
}

export function PartnerSignIn({ role, onBack, verify, initial }: Props) {
  const seller = role === 'seller';
  const Icon = seller ? Store : PackageOpen;
  const [mobile, setMobile] = useState(initial?.mobile ?? '');
  const [code, setCode] = useState('');
  const [deadline, setDeadline] = useState(initial?.until ?? 0);
  const [remaining, setRemaining] = useState(() => secondsLeft(deadline));
  const [pending, setPending] = useState(initial?.pending ?? false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [problem, setProblem] = useState('');
  const mobileInput = useRef<HTMLInputElement>(null);
  const otpInput = useRef<HTMLInputElement>(null);
  const mobileId = role + '-sign-in-mobile';
  const otpId = role + '-sign-in-otp';

  useEffect(() => {
    if (!deadline) return;
    otpInput.current?.focus();
    const timer = window.setInterval(() => {
      const left = secondsLeft(deadline);
      setRemaining(left);
      if (!left) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    const phone = normalizeIranianMobile(mobile);
    if (!isValidIranianMobile(phone)) {
      setProblem('شمارهٔ موبایل را با ۰۹ و در ۱۱ رقم وارد کن.');
      mobileInput.current?.focus();
      return;
    }
    const checking = deadline > 0 && remaining > 0;
    if (checking && !secondsLeft(deadline)) {
      setRemaining(0);
      setProblem('کد منقضی شده. یک کد جدید بگیر.');
      return;
    }
    if (checking && code.length !== 4) {
      setProblem('کد پیامک‌شده باید ۴ رقم باشد.');
      otpInput.current?.focus();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setProblem('');
    try {
      if (checking) {
        await verify(phone, code);
      } else {
        const response = await authApi.sendOTP(phone);
        const seconds = response.expiresIn || 120;
        setMobile(phone);
        setCode('');
        setDeadline(Date.now() + seconds * 1000);
        setRemaining(seconds);
        setPending(response.delivery === 'pending');
      }
    } catch (reason) {
      if (reason instanceof AuthRequestSupersededError) return;
      if (reason instanceof ApiError && reason.status === 429) setProblem('درخواست‌ها زیاد است. کمی بعد دوباره تلاش کن.');
      else if (reason instanceof ApiError && (reason.status >= 500 || !reason.status)) setProblem('ارتباط با سرور برقرار نشد. دوباره تلاش کن.');
      else if (reason instanceof Error && /[آ-ی]/.test(reason.message)) setProblem(reason.message);
      else setProblem(checking ? 'کد تأیید نشد. کد و شماره را بررسی کن.' : 'ارسال پیامک انجام نشد. دوباره تلاش کن.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return <main dir="rtl" className="grid min-h-dvh flex-1 place-content-center justify-items-center bg-[var(--ui-canvas)] px-4 py-8 text-[var(--ui-ink)]">
    <section className="w-full max-w-[26rem] space-y-5 rounded-2xl border border-[var(--ui-line)] bg-white p-5 sm:p-7" aria-labelledby="partner-login">
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[var(--ui-tint)] text-[var(--ui-accent)]"><Icon size={22}/></span>
        <h1 id="partner-login" className="text-lg font-extrabold leading-8">
          {seller ? 'ورود به پنل همکاری دراپ‌شیپر' : 'ورود به پنل شرکای تأمین کالا'}
        </h1>
      </div>
      <form className="space-y-4" onSubmit={submit} aria-busy={busy}>
        <div>
          <div className="flex min-h-9 items-center justify-between gap-2">
            <label htmlFor={mobileId} className="text-sm font-bold">شماره موبایل</label>
            {!!deadline && <button type="button" className="min-h-11 text-sm font-bold text-[var(--ui-accent)] underline underline-offset-4"
              disabled={busy} onClick={() => {
                setCode(''); setProblem(''); setDeadline(0); setRemaining(0); setPending(false);
                mobileInput.current?.focus();
              }}>ویرایش شماره</button>}
          </div>
          <input ref={mobileInput} id={mobileId} required dir="ltr" type="tel" autoComplete="tel-national"
            value={mobile} placeholder="۰۹۱۲۳۴۵۶۷۸۹" readOnly={busy || !!deadline}
            onChange={event => { setMobile(event.target.value); setProblem(''); }}
            aria-describedby={problem && !deadline ? 'login-error' : undefined}
            className="min-h-12 w-full rounded-lg border border-[var(--ui-line)] px-3 text-left text-base font-semibold read-only:bg-[var(--ui-canvas)]"/>
        </div>
        {!!deadline && <div>
          {pending && remaining > 0 && <p role="status" className="mb-3 text-sm leading-7 text-[var(--ui-muted)]">{pendingOtpNotice}</p>}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
            <label htmlFor={otpId} className="text-sm font-bold">کد ۴ رقمی پیامک</label>
            <span id="otp-timer" role="timer" className="text-sm text-[var(--ui-muted)]">
              {remaining > 0 ? <>اعتبار کد <bdi dir="ltr">{persian.format(Math.floor(remaining / 60))}:{persian.format(remaining % 60)}</bdi></> : 'کد منقضی شد'}
            </span>
          </div>
          <input ref={otpInput} id={otpId} dir="ltr" type="text" inputMode="numeric" autoComplete="one-time-code"
            maxLength={4} readOnly={busy} disabled={!remaining} required={remaining > 0} value={code}
            onChange={event => { setCode(normalizeDigits(event.target.value).replace(/\D/g, '').slice(0, 4)); setProblem(''); }}
            aria-describedby={problem ? 'otp-timer login-error' : 'otp-timer'}
            className="min-h-12 w-full rounded-lg border border-[var(--ui-line)] text-center text-xl font-bold tracking-[.4em] disabled:bg-[var(--ui-canvas)]"/>
        </div>}
        {problem && <p role="alert" id="login-error" className="text-sm leading-6 text-rose-800">{problem}</p>}
        <button type="submit" className="min-h-12 w-full rounded-lg bg-[var(--ui-accent)] px-3 text-sm font-bold text-white hover:bg-[var(--ui-accent-hover)] disabled:opacity-60" disabled={busy}>
          {busy ? 'لطفاً صبر کن…' : !deadline ? 'دریافت کد تأیید' : !remaining ? 'ارسال مجدد کد یکبارمصرف' : 'تأیید و ورود'}
        </button>
      </form>
      {!deadline && <a className="flex min-h-11 items-center justify-center border-t border-[var(--ui-line)] pt-3 text-sm font-bold text-[var(--ui-accent)] underline underline-offset-4"
        href={seller ? '/become-seller#start' : '/become-supplier#supplier-form'}>{seller ? 'ساخت فروشگاه جدید' : 'ثبت‌نام تأمین‌کننده'}</a>}
    </section>
    <button type="button" onClick={onBack} className="mt-4 flex min-h-11 items-center gap-2 text-sm text-[var(--ui-muted)]"><ArrowRight size={17}/>بازگشت به فروشگاه</button>
  </main>;
}
