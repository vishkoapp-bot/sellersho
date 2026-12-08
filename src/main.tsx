import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RouteLoading } from './components/common/RouteLoading';
import { parsePathname, pathForStoreDomain, shouldLookupStoreDomain } from './utils/routing';
import './index.css';
import './utils/webVitals'; // OBS-01 (D-08): browser-local web-vitals measurement, no network send.

async function bootstrap() {
  const root = ReactDOM.createRoot(document.getElementById('root')!);
  try {
    let slug: string | undefined;
    if (shouldLookupStoreDomain(window.location.hostname)) {
      root.render(<RouteLoading label="در حال بارگذاری فروشگاه…" screen />);
      const response = await fetch('/api/v1/domain-store', { signal: AbortSignal.timeout(8000) });
      if (response.ok) {
        ({ slug } = await response.json() as { slug: string });
      } else if (response.status !== 404) {
        throw new Error('فروشگاه در حال حاضر در دسترس نیست.');
      }
    }
    const { pathname: currentPath, search, hash } = window.location;
    const isSellerPanel = parsePathname(currentPath, search).view === 'seller_dashboard';
    const path = slug && !isSellerPanel ? pathForStoreDomain(currentPath, slug) : currentPath;
    if (path !== currentPath) window.history.replaceState(null, '', path + search + hash);
    root.render(<React.StrictMode><ErrorBoundary><App /></ErrorBoundary></React.StrictMode>);
  } catch {
    root.render(<main dir="rtl" className="mx-auto max-w-md space-y-4 p-8 text-center"><p>ارتباط با فروشگاه برقرار نشد.</p><button onClick={() => window.location.reload()} className="rounded-xl bg-teal-700 px-4 py-2 text-white">تلاش مجدد</button></main>);
  }
}
void bootstrap();
