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
import { contractApi, type ContractRevision } from '../../services/contractApi';
import { normalizeIranianMobile, isValidIranianMobile } from '../../utils/validators';
import { prepareSupplierEntry } from '../auth/supplierEntry';
import { partnerLink } from '../../utils/partnerLinks';
import { useVerifiedCapabilities } from '../common/WorkspaceMenu';
import { useAuth } from '../../context/AuthContext';
import { CampaignHeader, CampaignSteps, PartnerQuestions, dropshipperFAQ, panelFAQ } from './PartnerCampaignFrame';

const faqs = [
  ['همکاری با سلرشو برای چه کسانی مناسب است؟', 'اگر تولیدکننده، واردکننده یا عمده‌فروشی و می‌توانی قیمت و موجودی کالاهایت را به‌روز نگه داری، از مسیر تأمین‌کننده شروع کن.'],
  ['برای ثبت اولین کالا چه لازم دارم؟', 'عکس، مشخصات، ابعاد، وزن و قیمت عمده را آماده کن. برای ثبت موجودی اولیه، یک انبار مبدأ فعال هم لازم داری.'],
  ['بعد از ثبت کالا، چه کسی آن را می‌فروشد؟', 'پس از تأیید کالا، فروشنده‌های سلرشو می‌توانند آن را در فروشگاهشان بگذارند و به مشتری معرفی کنند. در پنل خودت می‌توانی سفارش هر کالا را ببینی.'],
  dropshipperFAQ,
  ['می‌توانم از انبار خودم ارسال کنم؟', 'در پنل، از بخش «روش‌های ارسال» درخواست ارسال مستقیم بده. بعد از تأیید می‌توانی از انبار خودت ارسال کنی.'],
  ['پول سفارش‌ها چه زمانی تسویه می‌شود؟', 'پس از تأیید تحویل، تسویه طبق برنامهٔ مالی سلرشو انجام می‌شود. مبلغ و وضعیت هر تسویه را در بخش مالی پنل ببین.'],
  panelFAQ,
];

export const SupplierLandingView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { platformSettings, updateContracts } = useFinance();
  const { setActiveView } = useStoreManager();
  const { error } = useToast();
  const { currentUser, logoutUser, isSessionReady, sessionCheckFailed, retrySessionCheck } = useAuth();
  const roles = useVerifiedCapabilities();
  const member = roles?.includes('supplier');
  const [problem, setProblem] = useState<{ field?: string; text: string; existing?: boolean } | null>(null);
  const existing = problem?.existing === true;
  const mounted = useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [phase, setPhase] = useState<'idle' | 'register' | 'sms'>('idle');
  const loading = phase !== 'idle';
  const [form, setForm] = useState({ companyName: '', managerName: '', phone: '', email: '', warehouseCity: '' });
  React.useEffect(() => {
    if (!isSessionReady || window.location.hash !== '#supplier-form') return;
    const target = document.getElementById('supplier-form');
    target?.focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 760px)').matches) target?.scrollIntoView({ block: 'start' });
  }, [isSessionReady]);
  const [acceptedContract, setAcceptedContract] = useState<ContractRevision | null>(null);
  const [readingContract, setReadingContract] = useState(false);
  const [contractNeedsRefresh, setContractNeedsRefresh] = useState(false);
  const [contractError, setContractError] = useState('');
  const contractDetails = useRef<HTMLDetailsElement>(null);
  const submitting = useRef(false);
  const contract = { version: platformSettings.contracts.supplierContractVersion, text: platformSettings.contracts.supplierContractText };
  const contractAvailable = !contractNeedsRefresh && contract.version > 0 && Boolean(contract.text.trim());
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
    if (submitting.current || (!existing && !contractAccepted) || currentUser || !isSessionReady) return;
    const invalid = (field: string, text: string) => {
      setProblem({ field, text });
      document.querySelector<HTMLInputElement>('#supplier-form input[name="' + field + '"]')?.focus();
    };
    if (!existing && !form.companyName.trim()) return invalid('companyName', 'نام شرکت یا برند را وارد کن.');
    const normalizedPhone = normalizeIranianMobile(form.phone);
    if (!isValidIranianMobile(normalizedPhone)) return invalid('phone', 'شمارهٔ موبایل را با ۰۹ و در ۱۱ رقم وارد کن.');
    submitting.current = true;
    try {
      if (existing) {
        await sendSignInCode(normalizedPhone, false);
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
      });
      if (!mounted.current) return;
      if (!result.success || !result.supplierId) throw new Error('پاسخ ثبت‌نام معتبر نیست.');
      await sendSignInCode(normalizedPhone, true);
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof ApiError && cause.body?.code === 'contract_version_changed') {
        setAcceptedContract(null);
        setContractNeedsRefresh(true);
        error('نسخهٔ قرارداد تغییر کرده است. متن تازه را بخوانید و دوباره تأیید کنید.');
        await refreshContract();
      } else if (cause instanceof ApiError && cause.status === 409) {
        setProblem({ field: 'phone', existing: true, text: 'این شماره موبایل قبلاً ثبت شده است. برای ورود کد بگیر یا شماره را تغییر بده.' });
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
        dir={type === 'text' ? 'rtl' : 'ltr'} value={form[name]}
        placeholder={type === 'tel' ? '۰۹۱۲۳۴۵۶۷۸۹' : undefined}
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

  return <div dir="rtl" className="partner-campaign">
    <CampaignHeader role="supplier" roles={roles} onBack={onBack} />
    <main id="main-content" tabIndex={-1}>
      <section className="partner-cover">
        <div className="partner-wrap partner-hero partner-hero--role">
          <div className="partner-copy">
            <p className="partner-eyebrow">تولیدکنندگان و عمده‌فروشان</p>
            <h1>کالای تو،<br/><em>در ویترین فروشندگان</em></h1>
            <p>کالایت را یک‌بار ثبت کن تا بعد از تأیید، فروشندگان سلرشو بتوانند آن را در فروشگاهشان عرضه کنند. قیمت عمده و موجودی دست توست.</p>
          </div>
          <section id="supplier-form" tabIndex={-1} className="partner-form" aria-labelledby="supplier-form-title">
            <h2 id="supplier-form-title">{member ? 'حساب تأمین‌کنندهٔ تو' : existing ? 'ورود تأمین‌کننده' : 'ثبت‌نام تأمین‌کننده'}</h2>
            {!isSessionReady ? (sessionCheckFailed
              ? <button className="partner-link" onClick={retrySessionCheck}>بررسی دوبارهٔ حساب</button>
              : <div role="status" aria-label="بررسی حساب" className="my-4 h-14 animate-pulse rounded-lg bg-[var(--shop-soft)]" />)
            : currentUser ? <div className="mt-4 grid gap-4">
              <p>{member ? 'قبلاً ثبت‌نام کرده‌ای. از پنلت کالا اضافه کن و سفارش‌ها را ببین.' :
                'حساب فعلی دسترسی تأمین‌کننده ندارد. برای ثبت‌نام با یک شمارهٔ جدید یا ورود به حساب تأمین‌کننده باید از این حساب خارج شوی.'}</p>
              {member ? <button className="partner-cta" onClick={() => setActiveView('supplier_dashboard')}>ورود به پنل تأمین‌کننده <ArrowLeft size={17}/></button>
                : <button className="partner-cta" onClick={logoutUser}>خروج و ادامه با شمارهٔ دیگر</button>}
            </div> : <>
              {!existing && <p className="mt-1">بعد از ثبت‌نام، کد ورود به همین شماره پیامک می‌شود.</p>}
              <form onSubmit={submit} className="mt-4" aria-busy={loading}>
                <fieldset disabled={loading} className="min-w-0 space-y-3">
                  <div className={existing ? '' : 'grid min-w-0 gap-3 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2'}>
                    {!existing && field('companyName', 'نام شرکت یا برند', 'text', 'organization', true)}
                    {field('phone', 'شمارهٔ موبایل', 'tel', 'tel-national', true)}
                  </div>
                  {existing ? <>
                    <p id="signup-problem" role="status">{problem.text}</p>
                    <button type="submit" className="partner-cta w-full">
                      {loading ? 'در حال درخواست کد…' : 'دریافت کد ورود برای همین شماره'}<ArrowLeft size={17}/>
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
                      <summary>نام مدیر، ایمیل و شهر انبار (اختیاری)<ChevronDown size={16}/></summary>
                      <div className="grid gap-3 py-2">
                        {field('managerName', 'نام مدیر', 'text', 'name')}
                        {field('email', 'ایمیل', 'email', 'email')}
                        {field('warehouseCity', 'شهر انبار', 'text', 'off')}
                      </div>
                    </details>
                    <details ref={contractDetails} className="rounded-lg bg-[var(--shop-soft)] px-3" hidden={!contractAvailable}>
                      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-bold">مطالعهٔ قرارداد تأمین‌کننده، نسخهٔ {toPersianDigits(contract.version)} <ChevronDown size={16} aria-hidden="true" /></summary>
                      <p tabIndex={0} className="max-h-52 overflow-y-auto pb-4 text-sm leading-7 whitespace-pre-wrap break-words text-[var(--shop-muted)]">{contract.text}</p>
                    </details>
                    {!contractAvailable && <div className="space-y-2">
                      {contractError && <p role="alert" className="text-sm text-rose-800">{contractError}</p>}
                      <button type="button" className="central-button central-button--outline" disabled={readingContract} onClick={() => void refreshContract()}>
                        {readingContract ? 'در حال دریافت متن قرارداد…' : 'دریافت متن قرارداد'}
                      </button>
                    </div>}
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm leading-6">
                      <input type="checkbox" required checked={contractAccepted} disabled={loading || !contractAvailable}
                        onChange={event => setAcceptedContract(event.target.checked ? contract : null)} className="size-4 shrink-0 accent-[var(--shop-forest)]" /> قرارداد تأمین‌کننده را مطالعه کرده‌ام و می‌پذیرم.
                    </label>
                    <button type="submit" disabled={loading || !contractAccepted} className="partner-cta w-full">
                      {phase === 'sms' ? 'در حال درخواست پیامک…' : loading ? 'در حال ثبت‌نام…' : 'ثبت‌نام و دریافت کد ورود'}<ArrowLeft size={17}/>
                    </button>
                    <button type="button" onClick={openSignIn} className="partner-link">ورود به پنل تأمین‌کننده</button>
                  </>}
                </fieldset>
              </form>
            </>}
          </section>
        </div>
      </section>
      <div className="partner-wrap">
        <section className="partner-block">
          <h2>از معرفی کالا تا تسویه</h2>
          <CampaignSteps role="supplier" />
        </section>
        <section className="partner-block partner-economics">
          <div>
            <h2>قیمت نهایی چطور تعیین می‌شود؟</h2>
            <p className="mt-3">تو قیمت عمده را تعیین می‌کنی. فروشنده روی قیمت پایه سود می‌گذارد و ممکن است قیمت یک کالا در ویترین‌های مختلف متفاوت باشد.</p>
          </div>
          <dl>
            <div><dt>قیمت عمده</dt><dd>مبلغی که برای هر مدل ثبت می‌کنی</dd></div>
            <div><dt>قیمت پایه</dt><dd>قیمت عمده به‌علاوهٔ سهم پلتفرم</dd></div>
            <div><dt>قیمت فروش پیش از تخفیف</dt><dd>قیمت پایه به‌علاوهٔ سود فروشنده</dd></div>
          </dl>
        </section>
        <PartnerQuestions questions={faqs} />
      </div>
    </main>
    <footer className="partner-foot"><div className="partner-wrap">
      <a href={member ? '/supplier' : '#supplier-form'}>{member ? 'پنل تأمین‌کننده' : 'شروع همکاری'} <ArrowLeft size={17}/></a>
      {roles?.includes('seller') ? <a href="/seller">پنل دراپ‌شیپر</a>
        : <a href={partnerLink('/become-seller', location.search)}>می‌خواهم فروشگاه بسازم</a>}
    </div></footer>
  </div>;
};
