import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { StaticPageKey } from '../../context/storeContextTypes';
import { ArrowRight, ShieldCheck, HelpCircle, FileText, Lock, Info, ChevronDown } from 'lucide-react';
import { siteContentApi, type StaticPageContent, type FaqItem } from '../../services/siteContentApi';
import { followStoreLink } from '../../utils/followStoreLink';
import { pathForView } from '../../utils/routing';
import { RouteLoading } from '../common/RouteLoading';
import { useBaleAvailability } from '../BalePayButton';
import { checkoutPaymentNotice, checkoutPaymentTitle } from '../common/helpTexts';

// FIX 14: static pages read the SAME public CMS source live uses
// (GET /api/v1/static-pages) instead of hardcoded texts. The old
// hardcoded licence tab claimed issued اینماد and union codes;
// live's CMS text says both are
// "در دست اقدام" with no codes -- that false claim is deleted here
// by rendering only CMS content. About/terms/privacy/license render
// as paragraphs (split on blank lines); FAQ parses its JSON array.
// Loading/error states appear only on fetch failure; on error a
// retry button is shown and no invented fallback text is rendered.
const TAB_ICONS: Record<string, React.ComponentType<{ className?: string; strokeWidth?: number | string }>> = {
  about: Info,
  terms: FileText,
  privacy: Lock,
  faq: HelpCircle,
  license: ShieldCheck,
};
// Known route keys also have a label for loading and unavailable pages.
const TAB_LABELS: Record<string, string> = {
  about: 'درباره ما',
  terms: 'قوانین و ضمانت',
  privacy: 'حریم خصوصی',
  faq: 'پرسش‌های متداول',
  license: 'مجوزها',
};

function readablePageTitle(page: StaticPageContent) {
  const title = page.title?.trim();
  return title && title.toLowerCase() !== page.key ? title : TAB_LABELS[page.key] ?? title;
}

export const StaticPageView: React.FC<{ onBack: () => void; embedded?: boolean }> = ({ onBack, embedded = false }) => {
  const { staticPageKey, openStaticPage, routeStoreSlug } = useStore();
  const central = !routeStoreSlug;
  const card = central
    ? 'rounded-[var(--shop-radius)] border border-[var(--shop-line)] bg-white'
    : 'rounded-2xl border border-slate-200/90 bg-white shadow-2xs';
  const [pages, setPages] = useState<StaticPageContent[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>(embedded ? 'terms' : staticPageKey || 'about');
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const tabRefs = useRef<Record<string, HTMLElement | null>>({});
  const lastScrolledTab = useRef<string | null>(null);
  // FIX 15: live syncs the active tab when the route's staticPageKey
  // changes (bundle z3) and scrolls the active tab into view; the
  // candidate kept the first tab forever across /about -> /license
  // navigation inside the same view instance.
  useEffect(() => { setActiveTab(embedded ? 'terms' : staticPageKey || 'about'); setOpenFaq(null); }, [embedded, staticPageKey]);
  useEffect(() => {
    if (lastScrolledTab.current === activeTab) return;
    const el = tabRefs.current[activeTab];
    if (!el) return;
    const initialScroll = lastScrolledTab.current === null;
    lastScrolledTab.current = activeTab;
    if (initialScroll && el.parentElement) {
      const tab = el.getBoundingClientRect();
      const row = el.parentElement.getBoundingClientRect();
      if (tab.left >= row.left && tab.right <= row.right) return;
    }
    el.scrollIntoView({ behavior: 'instant', inline: 'center', block: 'nearest' });
  }, [activeTab, pages]);

  const load = () => {
    setLoadError(null);
    siteContentApi.getStaticPages().then(setPages)
      .catch((error: unknown) => {
        setLoadError(error instanceof Error ? error.message : 'خطا در دریافت اطلاعات');
      });
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activePage = pages?.find((p) => p.key === activeTab) || null;
  const showPaymentHelp = !loadError && (activePage?.key === 'faq' || activePage?.key === 'license');
  const baleAvailable = useBaleAvailability(showPaymentHelp);

  const renderParagraphs = (content: string) => (
    <div className={`${card} space-y-3 p-4 text-sm leading-7 sm:p-6`}>
      {!central && activePage && <h2 className="text-sm font-bold text-slate-900">{readablePageTitle(activePage)}</h2>}
      {content.split(/\n\s*\n/).map((para, idx) => (
        <p key={idx}>{para}</p>
      ))}
    </div>
  );

  const renderFaq = (content: string) => {
    let items: FaqItem[] = [];
    try {
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) items = parsed.filter(item => typeof item?.q === 'string' && typeof item?.a === 'string');
    } catch {
      items = [];
    }
    if (!items.length) return <p className={`${card} p-4 text-sm`}>پرسش متداولی برای نمایش ثبت نشده است.</p>;
    return (
      <div className="space-y-2">
        {items.map((f, idx) => (
          <div key={idx} className={`${card} px-3 sm:px-5`}>
            <button type="button" aria-expanded={openFaq === idx} onClick={() => setOpenFaq(openFaq === idx ? null : idx)} className="min-h-11 w-full flex items-center justify-between gap-3 py-2 text-start text-sm font-bold">
              <span>{f.q}</span>
              <ChevronDown className={`size-4 shrink-0 text-[var(--shop-muted,#475569)] ${openFaq === idx ? 'rotate-180' : ''}`} strokeWidth={1.5} aria-hidden="true" />
            </button>
            {openFaq === idx && <p className="border-t border-[var(--shop-line,#e2e8f0)] py-3 text-sm leading-7 text-[var(--shop-muted,#475569)]">{f.a}</p>}
          </div>
        ))}
      </div>
    );
  };

  const Container = embedded ? 'section' : 'main';
  return (
    <Container id={embedded ? undefined : 'main-content'} tabIndex={embedded ? undefined : -1}
      className={embedded ? 'min-w-0' : routeStoreSlug ? "flex-1 flex flex-col bg-[#f8fafc] pb-20 lg:pb-8" : "central-info-page central-wrap"}>
      {embedded ? <h2 className="mb-3 text-base font-extrabold sm:text-lg">شرایط خرید و مرجوعی</h2> : (
        <header className="central-info-heading flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button type="button" onClick={onBack} aria-label="بازگشت به فروشگاه" className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-[var(--shop-soft,#f1f5f9)] text-[var(--shop-forest,#334155)]">
            <ArrowRight className="size-5" strokeWidth={1.5} aria-hidden="true" />
          </button>
          <h1 className={central ? 'central-page-title' : 'text-xl font-black text-slate-900'}>
            {central ? (activePage && readablePageTitle(activePage)) || TAB_LABELS[activeTab] || 'راهنمای خرید' : 'راهنمای خرید'}
          </h1>
        </div>
        </header>
      )}

      {/* Tabs (labels from CMS titles, CMS order) */}
      {!embedded && !!pages?.length && (
        <nav aria-label="راهنمای خرید" className="central-info-tabs flex bg-white border-b border-slate-200 p-1.5 sm:p-2 gap-1 overflow-x-auto text-xs">
          {pages.map((p) => {
            const Icon = TAB_ICONS[p.key] || Info;
            const isCurrent = activeTab === p.key;
            const knownPage = Object.prototype.hasOwnProperty.call(TAB_LABELS, p.key);
            const className = `min-h-11 py-1 px-2 sm:px-2.5 rounded-xl font-bold flex items-center gap-1 shrink-0 ${isCurrent ? 'bg-[var(--shop-forest,var(--color-brand))] text-white' : 'text-[var(--shop-muted,#475569)] hover:bg-[var(--shop-soft,#f1f5f9)]'}`;
            const label = <><Icon className="size-3.5" strokeWidth={1.5} aria-hidden="true" /><span>{readablePageTitle(p)}</span></>;
            if (central && knownPage) {
              const key = p.key as StaticPageKey;
              return <a key={key} ref={el => { tabRefs.current[key] = el; }} href={pathForView('static_page', { staticPageKey: key })}
                onClick={event => followStoreLink(event, () => openStaticPage(key))} aria-current={isCurrent ? 'page' : undefined}
                className={className}>{label}</a>;
            }
            return (
              <button
                key={p.key}
                ref={(el) => { tabRefs.current[p.key] = el; }}
                type="button"
                aria-pressed={isCurrent}
                onClick={() => {
                  if (knownPage) openStaticPage(p.key as StaticPageKey);
                  else { setActiveTab(p.key); setOpenFaq(null); }
                }}
                className={className}
              >
                {label}
              </button>
            );
          })}
        </nav>
      )}

      <div className={embedded ? 'w-full' : 'central-info-content p-3.5 w-full lg:max-w-4xl xl:max-w-5xl lg:px-8 lg:mx-auto'}>
        {loadError && (
          <div className={`${card} space-y-3 p-5 text-center text-sm`}>
            <p role="alert">{loadError}</p>
            <button onClick={load} type="button" className={central ? 'central-button' : 'min-h-11 rounded-xl bg-slate-900 px-4 font-bold text-white'}>
              تلاش مجدد
            </button>
          </div>
        )}
        {!loadError && !pages && (
          <RouteLoading label="در حال بارگذاری راهنمای خرید…" />
        )}
        {!loadError && pages && !activePage && <p className={`${card} p-5 text-sm`}>این صفحه در حال حاضر منتشر نشده است.</p>}
        {showPaymentHelp && (
          <section aria-label={checkoutPaymentTitle} className={card + ' mb-3 p-4 sm:p-5'}>
            <h2 className="mb-1 font-bold">{checkoutPaymentTitle}</h2>
            <p className="text-sm leading-7">{checkoutPaymentNotice(baleAvailable)}</p>
          </section>
        )}
        {!loadError && pages && activePage && activePage.key === 'faq' && renderFaq(activePage.content)}
        {!loadError && pages && activePage && activePage.key !== 'faq' && renderParagraphs(activePage.content)}
      </div>
    </Container>
  );
};
