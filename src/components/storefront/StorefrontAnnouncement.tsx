import { sectionEnabled, templateCustom, type TemplateConfig } from './templates/templateTypes';

export function StorefrontAnnouncement({ templateId, config }: { templateId: string; config: TemplateConfig }) {
  const { announcementText, announcementLink } = templateCustom(config);
  if (!sectionEnabled(config, 'announcement') || !announcementText?.trim()) return null;
  const external = /^https?:\/\//i.test(announcementLink || '');
  return (
    <div className="fashion-announcement" data-storefront-theme={templateId} data-testid="store-announcement">
      {announcementLink
        ? <a href={announcementLink} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined}>{announcementText}</a>
        : announcementText}
    </div>
  );
}
