import { partnerArt, partnerPages } from '../src/seo/partnerPages';

const root = 'https://sellersho.com';
const image = root + '/storefront/campaigns/partners-share.jpg';
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// Start with Vite's actual document so each release keeps its hashed JS/CSS
// and CSP-compatible markup. Link previews work without running JavaScript.
export function partnerDocuments(index: string) {
  return partnerPages.map(({ title, path, description }) => {
    const url = root + '/' + path;
    const tags = [
      `<link data-partner-preview rel="canonical" href="${url}">`,
      `<meta data-partner-preview property="og:url" content="${url}">`,
      `<meta data-partner-preview property="og:image" content="${image}">`,
      `<meta data-partner-preview property="og:image:alt" content="${escape(partnerArt.alt)}">`,
      `<meta data-partner-preview name="twitter:image" content="${image}">`,
    ];
    if (path !== 'become-supplier') {
      tags.push(`<link data-partner-preview rel="preload" as="image" fetchpriority="high" imagesrcset="${partnerArt.srcSet}" imagesizes="${partnerArt.sizes}">`);
    }
    const source = index.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)}</title>`)
      .replace(/(<meta (?:name|property)="((?:(?:og|twitter):)?(?:title|description))" content=")[^"]*/g,
        (_, prefix, name) => prefix + escape(name.endsWith('title') ? title : description))
      .replace('</head>', () => tags.join('\n    ') + '\n  </head>');
    return { fileName: `campaign-${path}.html`, source };
  });
}
