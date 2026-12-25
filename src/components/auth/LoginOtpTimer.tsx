import { useEffect, useState } from 'react';

// Matches LoginOTPLifetime / OTPResendCooldown in backend/internal/auth.
// A cooldown response carries the remaining lifetime of the *existing* code.
const lifetime = 120;
const cooldown = 30;
const digits = new Intl.NumberFormat('fa-IR', { minimumIntegerDigits: 2, useGrouping: false });

export const otpDeadline = (expiresIn = lifetime) => Date.now() + expiresIn * 1000;
const secondsLeft = (until: number) => Math.max(0, Math.ceil((until - Date.now()) / 1000));

export function useLoginOtpTimer(initialUntil = 0) {
  const [until, setUntil] = useState(initialUntil);
  const [remaining, setRemaining] = useState(() => secondsLeft(initialUntil));

  useEffect(() => {
    if (!until) return;
    // Mobile browsers suspend background tabs when the SMS app is open.
    const refresh = () => {
      const seconds = secondsLeft(until);
      setRemaining(seconds);
      if (!seconds) window.clearInterval(timer);
    };
    const timer = window.setInterval(refresh, 1000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [until]);

  const setDeadline = (deadline: number) => {
    setUntil(deadline);
    setRemaining(secondsLeft(deadline));
  };
  return {
    until, remaining,
    retryIn: Math.max(0, remaining - (lifetime - cooldown)),
    expired: () => Date.now() >= until,
    start: (expiresIn?: number) => setDeadline(otpDeadline(expiresIn)),
    clear: () => setDeadline(0),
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
      {remaining > 0 ? <>اعتبار کد <bdi dir="ltr" className="font-bold tabular-nums">{digits.format(Math.floor(remaining / 60))}:{digits.format(remaining % 60)}</bdi></> : 'کد منقضی شد'}
    </span>
    {onResend && (retryIn > 0
      ? <span>ارسال مجدد تا {digits.format(retryIn)} ثانیه</span>
      : <button type="button" className="min-h-11 font-bold underline underline-offset-4 disabled:opacity-50"
          disabled={busy} onClick={onResend} aria-label="ارسال مجدد کد">ارسال مجدد کد</button>)}
  </div>;
}
