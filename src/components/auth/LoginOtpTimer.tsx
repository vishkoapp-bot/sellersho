import { useEffect, useState } from 'react';

// Matches LoginOTPLifetime / OTPResendCooldown in backend/internal/auth.
// A cooldown response carries the remaining lifetime of the *existing* code.
const lifetime = 120;
const cooldown = 30;
const digits = new Intl.NumberFormat('fa-IR', { minimumIntegerDigits: 2, useGrouping: false });

const secondsLeft = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / 1000));

export function useLoginOtpTimer() {
  const [{ until, resendAt }, setDeadlines] = useState({ until: 0, resendAt: 0 });
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const latest = Math.max(until, resendAt);
    if (!latest) return;
    // Mobile browsers suspend background tabs when the SMS app is open.
    const refresh = () => {
      const current = Date.now();
      setNow(current);
      if (current >= latest) window.clearInterval(timer);
    };
    const timer = window.setInterval(refresh, 1000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [until, resendAt]);
  return {
    until, remaining: secondsLeft(until, now),
    retryIn: secondsLeft(resendAt, now),
    expired: () => Date.now() >= until,
    start: (expiresIn = lifetime, resendAfter = Math.max(0, expiresIn - (lifetime - cooldown))) => {
      const started = Date.now();
      setNow(started);
      setDeadlines({ until: started + expiresIn * 1000, resendAt: started + resendAfter * 1000 });
    },
    clear: () => setDeadlines({ until: 0, resendAt: 0 }),
  };
}

export function LoginOtpTimer({ timer, busy, onResend, id }: {
  timer: ReturnType<typeof useLoginOtpTimer>;
  busy: boolean;
  onResend?: () => void;
  id?: string;
}) {
  const { remaining, retryIn } = timer;
  return <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 text-xs leading-6">
    <span id={id} role="timer">
      {remaining > 0 ? <>مهلت وارد کردن کد <bdi dir="ltr" className="font-bold tabular-nums">{digits.format(Math.floor(remaining / 60))}:{digits.format(remaining % 60)}</bdi></> : 'کد منقضی شد'}
    </span>
    {onResend && (retryIn > 0
      ? <span>ارسال مجدد بعد از {digits.format(retryIn)} ثانیه</span>
      : <button type="button" className="min-h-11 font-bold underline underline-offset-4 disabled:opacity-50"
          disabled={busy} onClick={onResend} aria-label="ارسال مجدد کد">ارسال مجدد کد</button>)}
  </div>;
}
