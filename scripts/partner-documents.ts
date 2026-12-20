import { createElement, Suspense } from 'react';
import { renderToString } from 'react-dom/server';
import { ToastProvider } from '../src/context/ToastContext';
import { JoinContent } from '../src/components/views/PartnerCampaignFrame';
import { partnerArt, partnerPages, sellerJourneyArt, supplierSrcSet } from '../src/seo/partnerPages';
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
      `<meta data-partner-preview name="twitter:image:alt" content="${escape(partnerArt.alt)}">`,
      `<script data-partner-preview type="application/ld+json">${JSON.stringify({
        '@context':'https://schema.org', '@type':'WebPage', name:title, url, description, inLanguage:'fa-IR', image,
        isPartOf:{'@type':'WebSite', name:'سلرشو', url:root+'/'},
      }).replaceAll('<','\\u003c')}</script>`,
    ];
    if (path === 'become-seller' || path === 'join') {
      tags.push(`<link data-partner-preview rel="preload" as="image" fetchpriority="high" href="${sellerJourneyArt}">`);
    } else {
      tags.push('<link data-partner-preview rel="preload" as="image" type="image/avif" fetchpriority="high" imagesrcset="' +
        supplierSrcSet + '" imagesizes="' + partnerArt.sizes + '">');
    }
    tags.push(...hints(path));
    let source = index.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)}</title>`)
      .replace(/(<meta (?:name|property)="((?:(?:og|twitter):)?(?:title|description))" content=")[^"]*/g,
        (_, prefix, name) => prefix + escape(name.endsWith('title') ? title : description))
      .replace('</head>', () => tags.join('\n    ') + '\n  </head>');
    // Match the public Suspense boundaries in App for all three routes.
    // No account, user-specific price or agreement is part of these documents.
    const join = path === 'join';
    const markup = join ? createElement('div', {className:'central-site'},
      createElement(Suspense, {fallback:null}, createElement(JoinContent, {}))) :
      createElement(ToastProvider, {children:createElement(Suspense, {fallback:null},
        createElement('div', {className:'central-site min-h-dvh',dir:'rtl'},
          createElement(JoinContent, {page:path==='become-seller'?'seller':'supplier'})))});
    const content = renderToString(markup);
    const flag = join ? 'data-partner-join' : 'data-partner-entry="'+path+'"';
    source = source.replace('<div id="root"></div>', () => `<div id="root" ${flag}>${content}</div>`);
    return { fileName: `campaign-${path}.html`, source };
  });
}
