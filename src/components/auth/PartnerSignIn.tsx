import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, PackageOpen, Store } from 'lucide-react';
import { AuthRequestSupersededError, useAuth } from '../../context/AuthContext';
import { authApi, pendingOtpNotice } from '../../services/authApi';
import { ApiError } from '../../services/apiClient';
import { isValidIranianMobile, normalizeIranianMobile } from '../../utils/validators';
import { loginOtpInput, otpSendError } from './loginOtpForm';
import { LoginOtpTimer, useLoginOtpTimer } from './LoginOtpTimer';
import { useSmsOtp } from './useSmsOtp';
import type { SupplierEntry } from './supplierEntry';

type Props = {
  role: 'seller' | 'supplier';
  onBack: () => void;
  verify: (mobile: string, otp: string) => Promise<void>;
  initial?: SupplierEntry;
  embedded?: boolean;
};

export function SellerSignIn({ onBack }: Pick<Props, 'onBack'>) {
  const { authenticate } = useAuth();
  return <PartnerSignIn role="seller" onBack={onBack} verify={async (phone, code) => {
    await authenticate(() => authApi.verifyOTP(phone, code));
  }} />;
}

export function PartnerSignIn({ role, onBack, verify, initial, embedded }: Props) {
  const seller = role === 'seller';
  const Icon = seller ? Store : PackageOpen;
  const [mobile, setMobile] = useState(initial?.mobile ?? '');
  const [code, setCode] = useState('');
  const { send: sendSms, stop: stopSms } = useSmsOtp(setCode);
  const timer = useLoginOtpTimer();
  const { until: deadline, remaining } = timer;
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const registered = initial?.registered && initial.mobile === normalizeIranianMobile(mobile);
  const [problem, setProblem] = useState('');
  const autoRequested = useRef(false);
  const mobileInput = useRef<HTMLInputElement>(null);
  const otpInput = useRef<HTMLInputElement>(null);
  const mobileId = role + '-sign-in-mobile';
  const otpId = role + '-sign-in-otp';

  useEffect(() => {
    if (deadline) otpInput.current?.focus();
  }, [deadline]);

  const submit = async (resend = false) => {
    if (inFlight.current || ((resend || !remaining) && timer.retryIn > 0)) return;
    const phone = normalizeIranianMobile(mobile);
    if (!isValidIranianMobile(phone)) {
      setProblem('شمارهٔ موبایل را با ۰۹ و در ۱۱ رقم وارد کن.');
      mobileInput.current?.focus();
      return;
    }
    const checking = !resend && deadline > 0 && remaining > 0;
    if (checking && timer.expired()) {
      setProblem('کد منقضی شده. یک کد جدید بگیر.');
      return;
    }
    if (checking && code.length !== 4) {
      setProblem('کد پیامک‌شده باید ۴ رقم باشد.');
      otpInput.current?.focus();
      return;
    }
    autoRequested.current = true;
    inFlight.current = true;
    setBusy(true);
    setProblem('');
    try {
      if (checking) {
        stopSms();
        await verify(phone, code);
      } else {
        const response = await sendSms(phone);
        setMobile(phone);
        timer.start(response.expiresIn, response.resendAfter);
        setPending(response.delivery === 'pending');
      }
    } catch (reason) {
      if (reason instanceof AuthRequestSupersededError) return;
      // A verified, unauthorized phone has already used its code.
      if (checking && reason instanceof ApiError && reason.status === 403) {
        timer.clear();
        setCode('');
        setPending(false);
      }
      if (!checking) setProblem(otpSendError(reason));
      else if (reason instanceof ApiError && reason.status === 429) setProblem('درخواست‌ها زیاد است. کمی بعد دوباره تلاش کن.');
      else if (reason instanceof ApiError && (reason.status >= 500 || !reason.status)) setProblem('ارتباط با سرور برقرار نشد. دوباره تلاش کن.');
      else if (reason instanceof Error && /[آ-ی]/.test(reason.message)) setProblem(reason.message);
      else setProblem('کد تأیید نشد. کد و شماره را بررسی کن.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!initial?.requestCode || autoRequested.current) return;
    const request = window.setTimeout(() => {
      void submit();
    }, 0);
    return () => window.clearTimeout(request);
  }, [initial?.requestCode, submit]);

  const Container = embedded ? 'div' : 'main';
  return <Container dir="rtl" className={embedded ? 'grid gap-3 text-[var(--ui-ink)]' : 'grid min-h-dvh flex-1 grid-cols-1 place-content-center justify-items-center bg-[var(--ui-canvas)] px-4 py-8 text-[var(--ui-ink)]'}>
    <section className="w-full max-w-[26rem] space-y-5 rounded-2xl border border-[var(--ui-line)] bg-white p-5 sm:p-7" aria-labelledby="partner-login">
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[var(--ui-tint)] text-[var(--ui-accent)]"><Icon size={22}/></span>
        <h1 id="partner-login" className="text-lg font-extrabold leading-8">
          {embedded ? 'تأیید شماره برای ادامهٔ ثبت‌نام' : seller ? 'ورود به پنل همکاری دراپ‌شیپر' : 'ورود به پنل شرکای تأمین کالا'}
        </h1>
      </div>
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }} aria-busy={busy}>
        {registered && <p role="status" className="text-sm font-bold text-[var(--ui-accent)]">حساب تأمین‌کننده ثبت شد.</p>}
        <div>
          <div className="flex min-h-9 items-center justify-between gap-2">
            <label htmlFor={mobileId} className="text-sm font-bold">شماره موبایل</label>
            {!!deadline && <button type="button" className="min-h-11 text-sm font-bold text-[var(--ui-accent)] underline underline-offset-4"
              disabled={busy} onClick={() => {
                stopSms(); setCode(''); setProblem(''); timer.clear(); setPending(false);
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
          <label htmlFor={otpId} className="mb-2 block text-sm font-bold">کد ۴ رقمی پیامک</label>
          <input ref={otpInput} id={otpId} {...loginOtpInput(value => { setCode(value); setProblem(''); })}
            readOnly={busy} disabled={!remaining} required={remaining > 0} value={code}
            aria-describedby={problem ? 'otp-timer login-error' : 'otp-timer'}
            className="min-h-12 w-full rounded-lg border border-[var(--ui-line)] text-center text-xl font-bold tracking-[.4em] disabled:bg-[var(--ui-canvas)]"/>
          <LoginOtpTimer id="otp-timer" timer={timer} busy={busy} onResend={remaining || timer.retryIn ? () => void submit(true) : undefined} />
        </div>}
        {problem && <p role="alert" id="login-error" className="text-sm leading-6 text-rose-800">{problem}</p>}
        <button type="submit" className="min-h-12 w-full rounded-lg bg-[var(--ui-accent)] px-3 text-sm font-bold text-white hover:bg-[var(--ui-accent-hover)] disabled:opacity-60" disabled={busy || (!remaining && timer.retryIn > 0)}>
          {busy ? (deadline && remaining ? 'لطفاً صبر کن…' : 'در حال درخواست پیامک…') : !deadline ? 'دریافت کد تأیید' : !remaining ? 'ارسال مجدد کد یکبارمصرف' : 'تأیید و ورود'}
        </button>
      </form>
      {!embedded && !deadline && !registered && <a className="flex min-h-11 items-center justify-center border-t border-[var(--ui-line)] pt-3 text-sm font-bold text-[var(--ui-accent)] underline underline-offset-4"
        href={seller ? '/become-seller#start' : '/become-supplier#supplier-form'}>{seller ? 'ساخت فروشگاه جدید' : 'ثبت‌نام تأمین‌کننده'}</a>}
    </section>
    <button type="button" onClick={onBack} className="mt-4 flex min-h-11 items-center gap-2 text-sm text-[var(--ui-muted)]"><ArrowRight size={17}/>{embedded ? 'بازگشت به فرم ثبت‌نام' : 'بازگشت به فروشگاه'}</button>
  </Container>;
}
