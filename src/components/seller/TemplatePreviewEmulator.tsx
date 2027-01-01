import { FallbackImage } from '../common/FallbackImage';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Monitor, Smartphone } from 'lucide-react';
import { StorefrontPreviewProvider } from '../../context/StoreContext';
import { ShoppingBag, Menu, User } from 'lucide-react';
import { StorefrontSearch } from '../storefront/StorefrontSearch';
import { StorefrontAnnouncement } from '../storefront/StorefrontAnnouncement';
import { StorefrontLinks } from '../storefront/StorefrontLinks';
import { storeDisplayName, storeLogo } from '../storefront/templates/templateContent';
import { HelpExplainer } from '../common/HelpExplainer';
import { StorefrontTemplate } from '../storefront/templates/TemplateRegistry';
import { orderedEnabledSections, resolveTemplateConfig } from '../storefront/templates/templateTypes';
import type { StorefrontTemplateProps } from '../storefront/templates/templateTypes';

export interface TemplatePreviewEmulatorProps extends StorefrontTemplateProps {
  templateId: string;
  activeSection?: string;
  previewSlide?: { index: number };
  faqItems: { q: string; a: string }[];
}

const DESKTOP_STAGE_WIDTH = 1280;
const DESKTOP_STAGE_HEIGHT = 800;
const PREVIEW_DOCUMENT = '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"></head><body></body></html>';
const PREVIEW_STYLES = 'style, link[rel="stylesheet"]';
const ignoreStorefrontAction = () => {};

export const TemplatePreviewEmulator: React.FC<TemplatePreviewEmulatorProps> = ({
  templateId,
  activeSection,
  previewSlide,
  store,
  products,
  accentColor,
  config,
  categories,
  faqItems,
}) => {
  const [device, setDevice] = useState<'mobile' | 'desktop'>('mobile');
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const [stageWrapWidth, setStageWrapWidth] = useState(0);
  const [frameDocument, setFrameDocument] = useState<Document | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [catalogBrandRequest, setCatalogBrandRequest] = useState<{ brand: string; nonce: number } | null>(null);

  useLayoutEffect(() => {
    const el = stageWrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setStageWrapWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!frameDocument) return;
    const hostHead = stageWrapRef.current?.ownerDocument.head;
    if (!hostHead) return;
    // Vite loads a template's stylesheet when its lazy component is rendered.
    // Mirror the app styles into the frame so the template uses its own viewport.
    const syncStyles = () => {
      for (const previous of frameDocument.head.querySelectorAll(PREVIEW_STYLES)) previous.remove();
      frameDocument.head.append(...[...hostHead.querySelectorAll(PREVIEW_STYLES)].map(style => style.cloneNode(true)));
    };
    syncStyles();
    const observer = new MutationObserver(syncStyles);
    observer.observe(hostHead, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [frameDocument]);

  useLayoutEffect(() => {
    if (!frameDocument?.defaultView || !activeSection) return;
    const aliases: Record<string, string> = { allProducts: 'products', heroSlides: 'hero', promo: 'banners' };
    const otherBlocks: Record<string, string> = {
      ...((templateId !== 'tpl-modern-1' && templateId !== 'tpl-tech-1') ? {trustStrip: 'store-trust-badges'} : {}), testimonials: 'store-testimonials', categoryGrid: 'store-category-cards',
      collections: 'store-collections', brands: 'store-brands',
    };
    const section = otherBlocks[activeSection]
      ? frameDocument.querySelector('[data-testid="' + otherBlocks[activeSection] + '"]')
      : frameDocument.getElementById(aliases[activeSection] || activeSection);
    if (!section) return;
    // Keep the dashboard stationary when a section is opened from the editor.
    const view = frameDocument.defaultView;
    const header = frameDocument.querySelector('header')?.getBoundingClientRect().height ?? 0;
    const top = activeSection === 'announcement' || activeSection === 'hero'
      ? 0 : view.scrollY + section.getBoundingClientRect().top - header - 12;
    view.scrollTo({ top, behavior: 'instant' });
  }, [activeSection, frameDocument, device, templateId]);

  const desktopScale = Math.min(1, Math.max(0, stageWrapWidth - 2) / DESKTOP_STAGE_WIDTH);
  const resolvedConfig = resolveTemplateConfig(templateId, config);
  const modern = (templateId === 'tpl-modern-1' || templateId === 'tpl-tech-1');
  const logo = storeLogo(store, resolvedConfig.custom);
  const hasCatalogue = orderedEnabledSections(resolvedConfig)
    .some(section => section === 'products' || section === 'allProducts');
  const mobile = device === 'mobile';

  return (
    <div className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="merchant-line"><h3>پیش‌نمایش زنده</h3>
          <HelpExplainer title="پیش‌نمایش زنده" text="این نما تغییرات منتشرنشدهٔ تو را نشان می‌دهد. برای بررسی چیدمان در اندازه‌های متفاوت، موبایل یا دسکتاپ را انتخاب کن." />
        </div>
        <div className="merchant-tabs seller-preview-controls" role="group" aria-label="نوع دستگاه پیش‌نمایش">
          <button
            type="button"
            onClick={() => setDevice('mobile')}
            aria-pressed={device === 'mobile'}
            className="merchant-line"
          >
            <Smartphone className="h-4 w-4" strokeWidth={1.5} />
            موبایل
          </button>
          <button
            type="button"
            onClick={() => setDevice('desktop')}
            aria-pressed={device === 'desktop'}
            className="merchant-line"
          >
            <Monitor className="h-4 w-4" strokeWidth={1.5} />
            دسکتاپ
          </button>
        </div>
      </div>

      <div ref={stageWrapRef} className="min-w-0">
        <div
          className={mobile ? 'seller-frame' : 'seller-frame seller-desktop'}
          style={mobile ? undefined : { height: DESKTOP_STAGE_HEIGHT * desktopScale + 2 }}
        >
          {mobile && <div className="mx-auto mb-2 h-1 w-14 rounded-lg bg-slate-600" aria-hidden="true" />}
          <iframe
            title="پیش‌نمایش فروشگاه"
            srcDoc={PREVIEW_DOCUMENT}
            sandbox="allow-same-origin allow-forms"
            onLoad={event => setFrameDocument(event.currentTarget.contentDocument)}
            className={mobile ? 'seller-mobile-frame' : 'seller-wide-frame'}
            style={mobile ? undefined : {
              width: DESKTOP_STAGE_WIDTH,
              height: DESKTOP_STAGE_HEIGHT,
              transform: `scale(${desktopScale})`,
              transformOrigin: '0 0',
            }}
          />
        </div>
      </div>

      {frameDocument && createPortal(
        <StorefrontPreviewProvider value={{
          searchQuery,
          setSearchQuery,
          selectedCategory,
          setSelectedCategory,
          catalogBrandRequest,
          openCatalogBrand: brand => {
            setSearchQuery('');
            setSelectedCategory('all');
            setCatalogBrandRequest(previous => ({ brand, nonce: (previous?.nonce ?? 0) + 1 }));
            frameDocument.getElementById('products')?.scrollIntoView({ block: 'start' });
          },
          clearCatalogBrand: () => setCatalogBrandRequest(null),
          openProductDetail: ignoreStorefrontAction,
          addToCart: ignoreStorefrontAction,
        }}>
          <StorefrontLinks store={store} config={resolvedConfig} products={products} faqItems={faqItems} preview previewSlide={previewSlide}>
          <div
            onClick={event => {
              const href = (event.target as Element).closest?.('a[href]')?.getAttribute('href');
              if (!href) return;
              if (!event.defaultPrevented && href.startsWith('#')) {
                frameDocument.getElementById(href.slice(1))?.scrollIntoView({ block: 'start' });
              }
              event.preventDefault();
            }}
            onSubmit={event => event.preventDefault()}
          >
            <StorefrontAnnouncement templateId={templateId} config={resolvedConfig} />
            <header className="fashion-header" data-storefront-theme={templateId} style={{ '--tpl-accent': accentColor } as React.CSSProperties}>
              <div className={modern ? 'fashion-header-row' : 'flex min-h-14 items-center justify-between gap-3 px-4'}>
                {modern && <Menu className="fashion-mobile-toggle"/>}
                <span className="fashion-wordmark min-w-0">
                  {logo && <FallbackImage srcs={[logo]} fallback={null} alt="" width={36} height={36} />}
                  <span className={modern ? "truncate" : "truncate text-sm font-bold"}>{storeDisplayName(store)}</span>
                </span>
                {modern && <nav className="fashion-header-nav">{hasCatalogue && <><span>دسته‌بندی‌ها</span><span>تازه‌ها</span></>}
                  {orderedEnabledSections(resolvedConfig).includes('bestsellers') && <span>{resolvedConfig.custom?.bestSellersTitle}</span>}</nav>}
                <div className="fashion-header-actions shrink-0">{hasCatalogue && (!modern || resolvedConfig.custom?.showSearch !== false) && <StorefrontSearch modern={modern}/>}
                  {modern && <><User className="fashion-desktop-action"/><ShoppingBag/></>}
                </div>
              </div>
            </header>
            <StorefrontTemplate
              templateId={templateId}
              store={store}
              products={products}
              accentColor={accentColor}
              config={config}
              categories={categories}
            />
            {modern && <footer data-storefront-theme={templateId} className="fashion-footer" id="store-footer">
              <div className="fashion-footer-inner"><div className="fashion-footer-brand"><h2>{storeDisplayName(store)}</h2></div>
              {resolvedConfig.custom?.showGuide !== false && <div className="nava-guide"><strong>{resolvedConfig.custom?.footerTitle || 'راهنمای خرید'}</strong><span>پیگیری سفارش</span><span>حساب کاربری</span></div>}</div>
            </footer>}
          </div>
          </StorefrontLinks>
        </StorefrontPreviewProvider>,
        frameDocument.body,
      )}


    </div>
  );
};
