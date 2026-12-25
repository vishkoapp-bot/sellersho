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
        // Start just the resources for this page alongside the application.
        // Waiting for the entry JS to discover each lazy import costs a full
        // network round trip on cold campaign visits.
        const files = Object.values(bundle);
        const font = files.find(item => /\/Vazirmatn[^/]*\.woff2$/.test(item.fileName));
        const hints = (path: string) => {
          const tags = new Set<string>();
          const visited = new Set<string>();
          if (font) tags.add(`<link rel="preload" as="font" type="font/woff2" crossorigin href="/${font.fileName}">`);
          function preload(name: string) {
            const chunk = bundle[name];
            if (visited.has(name) || chunk?.type !== 'chunk' || chunk.isEntry) return;
            visited.add(name);
            for (const css of chunk.viteMetadata?.importedCss ?? []) {
              tags.add(`<link rel="stylesheet" crossorigin href="/${css}">`);
            }
            tags.add(`<link rel="modulepreload" crossorigin href="/${name}">`);
            chunk.imports.forEach(preload);
          }
          for (const item of files) {
            if (item.type !== 'chunk') continue;
            if (item.name === 'partnerRoutes' || (path !== 'join' && item.name === 'PartnerEntry')) {
              preload(item.fileName);
            }
          }
          return [...tags];
        };
        for (const document of partnerDocuments(index.source, hints)) {
          this.emitFile({ type: 'asset', ...document });
        }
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
