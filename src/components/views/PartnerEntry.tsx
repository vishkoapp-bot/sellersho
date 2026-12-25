import { lazy, Suspense, useEffect } from 'react';
import { useStoreManager } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { headForView, setDocumentHead } from '../../seo/seo';
import { SellerSignIn } from '../auth/PartnerSignIn';
import { SupplierAuthGuard } from '../supplier/SupplierAuthGuard';
import { RouteLoading } from '../common/RouteLoading';
import { DropshipperLandingView, SupplierLandingView } from './partnerRoutes';

const SellerOnboardingModal = lazy(() => import('../SellerOnboardingModal').then(m => ({ default: m.SellerOnboardingModal })));

// For cold ad clicks and guest logins only. Never render a dashboard, checkout
// or store-scoped component before StoreProvider has resolved the real store.
export default function PartnerEntry() {
  const { activeView, setActiveView, isSellerModalOpen, setIsSellerModalOpen } = useStoreManager();
  const { isSessionReady, sessionCheckFailed, retrySessionCheck } = useAuth();
  const home = () => setActiveView('customer');
  useEffect(() => { setDocumentHead(headForView(activeView)); }, [activeView]);
  const sellerLogin = activeView === 'seller_dashboard';
  const supplierLogin = activeView === 'supplier_dashboard';
  if (!isSessionReady && (sellerLogin || supplierLogin || isSellerModalOpen)) {
    if (!sessionCheckFailed) return <RouteLoading label="بررسی حساب" screen />;
    return <main className="central-site grid min-h-dvh place-content-center justify-items-center gap-4 p-5 text-center" dir="rtl">
      <p role="alert">بررسی حساب انجام نشد. اتصال اینترنت را بررسی کن.</p>
      <button type="button" className="central-button" onClick={retrySessionCheck}>تلاش مجدد</button>
      <button type="button" className="central-button central-button--outline"
        onClick={() => isSellerModalOpen ? setIsSellerModalOpen(false) : home()}>بازگشت</button>
    </main>;
  }
  if (sellerLogin) return <SellerSignIn onBack={home} />;
  if (supplierLogin) return <SupplierAuthGuard onBackToCustomerSite={home}>{null}</SupplierAuthGuard>;
  return <div dir="rtl" className="central-site min-h-dvh">
    {activeView === 'supplier_landing'
      ? <SupplierLandingView onBack={home} />
      : <DropshipperLandingView onBack={home} />}
    {isSellerModalOpen && activeView === 'dropshipper_landing' &&
      <Suspense fallback={<RouteLoading label="آماده‌سازی فرم" />}><SellerOnboardingModal /></Suspense>}
  </div>;
}
