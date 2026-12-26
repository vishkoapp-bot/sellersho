import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Monitor, Smartphone } from 'lucide-react';
import { StorefrontPreviewProvider } from '../../context/StoreContext';
import { StorefrontSearch } from '../storefront/StorefrontSearch';
import { StorefrontAnnouncement } from '../storefront/StorefrontAnnouncement';
import { StorefrontLinks } from '../storefront/StorefrontLinks';
import { storeDisplayName, storeLogo } from '../storefront/templates/templateContent';
import { PREVIEW_NOTE } from './TemplateEditorFields';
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
      trustStrip: 'store-trust-badges', testimonials: 'store-testimonials', categoryGrid: 'store-category-cards',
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
  const logo = storeLogo(store, resolvedConfig.custom);
  const hasCatalogue = orderedEnabledSections(resolvedConfig)
    .some(section => section === 'products' || section === 'allProducts');
  const mobile = device === 'mobile';

  return (
    <div className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-slate-900">پیش‌نمایش زنده</h3>
        <div className="flex rounded-xl bg-slate-100 p-1" role="group" aria-label="نوع دستگاه پیش‌نمایش">
          <button
            type="button"
            onClick={() => setDevice('mobile')}
            aria-pressed={device === 'mobile'}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-bold ${
              device === 'mobile' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" strokeWidth={1.5} />
            موبایل
          </button>
          <button
            type="button"
            onClick={() => setDevice('desktop')}
            aria-pressed={device === 'desktop'}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-bold ${
              device === 'desktop' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
            }`}
          >
            <Monitor className="h-3.5 w-3.5" strokeWidth={1.5} />
            دسکتاپ
          </button>
        </div>
      </div>

      <div ref={stageWrapRef} className="min-w-0">
        <div
          className={mobile
            ? 'mx-auto w-full max-w-[410px] overflow-hidden rounded-[2rem] border-[10px] border-slate-900 bg-slate-900 shadow-xl'
            : 'relative mx-auto w-full max-w-[1282px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50'}
          style={mobile ? undefined : { height: DESKTOP_STAGE_HEIGHT * desktopScale + 2 }}
        >
          {mobile && <div className="mx-auto mb-2 h-1.5 w-14 rounded-full bg-slate-600" aria-hidden="true" />}
          <iframe
            title="پیش‌نمایش فروشگاه فروشگاه"
            srcDoc={PREVIEW_DOCUMENT}
            sandbox="allow-same-origin allow-forms"
            onLoad={event => setFrameDocument(event.currentTarget.contentDocument)}
            className={mobile
              ? 'block h-[clamp(280px,100dvh-320px,720px)] w-full rounded-[1.35rem] bg-white'
              : 'absolute left-0 top-0 block max-w-none bg-white'}
            style={mobile ? undefined : {
              width: DESKTOP_STAGE_WIDTH,
              height: DESKTOP_STAGE_HEIGHT,
              transform: `scale(${desktopScale})`,
              transformOrigin: 'top left',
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
              <div className="flex min-h-14 items-center justify-between gap-3 px-4">
                <span className="fashion-wordmark min-w-0">
                  {logo && <img src={logo} alt="" width={36} height={36} />}
                  <span className="truncate text-sm font-bold">{storeDisplayName(store)}</span>
                </span>
                {hasCatalogue && <div className="fashion-header-actions shrink-0"><StorefrontSearch /></div>}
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
          </div>
          </StorefrontLinks>
        </StorefrontPreviewProvider>,
        frameDocument.body,
      )}

      <p className="text-center text-xs leading-6 text-slate-600">
        {PREVIEW_NOTE}
      </p>
    </div>
  );
};
