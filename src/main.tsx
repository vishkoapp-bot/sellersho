import React from 'react';
import ReactDOM from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RouteLoading } from './components/common/RouteLoading';
import { parsePathname, pathForStoreDomain, shouldLookupStoreDomain } from './utils/routing';
import { resolveDomainStore } from './services/domainStoreApi';
import { earlyPartnerLink } from './utils/partnerLinks';
import './index.css';
import './utils/webVitals'; // OBS-01 (D-08): browser-local web-vitals measurement, no network send.

async function bootstrap() {
  const element = document.getElementById('root')!;
  const lookup = shouldLookupStoreDomain(window.location.hostname);
  // The primary server opts in by serving the existing Join document.
  // Never infer the campaign from '/' alone: shops and previews share it.
  const partnerDocument = !lookup && element.hasAttribute('data-partner-join');
  const campaignHome = partnerDocument && location.pathname === '/' &&
    !['#products-section', '#category', '#Campaign_Home'].includes(location.hash);
  const partnerRole = element.getAttribute('data-partner-entry');
  const hasPublicMarkup = (partnerDocument && (campaignHome || /^\/join\/?$/.test(location.pathname))) ||
    (!lookup && import.meta.env.VITE_USE_MOCK !== 'true' && !!partnerRole &&
      ['become-seller','become-supplier'].includes(partnerRole) && location.pathname.replace(/\/$/, '') === '/'+partnerRole);
  const root = hasPublicMarkup ? null : ReactDOM.createRoot(element);
  try {
    let slug: string | undefined;
    if (lookup && root) {
      root.render(<RouteLoading label="در حال بارگذاری فروشگاه…" screen />);
      slug = (await resolveDomainStore())?.slug;
    }
    const earlyLink = !slug && earlyPartnerLink(location, document.referrer);
    if (earlyLink) history.replaceState(history.state, '', earlyLink);
    const { pathname: currentPath, search, hash } = window.location;
    const isSellerPanel = parsePathname(currentPath, search).view === 'seller_dashboard';
    const path = slug && !isSellerPanel ? pathForStoreDomain(currentPath, slug) : currentPath;
    if (path !== currentPath) window.history.replaceState(null, '', path + search + hash);
    const publicJoin = partnerDocument && hasPublicMarkup;
    const Root = publicJoin
      ? (await import('./components/views/partnerRoutes')).JoinEntry
      : (await import('./App')).default;
    const app = <React.StrictMode><ErrorBoundary><Root /></ErrorBoundary></React.StrictMode>;
    if (root) root.render(app);
    else ReactDOM.hydrateRoot(element, app);
  } catch {
    (root ?? ReactDOM.createRoot(element)).render(<main dir="rtl" className="mx-auto max-w-md space-y-4 p-8 text-center"><p>ارتباط با فروشگاه برقرار نشد.</p><button onClick={() => window.location.reload()} className="rounded-xl bg-teal-700 px-4 py-2 text-white">تلاش مجدد</button></main>);
  }
}
void bootstrap();
