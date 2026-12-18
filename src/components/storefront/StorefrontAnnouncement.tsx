import { sectionEnabled, templateCustom, type TemplateConfig } from './templates/templateTypes';
import { useContext } from 'react';
import { useStore } from '../../context/StoreContext';
import { useContentPolicy } from '../../services/contentPolicy';
import { StorefrontLink, StorefrontLinkContext } from './StorefrontLinks';
import { resolveStorefrontTarget, storefrontScope } from './templates/templateDestinations';

// The same header is used on store-scoped product and account pages. Those
// pages have no local storefront sections, so follow the scoped href normally.
function AnnouncementOnStorePage({ config, to, text }: { config: TemplateConfig; to: string; text: string }) {
  const { currentStore, routeStoreSlug, products } = useStore();
  const { faqItems } = useContentPolicy();
  if (routeStoreSlug && routeStoreSlug !== currentStore.slug) return <>{text}</>;
  const scope = storefrontScope({ store: currentStore, config, products, hasFaq: faqItems.length > 0 });
  const target = resolveStorefrontTarget(to, scope);
  return target ? <a href={target.href}>{text}</a> : <>{text}</>;
}

export function StorefrontAnnouncement({ templateId, config }: { templateId: string; config: TemplateConfig }) {
  const context = useContext(StorefrontLinkContext);
  const { announcementText, announcementLink } = templateCustom(config);
  if (!sectionEnabled(config, 'announcement') || !announcementText?.trim()) return null;
  return (
    <div id="announcement" className="fashion-announcement" data-storefront-theme={templateId} data-testid="store-announcement">
      {!context && announcementLink
        ? <AnnouncementOnStorePage config={config} to={announcementLink} text={announcementText} />
        : <StorefrontLink to={announcementLink}>{announcementText}</StorefrontLink>}
    </div>
  );
}
