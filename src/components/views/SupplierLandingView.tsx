import React, { useRef, useState } from 'react';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { useStoreManager } from '../../context/StoreContext';
import { useFinance } from '../../context/FinanceContext';
import { toPersianDigits } from '../../utils/formatters';
import { useToast } from '../../context/ToastContext';
import { otpDeadline } from '../auth/LoginOtpTimer';
import { otpSendError } from '../auth/loginOtpForm';
import { authApi } from '../../services/authApi';
import { ApiError } from '../../services/apiClient';
import { contractApi, isUsableContract, type ContractRevision } from '../../services/contractApi';
import { normalizeIranianMobile, isValidIranianMobile } from '../../utils/validators';
import { prepareSupplierEntry } from '../auth/supplierEntry';
import { PartnerSignIn } from '../auth/PartnerSignIn';
import { ContractReader } from '../common/ContractReader';
import { record } from './campaign/acquisition';
import { campaignMobile } from './campaign/campaignModel';
import { useVerifiedCapabilities } from '../common/WorkspaceMenu';
import { useAuth } from '../../context/AuthContext';
import { JoinContent } from './PartnerCampaignFrame';

type SupplierForm = { companyName: string; managerName: string; phone: string; email: string; warehouseCity: string };
// The guest landing provider remounts after login. Keep the form in memory
// for the verified number, and require consent again under that account.
let verifiedSignupDraft: { mobile: string; form: SupplierForm } | undefined;

export const SupplierLandingView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { platformSettings, updateContracts, contractsPending } = useFinance();
  const { setActiveView } = useStoreManager();
  const { error } = useToast();
  const { currentUser, authenticate, refreshToken, isSessionReady, sessionCheckFailed, retrySessionCheck } = useAuth();
  const roles = useVerifiedCapabilities();
  const member = roles?.includes('supplier');
  const [problem, setProblem] = useState<{ field?: string; text: string; existing?: boolean } | null>(null);
  const existing = !currentUser && problem?.existing === true;
  const [verification, setVerification] = useState<{ mobile: string; until?: number; pending?: boolean; sendError?: string }>();
  const mounted = useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [phase, setPhase] = useState<'idle' | 'register' | 'sms'>('idle');
  const loading = phase !== 'idle';
  const [form, setForm] = useState<SupplierForm>({ companyName: '', managerName: '', phone: '', email: '', warehouseCity: '' });
  React.useEffect(() => {
    if (!isSessionReady || !currentUser || !verifiedSignupDraft) return;
    const draft = verifiedSignupDraft;
    verifiedSignupDraft = undefined;
    if (draft.mobile === normalizeIranianMobile(currentUser.mobile)) {
      setForm(draft.form);
      setAcceptedContract(null);
      setProblem(null);
      setVerification(undefined);
    }
  }, [isSessionReady, currentUser]);
  React.useEffect(() => {
    if (!isSessionReady || window.location.hash !== '#supplier-form') return;
    const target = document.getElementById('supplier-form');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start', behavior: 'instant' });
    if (!currentUser) record('signup_started','supplier','registration');
  }, [isSessionReady, currentUser]);
  const [acceptedContract, setAcceptedContract] = useState<ContractRevision | null>(null);
  const [readingContract, setReadingContract] = useState(false);
  const [contractNeedsRefresh, setContractNeedsRefresh] = useState(false);
  const [contractError, setContractError] = useState('');
  const contractDetails = useRef<HTMLDetailsElement>(null);
  const submitting = useRef(false);
  const contract = { version: platformSettings.contracts.supplierContractVersion, text: platformSettings.contracts.supplierContractText };
  const contractAvailable = !contractNeedsRefresh && isUsableContract(contract);
  const contractAccepted = contractAvailable && acceptedContract?.version === contract.version && acceptedContract.text === contract.text;

  const openSignIn = () => {
    const mobile = normalizeIranianMobile(form.phone);
    if (isValidIranianMobile(mobile)) prepareSupplierEntry({ mobile });
    setActiveView('supplier_dashboard');
  };

  async function refreshContract() {
    setReadingContract(true);
    setContractError('');
    try {
      updateContracts(await contractApi.supplierContract());
      setContractNeedsRefresh(false);
      if (contractDetails.current) contractDetails.current.open = true;
    } catch {
      setContractError('دریافت متن قرارداد انجام نشد. دوباره تلاش کنید.');
    } finally {
      setReadingContract(false);
    }
  }

  async function sendSignInCode(mobile: string, registered: boolean) {
    setPhase('sms');
    try {
      const sms = await authApi.sendOTP(mobile);
      if (!mounted.current) return;
      prepareSupplierEntry({ mobile, registered, until: otpDeadline(sms.expiresIn), pending: sms.delivery === 'pending' });
    } catch (cause) {
      if (!mounted.current) return;
      prepareSupplierEntry({ mobile, registered, sendError: otpSendError(cause) });
    }
    setActiveView('supplier_dashboard');
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting.current || (!existing && !contractAccepted) || member || !isSessionReady) return;
    const invalid = (field: string, text: string) => {
      setProblem({ field, text });
      document.querySelector<HTMLInputElement>('#supplier-form input[name="' + field + '"]')?.focus();
    };
    if (!existing && !form.companyName.trim()) return invalid('companyName', 'نام شرکت یا برند را وارد کن.');
    const normalizedPhone = currentUser?.mobile ?? campaignMobile(form.phone);
    if (!normalizedPhone) return invalid('phone', 'شمارهٔ موبایل را با ۰۹ و در ۱۱ رقم وارد کن.');
    record('signup_started','supplier','registration');
    submitting.current = true;
    try {
      if (existing) {
        setPhase('sms');
        try {
          const sms = await authApi.sendOTP(normalizedPhone);
          if (mounted.current) setVerification({ mobile: normalizedPhone, until: otpDeadline(sms.expiresIn), pending: sms.delivery === 'pending' });
        } catch (cause) {
          if (mounted.current) setVerification({ mobile: normalizedPhone, sendError: otpSendError(cause) });
        }
        return;
      }
      setPhase('register');
      setProblem(null);
      const result = await authApi.registerSupplier({
        company_name: form.companyName.trim(),
        contact_person: form.managerName.trim() || form.companyName.trim(),
        phone: normalizedPhone,
        email: form.email.trim(),
        warehouse_city: form.warehouseCity.trim(),
        accepted_contract_version: contract.version,
      }, !!currentUser);
      if (!mounted.current) return;
      if (!result.success || !result.supplierId) throw new Error('پاسخ ثبت‌نام معتبر نیست.');
      if (currentUser) {
        await refreshToken();
        if (mounted.current) setActiveView('supplier_dashboard');
      } else {
        await sendSignInCode(normalizedPhone, true);
      }
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof ApiError && cause.body?.code === 'contract_version_changed') {
        setAcceptedContract(null);
        setContractNeedsRefresh(true);
        error('نسخهٔ قرارداد تغییر کرده است. متن تازه را بخوانید و دوباره تأیید کنید.');
        await refreshContract();
      } else if (cause instanceof ApiError && cause.body?.code === 'contract_unavailable') {
        setAcceptedContract(null);
        setContractNeedsRefresh(true);
        updateContracts({supplierContractText:''});
        setContractError('این نسخه برای پذیرش در دسترس نیست. دوباره بررسی کن یا درخواست همکاری بده.');
      } else if (!currentUser && cause instanceof ApiError && cause.status === 409) {
        setProblem({ field: 'phone', existing: true, text: 'این شماره موبایل قبلاً ثبت شده است. شماره را تأیید کن تا ثبت‌نام تأمین‌کننده را در همان حساب ادامه بدهی.' });
      } else if (cause instanceof ApiError && cause.body?.code === 'supplier_access_restricted') {
        setProblem({ text: cause.message });
      } else {
        setProblem({ text: cause instanceof ApiError && cause.status === 429
          ? 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کن.'
          : 'ثبت‌نام تأیید نشد. اتصال را بررسی کن و دوباره تلاش کن.' });
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setPhase('idle');
    }
  };

  const field = (name: keyof typeof form, label: string, type: string, autoComplete: string, required = false) => (
    <label key={name} className="grid min-w-0 gap-1.5 text-sm font-bold">
      {label}
      <input name={name} autoComplete={autoComplete} type={type} required={required}
        inputMode={type==='tel'?'tel':undefined} maxLength={type==='tel'?22:undefined}
        dir={type === 'text' ? 'rtl' : 'ltr'} value={form[name]}
        placeholder={type === 'tel' ? '0912 345 6789…' : undefined}
        aria-invalid={!existing && problem?.field === name} aria-describedby={problem?.field === name ? 'signup-problem' : undefined}
        onChange={event => {
          const value = event.target.value;
          setForm(current => ({ ...current, [name]: value }));
          if (problem?.field === name) {
            if (existing) setAcceptedContract(null);
            setProblem(null);
          }
        }} />
    </label>
  );

  const awaitingTerms = isSessionReady && !member && !existing && !contractAvailable && !contractsPending;
  return <JoinContent page="supplier" roles={roles} onBack={onBack} search={location.search} registration={
    <section id="supplier-form" tabIndex={-1} data-awaiting-terms={awaitingTerms} className="partner-wrap partner-form campaign-band" aria-labelledby="supplier-form-title">
      <div>
            <h2 id="supplier-form-title">{member ? 'حساب تأمین‌کنندهٔ تو' : existing ? 'ورود تأمین‌کننده' : 'ثبت‌نام تأمین‌کننده'}</h2>
            {!currentUser && !existing && <p>{!contractsPending && !contractAvailable ?
              'فعلاً قرارداد تأییدشده در دسترس نیست. می‌تونی درخواست همکاری بدی.' :
              'بعد از ثبت‌نام، کد ورود به شمارهٔ مدیر پیامک می‌شه.'}</p>}
            {!member && <a href="#guide-request" className="partner-link">دریافت راهنمای همکاری <ArrowLeft size={16} aria-hidden="true"/></a>}
      </div>
      <div className="partner-register">
            {!isSessionReady ? (sessionCheckFailed
              ? <button className="partner-link" onClick={retrySessionCheck}>بررسی دوبارهٔ حساب</button>
              : <div role="status" aria-label="بررسی حساب" className="my-4 h-14 animate-pulse rounded-lg bg-[var(--shop-soft)]" />)
            : member ? <div className="mt-4 grid gap-4">
              <p>قبلاً ثبت‌نام کرده‌ای. از پنلت کالا اضافه کن و سفارش‌ها را ببین.</p>
              <button className="partner-cta" onClick={() => setActiveView('supplier_dashboard')}>ورود به پنل تأمین‌کننده <ArrowLeft size={17} aria-hidden="true"/></button>
            </div> : verification && !currentUser ? <div>
              <PartnerSignIn role="supplier" embedded initial={verification} onBack={() => setVerification(undefined)}
                verify={async (mobile, code) => {
                  const draft = { mobile, form };
                  verifiedSignupDraft = draft;
                  try {
                    await authenticate(() => authApi.verifyOTP(mobile, code));
                  } catch (cause) {
                    if (verifiedSignupDraft === draft) verifiedSignupDraft = undefined;
                    throw cause;
                  }
                }} />
            </div> : !existing && !contractAvailable ? <div className="grid gap-3">
              {contractsPending ? <div role="status" aria-label="دریافت قرارداد" className="h-14 animate-pulse rounded-lg bg-[var(--shop-soft)]" />
                : <>
                  {contractError && <p role="alert" className="text-sm text-rose-800">{contractError}</p>}
                  <button type="button" className="partner-link" disabled={readingContract} onClick={() => void refreshContract()}>
                    {readingContract ? 'در حال بررسی قرارداد…' : <>بررسی دوباره<span className="sr-only">ٔ وضعیت قرارداد</span></>}
                  </button>
                </>}
              {!currentUser && <button type="button" onClick={openSignIn} className="partner-link">ورود به پنل تأمین‌کننده</button>}
            </div> : <>
              <form onSubmit={submit} aria-busy={loading} onFocus={()=>record('signup_started','supplier','registration')}>
                <fieldset disabled={loading} className="min-w-0 space-y-3">
                  <div className={existing ? '' : 'grid min-w-0 gap-3 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2'}>
                    {!existing && field('companyName', 'نام شرکت یا برند', 'text', 'organization', true)}
                    {currentUser ? <p className="self-center text-sm">حساب فعلی <bdi dir="ltr">{toPersianDigits(currentUser.mobile)}</bdi></p>
                      : field('phone', 'شمارهٔ موبایل', 'tel', 'tel-national', true)}
                  </div>
                  {existing ? <>
                    <p id="signup-problem" role="status">{problem.text}</p>
                    <button type="submit" className="partner-cta w-full">
                      {loading ? 'در حال درخواست کد…' : 'دریافت کد ورود برای همین شماره'}<ArrowLeft size={17} aria-hidden="true"/>
                    </button>
                    <button type="button" className="partner-link" onClick={() => {
                      setProblem(null);
                      setForm(current => ({ ...current, phone: '' }));
                      setAcceptedContract(null);
                      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#supplier-form input[name="phone"]')?.focus());
                    }}>ثبت‌نام با شمارهٔ دیگر</button>
                  </> : <>
                    {problem && <p id="signup-problem" role="alert">{problem.text}</p>}
                    <details>
                      <summary>اطلاعات تکمیلی (اختیاری)<ChevronDown size={16} aria-hidden="true"/></summary>
                      <div className="grid gap-3 py-2">
                        {!currentUser && field('managerName', 'نام مدیر', 'text', 'name')}
                        {!currentUser && field('email', 'ایمیل', 'email', 'email')}
                        {field('warehouseCity', 'شهر انبار', 'text', 'off')}
                      </div>
                    </details>
                    {contractAvailable && <details ref={contractDetails} className="rounded-lg bg-[var(--shop-soft)] px-3">
                      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-bold">مطالعهٔ قرارداد تأمین‌کننده، نسخهٔ {toPersianDigits(contract.version)} <ChevronDown size={16} aria-hidden="true" /></summary>
                      <ContractReader title="قرارداد همکاری تأمین‌کننده" contract={contract} />
                      <p className="pb-4 text-sm leading-7 whitespace-pre-wrap break-words text-[var(--shop-muted)]">{contract.text}</p>
                    </details>}
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm leading-6">
                      <input type="checkbox" required checked={contractAccepted} disabled={loading || !contractAvailable}
                        onChange={event => setAcceptedContract(event.target.checked ? contract : null)} className="size-4 shrink-0 accent-[var(--shop-forest)]" /> قرارداد تأمین‌کننده را مطالعه کرده‌ام و می‌پذیرم.
                    </label>
                    <button type="submit" disabled={loading || !contractAccepted} className="partner-cta w-full">
                      {phase === 'sms' ? 'در حال درخواست پیامک…' : loading ? 'در حال ثبت‌نام…' : currentUser ? 'افزودن نقش تأمین‌کننده' : 'ثبت‌نام و دریافت کد ورود'}<ArrowLeft size={17} aria-hidden="true"/>
                    </button>
                    {!currentUser && <button type="button" onClick={openSignIn} className="partner-link">ورود به پنل تأمین‌کننده</button>}
                  </>}
                </fieldset>
              </form>
            </>}
      </div>
    </section>
  }/>;
};
