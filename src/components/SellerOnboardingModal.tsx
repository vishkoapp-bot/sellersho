import { storePublicUrlPrefix } from '../utils/routing';
import React, { useState, useEffect, useRef } from 'react';
import { chosenProduct, chosenProductHint } from '../services/partnerProductChoice';
import { productDisplayImage } from '../utils/productImage';
import { useStoreManager } from '../context/StoreContext';
import { useFinance } from '../context/FinanceContext';
import { toPersianDigits } from '../utils/formatters';
import { useToast } from '../context/ToastContext';
import { Store as StoreType } from '../types';
import { storeApi } from '../services/storeApi';
import { isUsableContract } from '../services/contractApi';
import { ApiError, isMockMode } from '../services/apiClient';
import { isValidIranianMobile } from '../utils/validators';
import { SellerStep1 } from './SellerStep1';
import { SellerStep2 } from './SellerStep2';
import { X, Store, ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useAuth } from '../context/AuthContext';
import { makeSellerOnboardingForm, makeSellerSignatureCode, useSellerOnboardingDraft, type SellerContractConsent } from '../context/SellerOnboardingContext';
import { AuthModal } from './auth/AuthModal';
import { ContractReader } from './common/ContractReader';

export const SellerOnboardingModal: React.FC = () => {
  const { isSellerModalOpen, setIsSellerModalOpen, setCurrentStore, addStore, setActiveView } = useStoreManager();
  const { platformSettings, updateContracts, contractsPending } = useFinance();
  const { refreshToken, isAuthenticated, currentUser } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const { error: toastError } = useToast();
  const draft = useSellerOnboardingDraft();
  const [localStep, setLocalStep] = useState<1 | 2 | 3 | 4>(1);
  const [localFormData, setLocalFormData] = useState(makeSellerOnboardingForm);
  const [localAcceptedContract, setLocalAcceptedContract] = useState<SellerContractConsent | null>(null);
  const step = draft?.step ?? localStep;
  const setStep = draft?.setStep ?? setLocalStep;
  const formData = draft?.formData ?? localFormData;
  const setFormData = draft?.setFormData ?? setLocalFormData;
  const acceptedContract = draft ? draft.acceptedContract : localAcceptedContract;
  const setAcceptedContract = draft?.setAcceptedContract ?? setLocalAcceptedContract;
  const contract = { version: platformSettings.contracts.sellerContractVersion, text: platformSettings.contracts.sellerContractText };
  const [contractNeedsRefresh, setContractNeedsRefresh] = useState(false);
  const [refreshingContract, setRefreshingContract] = useState(false);
  const contractAvailable = !contractNeedsRefresh && isUsableContract(contract);
  const contractAccepted = contractAvailable && acceptedContract?.version === contract.version && acceptedContract?.text === contract.text;

  const [unavailableSlug, setUnavailableSlug] = useState('');
  const [createdStore, setCreatedStore] = useState<StoreType | null>(null);
  const [creating, setCreating] = useState(false);
  const creationInFlight = useRef(false);

  const [localSignatureCode, setLocalSignatureCode] = useState('');
  const signatureCode = draft?.signatureCode ?? localSignatureCode;
  useEffect(() => {
    if (isSellerModalOpen && !draft) setLocalSignatureCode(makeSellerSignatureCode());
    if (!isSellerModalOpen && !draft) setLocalAcceptedContract(null);
  }, [isSellerModalOpen, draft]);

  const authSucceeded = useRef(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  useEffect(() => {
    if (isSellerModalOpen && !isMockMode() && !isAuthenticated) setIsAuthModalOpen(true);
  }, [isSellerModalOpen, isAuthenticated]);

  const reducedMotion = useReducedMotion();
  const showingWizard = isSellerModalOpen && (isMockMode() || isAuthenticated && !isAuthModalOpen);
  const title = useRef<HTMLHeadingElement>(null);
  const sellerCampaign = typeof window !== 'undefined' && /^\/become-seller\/?$/.test(window.location.pathname);
  const focusGuideOnClose = useRef(false);
  function focusGuide() {
    const guide = document.getElementById('guide-request');
    if (!guide) return false;
    history.replaceState(history.state, '', '#guide-request');
    guide.focus({ preventScroll: true });
    guide.scrollIntoView({ block: 'start', behavior: 'instant' });
    return true;
  }
  const initializedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!showingWizard) return;
    const previousFocus = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      if (focusGuideOnClose.current) {
        focusGuideOnClose.current = false;
        if (focusGuide()) return;
      }
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [showingWizard]);
  useEffect(() => {
    if (!showingWizard) return;
    if (step === 1 && unavailableSlug) document.getElementById('onboarding-store-slug')?.focus();
    else title.current?.focus({ preventScroll: true });
  }, [showingWizard, step, unavailableSlug]);
  useEffect(() => {
    if (!showingWizard || !currentUser || initializedFor.current === currentUser.id) return;
    initializedFor.current = currentUser.id;
    const name = currentUser.fullName?.trim();
    if (name && name !== 'کاربر جدید' && !isValidIranianMobile(name)) {
      setFormData(previous => previous.ownerName ? previous : { ...previous, ownerName: name });
    }
  }, [showingWizard, currentUser, setFormData]);

  // Registration grants the seller capability in the same transaction. Let
  // the normal session refresh verify it before entering the protected view.
  const entered = useRef(false);
  useEffect(() => {
    if (!isSellerModalOpen) { entered.current = false; return; }
    if (step !== 4 || entered.current || (!isMockMode() && !currentUser?.capabilities?.includes('seller'))) return;
    entered.current = true;
    if (createdStore) setCurrentStore(createdStore);
    setFormData(makeSellerOnboardingForm());
    setStep(1);
    setIsSellerModalOpen(false);
    // A campaign-chosen product keeps the catalog picker (highlighted);
    // everyone else enters the goal-based add-product flow.
    setActiveView('seller_dashboard', chosenProduct()
      ? { sellerTab: 'catalog' }
      : { sellerTab: 'catalog', sellerFlow: 'add' });
  }, [createdStore, currentUser, isSellerModalOpen, setActiveView, setCurrentStore, setFormData, setIsSellerModalOpen, setStep, step]);

  if (!isSellerModalOpen) return null;
  if (!isMockMode() && (!isAuthenticated || isAuthModalOpen)) {
    const returningOnly = sellerCampaign && !contractsPending && !contractAvailable;
    const selection = chosenProductHint();
    const phoneTitle = returningOnly ? 'ورود به پنل فروشنده'
      : selection?.title ? 'اولین محصول فروشگاهت رو انتخاب کردی!' : 'برای ساخت فروشگاهت شماره موبایلت رو وارد کن';
    return (
      <AuthModal
        isOpen
        central
        roleTitle={sellerCampaign ? phoneTitle : 'برای افتتاح فروشگاه ابتدا وارد حساب کاربری شوید'}
        intro={selection?.title && !returningOnly ? <div className="flex items-center gap-3 rounded-xl bg-brand-soft p-3 text-sm leading-6">
          {selection.imageUrl && <img width={56} height={56} src={productDisplayImage(selection.imageUrl)} alt=""
            className="size-14 shrink-0 rounded-lg bg-white object-contain" onError={event => { event.currentTarget.hidden = true; }} />}
          <div className="min-w-0">
            <p className="break-words font-bold text-brand-deep">{selection.title}</p>
            <p>شماره موبایلت رو وارد کن تا ساخت فروشگاهت رو ادامه بدی.</p>
            {selection.samplePercent !== undefined && <p>درصد نمونهٔ ماشین‌حساب {toPersianDigits(selection.samplePercent)}٪ است. قیمت و موجودی را بعد از ورود بررسی می‌کنیم.</p>}
          </div>
        </div> : undefined}
        requestLabel={sellerCampaign ? (returningOnly ? 'دریافت کد ورود' : 'دریافت کد و ادامه') : undefined}
        phoneNotice={returningOnly ? <div className="text-sm leading-7">
          <p role="status">اگر فروشگاه داری، با شمارهٔ ثبت‌شده وارد شو. ساخت فروشگاه جدید تا تأیید قرارداد فعال نیست. می‌تونی فعلاً راهنمای شروع رو بگیری.</p>
          <button type="button" aria-controls="guide-request" className="min-h-11 font-bold underline underline-offset-4"
            onClick={()=>{
              setIsAuthModalOpen(false);
              setIsSellerModalOpen(false);
              requestAnimationFrame(focusGuide);
            }}>دریافت راهنمای شروع فروش</button>
        </div> : undefined}
        disableAutoNavigate
        onClose={() => {
          setIsAuthModalOpen(false);
          if (!authSucceeded.current) setIsSellerModalOpen(false);
          authSucceeded.current = false;
        }}
        onSuccess={(user) => {
          authSucceeded.current = true;
          setIsAuthModalOpen(false);
          if (user.capabilities?.includes('seller')) {
            setIsSellerModalOpen(false);
            setActiveView('seller_dashboard', chosenProduct() ? { sellerTab: 'catalog' } : undefined);
          }
        }}
      />
    );
  }

  const refreshContract = async () => {
    setRefreshingContract(true);
    try {
      updateContracts(await storeApi.getSellerContract());
      setContractNeedsRefresh(false);
    } catch {
      toastError('دریافت متن قرارداد انجام نشد. دوباره تلاش کنید.');
    } finally {
      setRefreshingContract(false);
    }
  };

  const handleNext = async () => {
    if (creationInFlight.current) return;
    if (step === 1) {
      // SellerStep1 validates and focuses fields before submitting.
      // Only the demo stores categories locally. Live assortment is set in the catalog.
      setStep(isMockMode() ? 2 : 3);
    } else if (step === 2) {
      setStep(3);
    } else if (step === 3) {
      if (!contractAccepted) {
        toastError('مطالعه و پذیرش شرایط قرارداد جهت افتتاح فروشگاه الزامی است.');
        return;
      }
      const newStore: StoreType = {
        id: `store-${Date.now()}`,
        name: formData.storeName,
        slug: formData.slug.toLowerCase().trim(),
        ownerType: 'dropshipper',
        ownerName: formData.ownerName.trim(),
        tagline: `ویترین اختصاصی ${formData.storeName} با ضمانت ارسال انبار مرکزی`,
        profitMarginPercent: 0,
        description: `فروشگاه مستقل ${formData.storeName} تحت بستر یکپارچه دراپ‌شیپینگ.`,
        activeCategories: formData.categories,
        totalSales: 0,
        monthlyRevenueEstimate: 0,
        activePlanId: 'base',
        signedContractVersion: contract.version,
      };
      let createdStore = newStore;
      if (!isMockMode()) {
        creationInFlight.current = true;
        setCreating(true);
        try {
          createdStore = await storeApi.registerStore({
            storeName: formData.storeName.trim(),
            slug: formData.slug.toLowerCase().trim(),
            ownerName: formData.ownerName.trim(),
            referralCode: formData.referralCode?.trim() || undefined,
            acceptedContractVersion: contract.version,
          });
        } catch (err) {
          if (err instanceof ApiError && err.status === 409 && (err.body?.code === 'store_slug_taken' || err.body?.error === 'Store slug already taken')) {
            setUnavailableSlug(formData.slug.trim());
            setAcceptedContract(null);
            toastError('این نامک فروشگاه قبلاً گرفته شده است. یک نشانی دیگر انتخاب کن.');
            setStep(1);
          } else if (err instanceof ApiError && err.status === 409 &&
            (err.body?.code === 'store_plan_limit' || (typeof err.body?.error === 'string' && err.body.error.startsWith('Store limit reached for your plan')))) {
            toastError('به سقف تعداد فروشگاه در طرح فعلی رسیده‌اید.');
          } else if (err instanceof ApiError && err.body?.code === 'contract_unavailable') {
            setAcceptedContract(null);
            setContractNeedsRefresh(true);
            updateContracts({ sellerContractText: '' });
          } else if (err instanceof ApiError && err.status === 409 && err.body?.code === 'contract_version_changed') {
            setAcceptedContract(null);
            setContractNeedsRefresh(true);
            updateContracts({ sellerContractText: '' });
            toastError('نسخهٔ قرارداد تغییر کرده است. متن جدید را بخوانید و دوباره تأیید کنید.');
            await refreshContract();
          } else if (err instanceof ApiError && err.body?.code === 'seller_access_restricted') {
            toastError(err.message);
          } else {
            toastError(err instanceof ApiError && err.status === 401
              ? 'برای افتتاح فروشگاه ابتدا وارد شوید'
              : 'افتتاح فروشگاه انجام نشد. لطفاً دوباره تلاش کنید.');
          }
          return;
        } finally {
          creationInFlight.current = false;
          setCreating(false);
        }
      }
      addStore(createdStore);
      setCurrentStore(createdStore);
      setCreatedStore(createdStore);
      draft?.setNewStoreId(createdStore.id);
      setStep(4);
      if (!isMockMode()) {
        setRefreshing(true);
        void refreshToken().catch(() => {
          toastError('ویترین ساخته شد. برای دسترسی به پنل، نشست را دوباره بررسی کنید یا دوباره وارد حساب شوید.');
        }).finally(() => setRefreshing(false));
      }
    }
  };

  const dismiss = () => {
    if (creationInFlight.current) return;
    if (step === 4) {
      setFormData(makeSellerOnboardingForm());
      setStep(1);
    }
    setIsSellerModalOpen(false);
  };

  const handleFinish = () => {
    if (!isMockMode() && !currentUser?.capabilities?.includes('seller')) {
      setRefreshing(true);
      void refreshToken().catch(() => toastError('دریافت دسترسی انجام نشد. دوباره تلاش کنید.')).finally(() => setRefreshing(false));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-[#172d26]/55 backdrop-blur-[2px]">
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, scale: 0.985, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="seller-onboarding-title"
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); dismiss(); return; }
          if (event.key !== 'Tab') return;
          const items = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled,a[href],[tabindex="0"]');
          const first = items[0], last = items[items.length - 1];
          if (event.shiftKey && (event.target === first || event.target === title.current)) {
            event.preventDefault(); last?.focus();
          } else if (!event.shiftKey && event.target === last) {
            event.preventDefault(); first?.focus();
          }
        }}
        className="bg-white text-[var(--shop-ink,#172d26)] rounded-[var(--shop-radius-lg,24px)] max-w-xl w-full min-w-0 overflow-hidden shadow-lg border border-[var(--shop-line,#dde2d7)] flex flex-col max-h-[calc(100dvh-2rem)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--shop-line,#dde2d7)] bg-[var(--shop-soft,#edf2e9)] p-4 sm:p-5">
          <div className="flex items-center gap-2.5">
            <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-[var(--shop-forest,#164638)] text-white">
              <Store className="w-5 h-5"  strokeWidth={1.5}/>
            </div>
            <div>
              <h3 id="seller-onboarding-title" ref={title} tabIndex={-1} className="font-extrabold text-base outline-none">
                {step === 1 ? 'مشخصات فروشگاه' : step === 2 ? 'انتخاب دسته‌بندی' : step === 3 ? 'بررسی و تأیید قرارداد' : 'فروشگاه آماده است'}
              </h3>
              {step < 4 && <p className="mt-1 text-sm text-[var(--shop-muted,#4f6359)]">مرحله {toPersianDigits(isMockMode() || step === 1 ? step : step - 1)} از {isMockMode() ? '۳' : '۲'}</p>}
            </div>
          </div>
          <button
            type="button"
            aria-label="بستن افتتاح فروشگاه"
            disabled={creating}
            onClick={dismiss}
            className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--shop-forest,#164638)] hover:bg-white"
          >
            <X className="w-5 h-5"  strokeWidth={1.5}/>
          </button>
        </div>

        {/* Content Body */}
        <div key={step} className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {step === 1 && <SellerStep1 formData={formData} setFormData={setFormData} unavailableSlug={unavailableSlug} onNext={handleNext} />}
          {step === 2 && <SellerStep2 formData={formData} setFormData={setFormData} />}
          {step === 3 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-1 text-sm">
                <strong className="break-all">{formData.storeName}</strong>
                <bdi dir="ltr" className="break-all font-mono text-xs text-[var(--ui-muted)]">{storePublicUrlPrefix()}{formData.slug}</bdi>
              </div>
              <div className="flex items-center gap-2 text-[var(--shop-forest,#164638)]">
                <ShieldCheck className="w-5 h-5"  strokeWidth={1.5}/>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="font-bold text-sm">قرارداد همکاری دراپ‌شیپینگ</h4>
                  <span className="shrink-0 rounded-md bg-[var(--shop-soft,#edf2e9)] px-2 py-0.5 text-xs font-bold text-[var(--shop-forest,#164638)]">
                    {contractAvailable ? `نسخه ${toPersianDigits(contract.version)}` : 'در انتظار انتشار'}
                  </span>
                </div>
              </div>

              {contractAvailable ? (
                <div className="space-y-2">
                  <p className="text-sm leading-7">پس از مطالعه، پذیرش قرارداد را مشخص کن. فروشگاه فقط بعد از تأیید و ثبت موفق ساخته می‌شود.</p>
                  <ContractReader title="قرارداد همکاری فروشنده" contract={contract} />
                  <div aria-label="متن قرارداد" role="region" className="rounded-xl border border-[var(--shop-line,#dde2d7)] bg-[var(--shop-bg,#f8f6ef)] p-3 text-sm leading-7 whitespace-pre-wrap break-words">
                    {contract.text}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p role="status" className="text-sm leading-7">متن تأییدشدهٔ قرارداد فعلاً در دسترس نیست. افتتاح فروشگاه پس از دریافت و پذیرش قرارداد انجام می‌شود.</p>
                  {sellerCampaign && <button type="button" aria-controls="guide-request"
                    className="central-button w-full min-h-11"
                    disabled={creating} onClick={() => {
                      focusGuideOnClose.current = true;
                      dismiss();
                    }}>
                    دریافت راهنمای شروع فروش
                  </button>}
                  <button type="button" className="central-button central-button--outline" disabled={refreshingContract}
                    onClick={() => void refreshContract()}>
                    {refreshingContract ? 'در حال دریافت متن قرارداد…' : 'دریافت متن قرارداد'}
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs leading-5 text-[var(--shop-muted,#4f6359)]">
                <span>تاریخ بررسی {new Date().toLocaleDateString('fa-IR')}</span>
                <span>شناسهٔ موقت فرم <bdi dir="ltr" className="font-mono">SIG-DRP-{signatureCode}</bdi></span>
              </div>

              <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={contractAccepted}
                  disabled={creating || !contractAvailable}
                  onChange={(e) => setAcceptedContract(e.target.checked ? contract : null)}
                  className="w-4 h-4 accent-[var(--shop-forest,#164638)] rounded mt-0.5 cursor-pointer"
                />
                <span className="text-sm text-slate-800 leading-7 font-semibold">
                  متن کامل قرارداد همکاری تجاری دراپ‌شیپینگ را مطالعه نموده و کلیه تعهدات حقوقی و مالی آن را می‌پذیرم.
                </span>
              </label>
            </div>
          )}
          {step === 4 && <p role="status" className="text-sm leading-7">{refreshing ? 'در حال باز کردن بخش انتخاب کالا…' : 'فروشگاه ثبت شده است. برای ورود به پنل، دسترسی حساب را دوباره بررسی کنید.'}</p>}
        </div>

        {/* Footer Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--shop-line,#dde2d7)] bg-[var(--shop-bg,#f8f6ef)] p-4">
          {step > 1 && step < 4 ? (
            <button
              type="button"
              disabled={creating}
              onClick={() => setStep(step === 3 && isMockMode() ? 2 : 1)}
              className="central-button central-button--outline max-[499px]:!px-3"
              aria-label="مرحله قبلی"
            >
              <ArrowRight className="w-4 h-4"  strokeWidth={1.5}/>
              <span className="max-[499px]:sr-only">مرحله قبلی</span>
            </button>
          ) : null}

          {step < 4 ? (
            <button
              type={step === 1 ? 'submit' : 'button'}
              form={step === 1 ? 'seller-details' : undefined}
              disabled={creating || step === 3 && !contractAccepted}
              onClick={step === 1 ? undefined : handleNext}
              className="central-button ms-auto disabled:opacity-55 max-[499px]:min-w-0 max-[499px]:flex-1 max-[499px]:!px-2 max-[499px]:!text-[13px]"
            >
              <span>{creating ? 'در حال افتتاح…' : step === 3 ? 'امضای دیجیتال و افتتاح فروشگاه' : 'مرحله بعدی'}</span>
              <ArrowLeft className="w-4 h-4"  strokeWidth={1.5}/>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleFinish}
              disabled={refreshing}
              className="central-button w-full"
            >
              {refreshing ? 'در حال آماده‌سازی پنل…' : 'بررسی دوبارهٔ دسترسی پنل'}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
};
