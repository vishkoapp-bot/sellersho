import { resolveTemplateConfig } from '../storefront/templates/templateTypes';
import React, { useState, useEffect, useId, useRef } from 'react';
import { PlatformLogo } from '../common/PlatformLogo';
import { createPortal } from 'react-dom';
import { useToast } from '../../context/ToastContext';
import { isValidIranianMobile, normalizeIranianMobile } from '../../utils/validators';
import { toPersianDigits } from '../../utils/formatters';
import { Phone, KeyRound, X, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { motion } from 'motion/react';
import { pendingOtpNotice } from '../../services/authApi';
import { loginOtpInput, otpSendError } from './loginOtpForm';
import { LoginOtpTimer, useLoginOtpTimer } from './LoginOtpTimer';
import { useSmsOtp } from './useSmsOtp';
import { ApiError, isMockMode } from '../../services/apiClient';
import { adminRolesForCapabilities, AuthRequestSupersededError, useAuth } from '../../context/AuthContext';
import { useStoreManager } from '../../context/StoreContext';
import { storeApi } from '../../services/storeApi';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (user: { id: string; mobile: string; fullName: string; role: string; capabilities?: string[] }) => void;
  disableAutoNavigate?: boolean;
  roleTitle?: string;
  requestLabel?: string;
  phoneNotice?: React.ReactNode;
  intro?: React.ReactNode;
  central?: boolean;
  standalone?: boolean;
}

export const AuthModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onSuccess,
  roleTitle = 'ورود سریع به حساب کاربری',
  requestLabel = 'دریافت کد تأیید',
  phoneNotice,
  intro,
  disableAutoNavigate = false,
  central = false,
  standalone = false,
}) => {
  const { success, error, info } = useToast();
  const { loginWithOTP } = useAuth();
  const { currentStore, setActiveView, setCurrentStore } = useStoreManager();
  const tech = !central && currentStore?.ownerType === 'dropshipper' && currentStore.templateId === 'tpl-tech-1'
    ? resolveTemplateConfig('tpl-tech-1', currentStore.templateConfig) : undefined;
  const titleId = useId();
  const fieldId = useId();
  const otpValidityId = useId();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const { send: sendSms, stop: stopSms } = useSmsOtp(setOtp);
  const timer = useLoginOtpTimer();
  const [sendError, setSendError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const inFlight = useRef(false);
  const [deliveryPending, setDeliveryPending] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const { style } = document.body;
    const { overflow, paddingRight } = style;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    style.overflow = 'hidden';
    style.paddingRight = `${scrollbarWidth}px`;
    return () => { stopSms(); style.overflow = overflow; style.paddingRight = paddingRight; };
  }, [isOpen, stopSms]);

  if (!isOpen) return null;

  const sendCode = async () => {
    if (inFlight.current || (step === 'otp' && timer.retryIn > 0)) return;
    setSendError('');
    if (!mobile.trim()) {
      error('شماره موبایل را وارد کنید.');
      return;
    }
    if (!isValidIranianMobile(mobile)) {
      error('شماره موبایل نامعتبر است (مانند ۰۹۱۲۳۴۵۶۷۸۹).');
      return;
    }
    const cleanMobile = normalizeIranianMobile(mobile);

    if (!isMockMode()) {
      inFlight.current = true;
      setIsLoading(true);
      try {
        const res = await sendSms(cleanMobile);
        setStep('otp');
        timer.start(res.expiresIn, res.resendAfter);
        setDeliveryPending(res.delivery === 'pending');
        if (res.delivery !== 'pending') success(`کد یکبارمصرف به شماره ${toPersianDigits(cleanMobile)} پیامک شد.`);
      } catch (cause) {
        setSendError(otpSendError(cause));
      } finally {
        inFlight.current = false;
        setIsLoading(false);
      }
    } else {
      setStep('otp');
      timer.start();
      setOtp('1234');
      success(`کد آزمایشی ۴ رقمی (۱۲۳۴) است؛ در حالت نمایشی پیامکی ارسال نمی‌شود.`);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current || timer.expired()) return;
    setSendError('');
    if (!otp.trim()) {
      error('لطفاً کد یکبارمصرف را وارد کنید.');
      return;
    }
    if (otp.length < 4) {
      error('کد تأیید باید ۴ رقم باشد.');
      return;
    }
    const cleanMobile = normalizeIranianMobile(mobile);
    stopSms();

    if (!isMockMode()) {
      inFlight.current = true;
      setIsLoading(true);
      try {
        // Fix83: carry the storefront the buyer signs up from; omitted when
        // no store context is present (never a default store).
        const user = await loginWithOTP(cleanMobile, otp.trim(), currentStore?.slug);
        success('احراز هویت با موفقیت انجام شد.');
        if (onSuccess) onSuccess(user);
        // Live parity (live bundle AuthModal): post-login auto-navigation
        // runs AFTER onSuccess, unless the caller opts out with
        // disableAutoNavigate (live checkout / quick-buy / storefront
        // callers pass it). Admin capabilities go to admin_panel; a
        // seller goes to their own storefront (first owned store, when
        // it has a slug). Decisions use the active server memberships.
        if (!disableAutoNavigate) {
          const capabilities = user.capabilities || [];
          if (adminRolesForCapabilities(capabilities).length) {
            setActiveView('admin_panel');
          } else if (capabilities.includes('seller')) {
            try {
              const stores = await storeApi.getOwnedStores();
              const firstStore = stores[0];
              if (firstStore && firstStore.slug) {
                setCurrentStore(firstStore);
                setActiveView('seller_storefront', { storeSlug: firstStore.slug });
              }
            } catch (err) {
              console.error('[AuthModal] post-login storefront navigation failed:', err);
            }
          }
        }
        onClose();
        setStep('phone');
        setOtp('');
      } catch (cause) {
        if (cause instanceof AuthRequestSupersededError) return;
        if (cause instanceof ApiError && cause.status === 403) {
          timer.clear();
          setOtp('');
          setStep('phone');
          setSendError(cause.message);
        } else if (cause instanceof ApiError && cause.status === 429) {
          setSendError('تلاش‌های زیادی انجام شده. کمی بعد دوباره تلاش کن.');
        } else if (cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)) {
          setSendError('تأیید شماره انجام نشد. اتصال را بررسی کن و دوباره تلاش کن.');
        } else {
          setSendError('کد تأیید نشد. شماره و کد را بررسی کن یا کد جدید بگیر.');
        }
      } finally {
        inFlight.current = false;
        setIsLoading(false);
      }
    } else {
      success('احراز هویت با موفقیت انجام شد.');
      if (onSuccess) onSuccess({ id: '', mobile: cleanMobile, fullName: '', role: 'customer' });
      onClose();
      setStep('phone');
      setOtp('');
    }
  };

  return createPortal(
    <div 
      className={`${standalone ? 'buyer-login' : ''} fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto p-3 select-none ${central
        ? `central-portal central-auth-overlay${standalone ? ' central-auth-overlay--standalone' : ''}`
        : 'bg-slate-950/70 backdrop-blur-md'}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      {standalone && <header>
        <strong>{central && <PlatformLogo />}{central ? 'سلرشو' : 'حساب کاربری'}</strong>
      </header>}
      <motion.div
        initial={central ? false : { opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={tech ? { '--tpl-accent': tech.accentColor || '#e1ff00' } as React.CSSProperties : undefined}
        className={`auth-dialog bg-white w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain shadow-2xl ${central ? 'central-auth-dialog max-w-[410px]' : 'max-w-[380px] rounded-2xl p-4 border border-slate-100 space-y-3'}`}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
          if (event.key !== 'Tab') return;
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'));
          const first = controls[0];
          const last = controls.at(-1);
          if (event.shiftKey && event.target === first && last) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && event.target === last && first) {
            event.preventDefault();
            first.focus();
          }
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {tech && <img className="tech-login-photo" src={tech.custom?.loginPhoto} alt="" />}
        {!central && currentStore?.ownerType === 'dropshipper' && (currentStore.templateId === 'tpl-modern-1' || currentStore.templateId === 'tpl-tech-1') &&
          <div className="nava-auth-name" data-storefront-theme={currentStore.templateId}>{currentStore.name}</div>}
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 shrink-0 rounded-xl bg-brand-soft text-brand-deep flex items-center justify-center">
              {step === 'phone' ? <Phone className="w-4 h-4"  strokeWidth={1.5}/> : <KeyRound className="w-4 h-4"  strokeWidth={1.5}/>}
            </div>
            <div>
              <h3 id={titleId} className="auth-dialog-heading text-xs font-bold text-slate-900">{standalone && step !== 'phone' ? 'تأیید شماره موبایل' : roleTitle}</h3>
              <span className="auth-dialog-caption text-xs text-slate-600 block">{step === 'phone' ? 'ورود با کد پیامکی' : <>تأیید شمارهٔ <bdi dir="ltr">{toPersianDigits(normalizeIranianMobile(mobile))}</bdi></>}</span>
            </div>
          </div>
          <button onClick={onClose} aria-label="بستن" className="w-11 h-11 shrink-0 rounded-lg text-slate-400 hover:bg-slate-100 flex items-center justify-center">
            {standalone && <span>بازگشت به فروشگاه</span>}
            <X className="w-4 h-4"  strokeWidth={1.5}/>
          </button>
        </div>

        {intro}
        {step === 'phone' && phoneNotice}
        {sendError && <p role="alert" className="text-sm leading-6 text-rose-800">{sendError}</p>}
        {step === 'phone' ? (
          <form onSubmit={event => { event.preventDefault(); void sendCode(); }} className="space-y-3">
            <div>
              <label htmlFor={fieldId} className="text-xs font-bold text-slate-700 block mb-1">شماره موبایل</label>
              <input
                id={fieldId}
                name="mobile"
                autoComplete="tel-national"
                type="tel"
                placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                value={mobile}
                onChange={(e) => { setMobile(e.target.value); setSendError(''); }}
                className="w-full text-base p-2.5 rounded-xl bg-slate-50 border border-slate-200 tracking-wider focus:outline-hidden focus:border-brand focus:ring-2 focus:ring-brand/20"
                dir="ltr"
                autoFocus
                disabled={isLoading}
              />
            </div>
            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3.5 bg-brand hover:bg-brand-deep disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-xs flex items-center justify-center gap-1.5"
            >
              <span>{isLoading ? 'در حال ارسال…' : requestLabel}</span>
              <ArrowLeft className="w-3.5 h-3.5"  strokeWidth={1.5}/>
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3">
            {deliveryPending && <p role="status" className="rounded-xl bg-brand-soft p-3 text-xs leading-6 text-brand-deep">{pendingOtpNotice}</p>}
            <div>
              <div className="flex justify-between items-center mb-1 text-xs">
                <label htmlFor={fieldId} className="font-bold text-slate-700">کد ۴ رقمی</label>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => { stopSms(); setOtp(''); setSendError(''); timer.clear(); setStep('phone'); }}
                  className="min-h-11 text-brand-deep text-xs font-bold hover:underline px-1"
                >
                  ویرایش شماره
                </button>
              </div>
              <input
                {...loginOtpInput(setOtp)}
                id={fieldId}
                name="one-time-code"
                aria-describedby={otpValidityId}
                placeholder="• • • •"
                value={otp}
                className="w-full text-center text-lg tracking-widest p-2 rounded-xl bg-slate-50 border border-slate-200 focus:outline-hidden focus:border-brand focus:ring-2 focus:ring-brand/20"
                autoFocus
                disabled={isLoading || !timer.remaining}
              />
              <div className="mt-1 text-slate-700">
                <LoginOtpTimer id={otpValidityId} timer={timer} busy={isLoading} onResend={sendCode} />
              </div>
            </div>
            <button
              type="submit"
              disabled={isLoading || !timer.remaining}
              className="w-full py-3.5 bg-brand hover:bg-brand-deep disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-xs flex items-center justify-center gap-1.5"
            >
              <span>{isLoading ? 'در حال بررسی…' : 'تأیید و ورود'}</span>
              <CheckCircle2 className="w-3.5 h-3.5"  strokeWidth={1.5}/>
            </button>
          </form>
        )}
      </motion.div>
      {standalone && <aside>
        <img src={step === 'phone' ? '/assets/seller-journey-d30140e887fc11c5.webp' : '/assets/seller-journey-1712ec44ac5f12cd.webp'} alt="" />
        <h2>{step === 'phone' ? 'خریدهای شما در یک جا' : 'ورود بدون رمز عبور'}</h2>
        <p>{step === 'phone' ? 'با ورود به حساب، سفارش‌ها، مرجوعی‌ها و علاقه‌مندی‌هایتان را ببینید.' : 'کد تأیید را فقط در همین صفحه وارد کنید و در اختیار دیگران نگذارید.'}</p>
      </aside>}
    </div>,
    document.body,
  );
};
