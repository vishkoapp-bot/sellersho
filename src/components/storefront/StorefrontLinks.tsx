import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useStore } from '../../context/StoreContext';
import { followStoreLink } from '../../utils/followStoreLink';
import { resolveStorefrontTarget, storefrontScope, type StorefrontScope, type StorefrontScopeInput } from './templates/templateDestinations';

type LinkContext = {
  scope: StorefrontScope;
  faqItems: { q: string; a: string }[];
  preview: boolean;
  previewSlide?: { index: number };
};
export const StorefrontLinkContext = createContext<LinkContext | null>(null);

export function StorefrontLinks({ children, store, config, products, widgetProducts, categorySlugs, faqItems, preview = false, previewSlide }:
  StorefrontScopeInput & { children: ReactNode; faqItems: LinkContext['faqItems']; preview?: boolean; previewSlide?: LinkContext['previewSlide'] }) {
  const scope = useMemo(() => storefrontScope({ store, config, products, widgetProducts, categorySlugs, hasFaq: faqItems.length > 0 }),
    [store, config, products, widgetProducts, categorySlugs, faqItems]);
  return <StorefrontLinkContext.Provider value={{ scope, faqItems, preview, previewSlide }}>{children}</StorefrontLinkContext.Provider>;
}

// Links are resolved against the current published assortment and enabled
// blocks every render. Missing targets leave non-interactive content.
export function StorefrontLink({ to, children, className, label, inactive = 'content' }: {
  to?: string;
  children: ReactNode;
  className?: string;
  label?: string;
  inactive?: 'content' | 'container' | 'hide';
}) {
  const context = useContext(StorefrontLinkContext);
  const { currentStore, setSelectedCategory, setSearchQuery, clearCatalogBrand, openProductDetail } = useStore();
  const target = context && currentStore.id === context.scope.store.id && resolveStorefrontTarget(to, context.scope);
  if (!target) {
    if (inactive === 'hide') return null;
    return inactive === 'container' ? <div className={className}>{children}</div> : <>{children}</>;
  }
  return <a href={target.href} aria-label={label} className={className} onClick={event => {
    const doc = event.currentTarget.ownerDocument;
    if (target.kind === 'product') {
      if (target.product) followStoreLink(event, () => openProductDetail(target.product!));
      // For a product beyond page one, follow its scoped href. The preview
      // traps native navigation and never changes the seller's page.
      return;
    }
    followStoreLink(event, () => {
      if (target.kind === 'home') {
        doc.defaultView?.scrollTo({ top: 0 });
      } else {
        const element = doc.getElementById(target.section);
        if (!element || element.closest('[hidden]')) return;
        if (target.section === 'products') {
          clearCatalogBrand();
          setSearchQuery('');
          setSelectedCategory(target.category || 'all');
        }
        element.scrollIntoView({ block: 'start' });
      }
      if (!context.preview && doc === document) {
        const hash = target.kind === 'section' ? target.href.slice(target.href.indexOf('#')) : '';
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + hash);
      }
    });
  }}>{children}</a>;
}
