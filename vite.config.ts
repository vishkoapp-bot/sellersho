import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { partnerDocuments } from './scripts/partner-documents';

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'partner-documents',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        const index = bundle['index.html'];
        if (index?.type !== 'asset' || typeof index.source !== 'string') return;
        // The shopping SPA still starts immediately. Only the three public,
        // prerendered campaign documents can paint before they load React.
        const entry = index.source.match(/<script type="module" crossorigin src="(\/assets\/[^"]+\.js)"><\/script>/);
        if (!entry) this.error('Cannot identify the campaign application entry');
        const bootstrap = readFileSync(new URL('./scripts/campaign-start.js',import.meta.url),'utf8');
        const campaignShell = index.source.replace(entry[0],'');
        const files = Object.values(bundle);
        const font = files.find(item => /\/Vazirmatn-NL[^/]*\.woff2$/.test(item.fileName));
        const hints = (path: string) => {
          const tags = new Set<string>();
          const visited = new Set<string>();
          const warm: string[] = [];
          if (path !== 'app' && font) tags.add(`<link rel="preload" as="font" type="font/woff2" crossorigin href="/${font.fileName}">`);
          function preload(name: string) {
            const chunk = bundle[name];
            if (visited.has(name) || chunk?.type !== 'chunk' || chunk.isEntry) return;
            visited.add(name);
            for (const css of chunk.viteMetadata?.importedCss ?? []) {
              tags.add(`<link rel="stylesheet" crossorigin href="/${css}">`);
            }
            if (path === 'app') tags.add(`<link rel="modulepreload" crossorigin href="/${name}">`);
            else warm.push('/' + name);
            chunk.imports.forEach(preload);
          }
          for (const item of files) {
            if (item.type !== 'chunk') continue;
            if ((path === 'join' && item.name === 'JoinView') ||
                (path !== 'app' && path !== 'join' && item.name === 'partnerRoutes') ||
                (path !== 'join' && item.name === 'App') ||
                (path !== 'app' && path !== 'join' && item.name === 'PartnerEntry')) {
              preload(item.fileName);
            }
          }
          if (path !== 'app') {
            const source = bootstrap
              .replace("'__SELLERSHO_ENTRY__'", JSON.stringify(entry[1]))
              .replace('__SELLERSHO_IMPORTS__', JSON.stringify(warm));
            const ref = this.emitFile({type:'asset',name:'campaign-start.js',source});
            tags.add(`<script type="module" crossorigin src="/${this.getFileName(ref)}"></script>`);
          }
          return [...tags];
        };
        for (const document of partnerDocuments(campaignShell, hints)) {
          this.emitFile({ type: 'asset', ...document });
        }
        // Keep the usual app on the critical path everywhere except the
        // public Join document. Never ship order/cart code just to view an ad.
        const appHints = hints('app').filter(tag => tag.includes('rel="modulepreload"'));
        index.source = index.source.replace('</head>', () => appHints.join('\n    ') + '\n  </head>');
      },
    },
  ],
  server: {
    port: 3000,
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:8080',
        changeOrigin: true,
      },
      '/static': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
