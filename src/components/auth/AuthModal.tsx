import React, { useState, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../context/ToastContext';
import { isValidIranianMobile, normalizeIranianMobile } from '../../utils/validators';
import { toPersianDigits } from '../../utils/formatters';
import { Phone, KeyRound, X, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { motion } from 'motion/react';
import { authApi, pendingOtpNotice } from '../../services/authApi';
import { isMockMode } from '../../services/apiClient';
import { adminRolesForCapabilities, useAuth } from '../../context/AuthContext';
import { useStoreManager } from '../../context/StoreContext';
import { storeApi } from '../../services/storeApi';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (user: { id: string; mobile: string; fullName: string; role: string; capabilities?: string[] }) => void;
  disableAutoNavigate?: boolean;
  roleTitle?: string;
  central?: boolean;
  standalone?: boolean;
}

export const AuthModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onSuccess,
  roleTitle = 'ورود سریع به حساب کاربری',
  disableAutoNavigate = false,
  central = false,
  standalone = false,
}) => {
  const { success, error, info } = useToast();
  const { loginWithOTP } = useAuth();
  const { currentStore, setActiveView, setCurrentStore } = useStoreManager();
  const titleId = useId();
  const fieldId = useId();
  const otpValidityId = useId();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [timer, setTimer] = useState(120);
  const [isLoading, setIsLoading] = useState(false);
  const [deliveryPending, setDeliveryPending] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const { style } = document.body;
    const { overflow, paddingRight } = style;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    style.overflow = 'hidden';
    style.paddingRight = `${scrollbarWidth}px`;
    return () => { style.overflow = overflow; style.paddingRight = paddingRight; };
  }, [isOpen]);

  useEffect(() => {
    let interval: any;
    if (step === 'otp' && timer > 0) {
      interval = setInterval(() => setTimer((t) => t - 1), 1000);
    }
    return () => clearInterval(interval);
  }, [step, timer]);

  if (!isOpen) return null;

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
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
      setIsLoading(true);
      try {
        const res = await authApi.sendOTP(cleanMobile);
        setStep('otp');
        setTimer(res.expiresIn || 120);
        setDeliveryPending(res.delivery === 'pending');
        if (res.delivery !== 'pending') success(`کد یکبارمصرف به شماره ${toPersianDigits(cleanMobile)} پیامک شد.`);
      } catch (err: any) {
        error(err.message || 'خطا در ارسال کد تایید');
      } finally {
        setIsLoading(false);
      }
    } else {
      setStep('otp');
      setTimer(120);
      setOtp('1234');
      success(`کد آزمایشی ۴ رقمی (۱۲۳۴) است؛ در حالت نمایشی پیامکی ارسال نمی‌شود.`);
    }
  };

  const handleResendOtp = async () => {
    if (isLoading || timer > 0) return;
    const cleanMobile = normalizeIranianMobile(mobile);
    if (!isMockMode()) {
      setIsLoading(true);
      try {
        const res = await authApi.sendOTP(cleanMobile);
        setTimer(res.expiresIn || 120);
        setOtp('');
        setDeliveryPending(res.delivery === 'pending');
        if (res.delivery !== 'pending') success(`کد یکبارمصرف جدید به شماره ${toPersianDigits(cleanMobile)} پیامک شد.`);
      } catch (err: any) {
        error(err.message || 'خطا در ارسال مجدد کد');
      } finally {
        setIsLoading(false);
      }
    } else {
      setTimer(120);
      setOtp('');
      success(`کد آزمایشی همان ۱۲۳۴ است؛ در حالت نمایشی پیامکی ارسال نمی‌شود.`);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || timer <= 0) return;
    if (!otp.trim()) {
      error('لطفاً کد یکبارمصرف را وارد کنید.');
      return;
    }
    if (otp.length < 4) {
      error('کد تأیید باید ۴ رقم باشد.');
      return;
    }
    const cleanMobile = normalizeIranianMobile(mobile);

    if (!isMockMode()) {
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
      } catch (err: any) {
        error(err.message || 'کد یکبارمصرف نادرست یا منقضی شده است.');
      } finally {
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
      className={`fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto p-3 select-none ${central
        ? `central-portal central-auth-overlay${standalone ? ' central-auth-overlay--standalone' : ''}`
        : 'bg-slate-950/70 backdrop-blur-md'}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <motion.div
        initial={central ? false : { opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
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
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 shrink-0 rounded-xl bg-brand-soft text-brand-deep flex items-center justify-center">
              {step === 'phone' ? <Phone className="w-4 h-4"  strokeWidth={1.5}/> : <KeyRound className="w-4 h-4"  strokeWidth={1.5}/>}
            </div>
            <div>
              <h3 id={titleId} className="auth-dialog-heading text-xs font-bold text-slate-900">{roleTitle}</h3>
              <span className="auth-dialog-caption text-xs text-slate-600 block">{step === 'phone' ? 'ورود با کد پیامکی' : <>کد پیامک‌شده به <bdi dir="ltr">{toPersianDigits(normalizeIranianMobile(mobile))}</bdi> را وارد کنید.</>}</span>
            </div>
          </div>
          <button onClick={onClose} aria-label="بستن" className="w-11 h-11 shrink-0 rounded-lg text-slate-400 hover:bg-slate-100 flex items-center justify-center">
            <X className="w-4 h-4"  strokeWidth={1.5}/>
          </button>
        </div>

        {step === 'phone' ? (
          <form onSubmit={handleSendOtp} className="space-y-3">
            <div>
              <label htmlFor={fieldId} className="text-xs font-bold text-slate-700 block mb-1">شماره موبایل</label>
              <input
                id={fieldId}
                name="mobile"
                autoComplete="tel-national"
                type="tel"
                placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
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
              <span>{isLoading ? 'در حال ارسال…' : 'دریافت کد تأیید'}</span>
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
                  onClick={() => { setOtp(''); setStep('phone'); }}
                  className="min-h-11 text-brand-deep text-xs font-bold hover:underline px-1"
                >
                  ویرایش شماره
                </button>
              </div>
              <input
                type="text"
                id={fieldId}
                name="one-time-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-describedby={otpValidityId}
                maxLength={4}
                placeholder="• • • •"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632)).replace(/\D/g, '').slice(0, 4))}
                className="w-full text-center text-lg tracking-widest p-2 rounded-xl bg-slate-50 border border-slate-200 focus:outline-hidden focus:border-brand focus:ring-2 focus:ring-brand/20"
                dir="ltr"
                autoFocus
                disabled={isLoading}
              />
              {timer > 0 ? (
                <p id={otpValidityId} role="timer" className="mt-2 flex justify-end gap-2 text-xs text-slate-600">
                  <span>اعتبار کد</span>
                  <bdi dir="ltr" className="font-bold tabular-nums">
                    {toPersianDigits(Math.floor(timer / 60))}:{toPersianDigits(String(timer % 60).padStart(2, '0'))}
                  </bdi>
                </p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-x-2 mt-1.5">
                  <span id={otpValidityId} role="status" className="text-xs text-rose-700 font-bold">کد منقضی شد.</span>
                  <button type="button" onClick={handleResendOtp} disabled={isLoading} className="min-h-11 text-xs text-brand-deep font-bold hover:underline focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50">
                    ارسال مجدد کد
                  </button>
                </div>
              )}
            </div>
            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3.5 bg-brand hover:bg-brand-deep disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-xs flex items-center justify-center gap-1.5"
            >
              <span>{isLoading ? 'در حال بررسی…' : 'تأیید و ورود'}</span>
              <CheckCircle2 className="w-3.5 h-3.5"  strokeWidth={1.5}/>
            </button>
          </form>
        )}
      </motion.div>
    </div>,
    document.body,
  );
};
