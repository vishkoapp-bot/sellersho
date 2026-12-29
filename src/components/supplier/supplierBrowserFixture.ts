import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { type TestContext } from 'node:test';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

type Route = { status?: number; body: unknown };
export async function openSupplierFixture(t: TestContext, route: (path: string, method: string, body: unknown) => Route | undefined) {
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'supplier-session', setup(build) {
      build.onResolve({ filter: /context\/StoreContext$/ }, () => ({ path: 'store', namespace: 'fixture' }));
      build.onResolve({ filter: /^\.\/SupplierAuthGuard$/ }, () => ({ path: 'guard', namespace: 'fixture' }));
      build.onLoad({ filter: /^store$/, namespace: 'fixture' }, () => ({
        contents: `
          const supplierSession = { supplierId: 'fixture', token: 'test.' + btoa(JSON.stringify({ userId: 'fixture-user' })) + '.test', permissions: ['supplier.manage'] };
          export const useStoreManager = () => ({ setActiveView: () => {} });
          export const useStore=()=>({ supplierSession, platformSettings: {}, formatPrice: String, toPersianDigits: String });
        `,
      }));
      build.onLoad({ filter: /^guard$/, namespace: 'fixture' }, () => ({ contents: 'export const SupplierAuthGuard=({children})=>children;' }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { AuthProvider } from './src/context/AuthContext';
      import { ToastProvider } from './src/context/ToastContext';
      import { SupplierDashboardView } from './src/components/supplier/SupplierDashboardView';
      createRoot(document.getElementById('root')).render(<AuthProvider><ToastProvider><SupplierDashboardView onBackToCustomerSite={()=>{}} /></ToastProvider></AuthProvider>);
    ` },
  });
  const server = createServer(async (request, response) => {
    const path = new URL(request.url || '/', 'http://fixture').pathname;
    if (path === '/favicon.ico') { response.writeHead(204).end(); return; }
    if (!path.startsWith('/api/')) {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><html lang="fa" dir="rtl"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script>' + bundle.outputFiles[0].text + '</script>');
      return;
    }
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const result = route(path.slice('/api/v1'.length), request.method || 'GET', raw ? JSON.parse(raw) : undefined);
    response.writeHead(result?.status || 200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(result?.body ?? (path.endsWith('/notifications') ? { notifications: [], unreadCount: 0 } : [])));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>(resolve => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const browser = await puppeteer.launch({
    headless: true, args: ['--no-sandbox', `--explicitly-allowed-ports=${address.port}`],
    ...(process.platform === 'win32' ? { channel: 'chrome' as const } : {}),
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', cause => errors.push(cause instanceof Error ? cause.message : String(cause)));
  t.after(() => assert.deepEqual(errors, []));
  const base = `http://127.0.0.1:${address.port}/supplier`;
  const clickButton = async (label: string, within = 'main') => {
    const button = await page.waitForFunction(
      (label, within) => [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)].find(item => !item.disabled && item.offsetWidth && item.innerText.trim() === label),
      {}, label, within,
    ).catch(cause => { throw new Error(`Action «${label}» was unavailable in ${within}`, { cause }); });
    const element = button.asElement();
    assert.ok(element);
    await (await element.toElement('button')).click();
  };
  return { page, base, clickButton };
}
