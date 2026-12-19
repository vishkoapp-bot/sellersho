import { createElement, Suspense } from 'react';
import { renderToString } from 'react-dom/server';
import { JoinContent } from '../src/components/views/PartnerCampaignFrame';
import { partnerArt, partnerPages, sellerJourneyArt } from '../src/seo/partnerPages';
import { PLATFORM_HOSTNAME } from '../src/utils/platformHost';

const root = 'https://' + PLATFORM_HOSTNAME;
const image = root + '/storefront/campaigns/partners-share.jpg';
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// Start with Vite's actual document so each release keeps its hashed JS/CSS
// and CSP-compatible markup. Link previews work without running JavaScript.
export function partnerDocuments(index: string, hints: (path: string) => string[] = () => []) {
  return partnerPages.map(({ title, path, description }) => {
    const url = root + '/' + path;
    const tags = [
      `<link data-partner-preview rel="canonical" href="${url}">`,
      `<meta data-partner-preview property="og:url" content="${url}">`,
      `<meta data-partner-preview property="og:image" content="${image}">`,
      `<meta data-partner-preview property="og:image:alt" content="${escape(partnerArt.alt)}">`,
      `<meta data-partner-preview name="twitter:image" content="${image}">`,
    ];
    if (path === 'become-seller') {
      tags.push(`<link data-partner-preview rel="preload" as="image" fetchpriority="high" href="${sellerJourneyArt}">`);
    } else if (path === 'join') {
      tags.push(`<link data-partner-preview rel="preload" as="image" fetchpriority="high" imagesrcset="${partnerArt.srcSet}" imagesizes="${partnerArt.sizes}">`);
    }
    tags.push(...hints(path));
    let source = index.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)}</title>`)
      .replace(/(<meta (?:name|property)="((?:(?:og|twitter):)?(?:title|description))" content=")[^"]*/g,
        (_, prefix, name) => prefix + escape(name.endsWith('title') ? title : description))
      .replace('</head>', () => tags.join('\n    ') + '\n  </head>');
    if (path === 'join') {
      // Match the public boundary in App. React adds its own image hint
      // before the markup; the responsive one in <head> already covers it.
      const content = renderToString(createElement('div', { className: 'central-site' },
        createElement(Suspense, { fallback: null }, createElement(JoinContent, {}))))
        .replace(/^<link rel="preload" as="image"[^>]*>/, '');
      source = source.replace('<div id="root"></div>', () => `<div id="root" data-partner-join>${content}</div>`);
    }
    return { fileName: `campaign-${path}.html`, source };
  });
}
