import { createServer } from 'node:http';
import { build } from 'esbuild';

export async function startBrowserFixture(entryPoint: string, { development = false } = {}) {
  const { outputFiles } = await build({
    entryPoints: [entryPoint],
    write: false,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: {
      'process.env.NODE_ENV': '"production"',
      'import.meta.env': JSON.stringify({ VITE_USE_MOCK: 'false', DEV: development }),
    },
  });
  const server = createServer((request, response) => {
    if (request.url === '/browser-fixture.js') {
      response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      response.end(outputFiles[0].text);
    } else {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><html><body><div id="root"></div><script defer src="/browser-fixture.js"></script></body></html>');
    }
  });
  // Bind with Node so port 0 requests a real ephemeral port on every OS.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Browser fixture has no TCP address');
  return {
    url: `http://127.0.0.1:${address.port}/${entryPoint.replace(/[^/]+$/, 'index.html')}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}
