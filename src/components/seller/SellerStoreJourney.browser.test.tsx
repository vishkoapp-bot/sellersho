import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, before } from 'node:test';
import { build } from 'esbuild';
import puppeteer, { type Browser, type Dialog, type Page } from 'puppeteer';

const storeId = 'second-store';
const slug = 'second-shop';
const storefronts = new Map<string, { templateId: string; templateConfig: Record<string, unknown> }>([
  ['first-store', { templateId: 'tpl-modern-1', templateConfig: { accentColor: '#111111' } }],
  [storeId, { templateId: 'tpl-fashion-1', templateConfig: { accentColor: '#224466' } }],
]);
const templateWrites: Array<{ method: string; target: string }> = [];
const settingsWrites: Record<string, unknown>[] = [];
const approvalWrites: unknown[] = [];
const changes = new Map<string, { id: string; kind: string; value: string; status: string; rejectionReason?: string }>();
let publishedName = '';
let missingReceipt = false;
let staleSettings = false;
let suspended = false;
const appeals: { key: string; storeId: string; message: string }[] = [];
const store = { id: storeId, slug, name: 'Second shop', ownerType: 'dropshipper', tagline: 'Original tagline', activeCategories: [] };
let script: string;
let baseUrl: string;
let browser: Browser;
let failTemplateRead = false;
let failSlugRequest = false;
let domainRegistered = false;
let activeDomain = false;
let failDomainList = false;
const domain = { requestId: 'req-test', domain: 'shop.example.com', storeId, status: 'pending_dns', approved: false, verificationToken: 'fixture-verification-token' };

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const send = (body: unknown, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (!url.pathname.startsWith('/api/v1/')) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="fa" dir="rtl"><div id="root"></div><script>${script}</script>`);
    return;
  }
  const route = url.pathname.slice('/api/v1'.length);
  if (route === '/store-templates') return send([
    { id: 'tpl-modern-1', name: 'Modern template', description: '', isActive: true, thumbnailUrl: '' },
    { id: 'tpl-fashion-1', name: 'Fashion template', description: '', isActive: true, thumbnailUrl: '' },
  ]);
  if (route.startsWith('/seller/store/template')) {
    // The service only reads store scope from query parameters.
    const id = url.searchParams.get('storeId') || (url.searchParams.get('slug') === slug ? storeId : 'first-store');
    if (req.method === 'GET') {
      if (failTemplateRead) return send({ error: 'Service unavailable' }, 503);
      return send({ storeId: id, ...storefronts.get(id) });
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    templateWrites.push({ method: req.method ?? '', target: id });
    storefronts.set(id, { templateId: input.templateId, templateConfig: input.templateConfig });
    return send(route.endsWith('/publish')
      ? { success: true, published: true, storeId: id, templateId: input.templateId }
      : { success: true, storeId: id, ...storefronts.get(id) });
  }
  if (route === `/stores/${slug}/settings` || route === `/stores/${slug}/change-requests`) {
    if (req.method === 'GET') return send({ ...store, name: publishedName || store.name, changes: [...changes.values()] });
    let body = '';
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    if (route.endsWith('/settings')) {
      settingsWrites.push(input);
      if (staleSettings) return send(store);
      return send({ ...store, ...input });
    }
    approvalWrites.push(input);
    if (input.kind === 'store_slug' && failSlugRequest) return send({ error: 'Service unavailable' }, 503);
    if (missingReceipt) return send(store);
    const change = { ...input, id: 'receipt-' + input.kind, status: 'pending' };
    changes.set(input.kind, change);
    return send({ ...store, change });
  }
  if (route === '/stores') return send([{ id: 'central-store', slug: 'central', ownerType: 'central' }]);
  if (route === '/stores/mine') return send([{ ...store, status: suspended ? 'suspended' : 'active' }]);
  if (route === '/seller/tickets' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    appeals.push({ key: req.headers['idempotency-key'], ...JSON.parse(body) });
    return send(appeals.length === 1 ? {} : { id: 'appeal-confirmed' }, 201);
  }
  if (route === '/seller/profile') return send({ profile: {
    planId: 'bronze', planName: 'برنز', rank: 10, expiresAt: null, expired: false, trialActive: false, trialUsed: true,
    revision: 1, legacy: false, productCount: 0, storeCount: 1, domainCount: domainRegistered ? 1 : 0,
    productLimit: 200, maxStores: 1, nicheLimit: 6, allowedCustomDomains: 1, nicheIds: [],
  } });
  if (route === '/seller/domains') {
    if (req.method === 'POST') {
      domainRegistered = true;
      failDomainList = true;
      return send(domain, 201);
    }
    if (activeDomain) return send([
      {...domain, storeId:'different', domain:'foreign.example.com', approved:true, status:'active'},
      {...domain, domain:'other.example.com', approved:false, status:'active'},
      {...domain, approved:true, status:'active'},
    ]);
    if (failDomainList) return send({ error: 'Service unavailable' }, 503);
    return send(domainRegistered ? [domain] : []);
  }
  return send([]);
});

before(async () => {
  const context = new Map([
    ['AuthContext', `const auth = { sellerSession: { token: 'fixture-seller', status: 'active', storeId: '${storeId}' } };
      export const useAuth = () => auth;
      export class AuthRequestSupersededError extends Error {}
      export const panelsForCapabilities = () => [];`],
    ['ProductContext', `const products = []; const noop = () => {}; const ctx = { products, categories: [], niches: [], openProductDetail: noop, setWishlistScope: noop, setSelectedCategory: noop, setSearchQuery: noop, clearCatalogBrand: noop, resetCatalogFilter: noop }; export const useProducts = () => ctx; export const mapBackendProduct = product => product;`],
    ['CartContext', 'const cart = { setActiveCartStore() {} }; export const useCart = () => cart;'],
    ['OrderContext', 'export const useOrders = () => ({ orders: [] });'],
    ['FinanceContext', 'export const useFinance = () => ({ platformSettings: {} });'],
    ['WarehouseContext', 'export const useWarehouse = () => ({});'],
    ['TemplatePreviewEmulator', 'export const TemplatePreviewEmulator = () => null;'],
  ]);
  const bundle = await build({
    write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'store-journey-contexts', setup(builder) {
      builder.onResolve({ filter: /\/(AuthContext|ProductContext|CartContext|OrderContext|FinanceContext|WarehouseContext|TemplatePreviewEmulator)$/ }, args => ({ path: args.path.split('/').pop()!, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: context.get(args.path) }));
    } }],
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { StoreProvider, useStoreManager } from './src/context/StoreContext';
      import { SellerProfileProvider } from './src/context/SellerProfileContext';
      import { ToastProvider } from './src/context/ToastContext';
      import { SellerTemplateTab } from './src/components/seller/SellerTemplateTab';
      import { SellerStoreSetupTab } from './src/components/seller/SellerStoreSetupTab';
      import { SellerAdsWidgetTab } from './src/components/seller/SellerAdsWidgetTab';
      import { SellerAuthGuard } from './src/components/seller/SellerAuthGuard';
      import { SellerLinksTab } from './src/components/seller/SellerLinksTab';
      function Fixture() {
        const { currentStore } = useStoreManager();
        if (currentStore?.id !== '${storeId}') return null;
        if (location.pathname === '/appeal') return <SellerAuthGuard onBackToCustomerSite={() => {}}><p>Dashboard</p></SellerAuthGuard>;
        const pages = { '/template': <SellerTemplateTab />, '/settings': <SellerProfileProvider><SellerStoreSetupTab /></SellerProfileProvider>, '/links': <SellerLinksTab />, '/ads': <SellerAdsWidgetTab /> };
        return <><output id="store-state" hidden>{JSON.stringify(currentStore)}</output>{pages[location.pathname]}</>;
      }
      createRoot(document.querySelector('#root')).render(<StoreProvider allowUnselectedChildren><ToastProvider><Fixture /></ToastProvider></StoreProvider>);
    ` },
  });
  script = bundle.outputFiles[0].text;
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await puppeteer.launch({ args: ['--no-sandbox'], ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : process.platform === 'win32' ? { channel: 'chrome' as const } : {}) });
});

after(async () => {
  await browser?.close();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
});

async function open(route: string, run: (page: Page) => Promise<void>) {
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(`${baseUrl}/${route}`);
    await page.waitForSelector(route === 'appeal' ? 'textarea' : '#store-state');
    await run(page);
  } finally {
    await context.close();
  }
}

const waitText = (page: Page, copy: string, selector = 'body') =>
  page.waitForFunction((text, query) => [...document.querySelectorAll<HTMLElement>(query)].some(el => el.innerText.includes(text)), {}, copy, selector);

async function clickText(page: Page, copy: string, selector: 'button' | 'summary' = 'button') {
  const handle = await page.waitForFunction((text, query) => [...document.querySelectorAll<HTMLElement>(query)]
    .find(el => el.innerText.trim() === text && el.getClientRects().length && !el.matches(':disabled')), {}, copy, selector);
  const element = handle.asElement();
  assert.ok(element);
  await (await element.toElement(selector)).click();
}

const readStore = (page: Page) => page.$eval('#store-state', node => JSON.parse(node.textContent ?? '{}'));

async function reloadTemplateDraft(page: Page) {
  let warned = false;
  const confirmReload = (dialog: Dialog) => {
    if (dialog.type() !== 'beforeunload') return dialog.dismiss();
    warned = true;
    return dialog.accept();
  };
  page.on('dialog', confirmReload);
  try {
    await page.reload();
  } finally {
    page.off('dialog', confirmReload);
  }
  return warned;
}

async function edit(page: Page, selector: string, value: string) {
  await page.focus(selector);
  await page.keyboard.press('Home');
  await page.keyboard.down('Shift');
  await page.keyboard.press('End');
  await page.keyboard.up('Shift');
  await page.keyboard.type(value);
}

test('the editor waits for the selected store’s real appearance before enabling publishing', async () => {
  failTemplateRead = true;
  try {
    await open('template', async page => {
      await waitText(page, 'بارگذاری تنظیمات ظاهر فروشگاه انجام نشد.', '[role=alert]');
      const buttons = await page.$$eval('button', nodes => nodes.map(node => node.innerText.trim()));
      assert.ok(!buttons.includes('ذخیره و انتشار'));
      failTemplateRead = false;
      await clickText(page, 'تلاش مجدد');
      await waitText(page, 'Fashion template', 'h3');
      assert.equal(await page.$eval('#seller-template-accent', input => (input as HTMLInputElement).value), '#224466');
    });
  } finally {
    failTemplateRead = false;
  }
});

test('a color-only draft restores the chosen color after reloading the editor', () => open('template', async page => {
  const color = '#seller-template-accent';
  await page.waitForSelector(color);
  await page.$eval(color, input => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '#bb2244');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await waitText(page, 'پیش‌نویس منتشر نشده است');
  await reloadTemplateDraft(page);
  await page.waitForSelector(color);
  assert.equal(await page.$eval(color, input => (input as HTMLInputElement).value), '#bb2244');
}));

test('switching templates is a recoverable draft, publishing writes once, and the previous template settings survive', () => open('template', async page => {
  await waitText(page, 'Fashion template', 'h3');
  await page.evaluate(() => { document.querySelector('details summary')?.parentElement?.setAttribute('open', ''); });
  const choice = await page.waitForFunction(() => [...document.querySelectorAll('details button')].find(button => button.textContent?.includes('Modern template')));
  const choiceButton = choice.asElement();
  assert.ok(choiceButton);
  await (await choiceButton.toElement('button')).click();
  await waitText(page, 'در پیش‌نمایش: Modern template');
  assert.deepEqual(templateWrites, []);
  assert.equal(await reloadTemplateDraft(page), true, 'an unpublished edit warns before leaving the editor');
  await waitText(page, 'در پیش‌نمایش: Modern template');
  assert.equal(await page.$eval('#seller-template-accent', field => (field as HTMLInputElement).value), '#365849');
  await clickText(page, 'ذخیره و انتشار');
  await waitText(page, 'ظاهر فروشگاه منتشر شد.', '[role=status]');
  assert.deepEqual(templateWrites, [{ method: 'POST', target: storeId }]);
  assert.equal(storefronts.get('first-store')?.templateConfig.accentColor, '#111111');
  assert.equal(storefronts.get(storeId)?.templateId, 'tpl-modern-1');
  await page.evaluate(() => { document.querySelector('details summary')?.parentElement?.setAttribute('open', ''); });
  await page.click('details[open] button::-p-text(Fashion template)');
  await waitText(page, 'در پیش‌نمایش: Fashion template');
  assert.equal(await page.$eval('#seller-template-accent', field => (field as HTMLInputElement).value), '#224466');
  await clickText(page, 'بازگردانی');
  await waitText(page, 'Modern template', 'h3');
  assert.equal(await page.$eval('#seller-template-accent', field => (field as HTMLInputElement).value), '#365849');
  assert.equal(templateWrites.length, 1);
}));

test('a settings retry keeps acknowledged storefront fields and avoids a duplicate approval request', async () => {
  failSlugRequest = true;
  try {
    await open('settings', async page => {
      await edit(page, '#seller-store-name', 'New store name');
      await edit(page, '#seller-store-slug', 'new-store-slug');
      await edit(page, '#seller-store-tagline', 'New tagline');
      const rejected = page.waitForResponse(response => response.url().endsWith('/change-requests') && response.status() === 503);
      await clickText(page, 'ذخیره تغییرات');
      await rejected;
      await waitText(page, 'در انتظار تأیید مدیر: «New store name»');
      assert.equal((await readStore(page)).tagline, 'New tagline');
      failSlugRequest = false;
      await clickText(page, 'ذخیره تغییرات');
      await waitText(page, 'در انتظار تأیید مدیر: «/new-store-slug»');
      assert.equal(settingsWrites.length, 1);
      assert.deepEqual(approvalWrites, [
        { kind: 'store_name', value: 'New store name' },
        { kind: 'store_slug', value: 'new-store-slug' },
        { kind: 'store_slug', value: 'new-store-slug' },
      ]);
      await page.reload();
      await waitText(page, 'در انتظار تأیید مدیر: «New store name»');
      await waitText(page, 'در انتظار تأیید مدیر: «/new-store-slug»');
      assert.equal((await readStore(page)).name, store.name);
      changes.get('store_name')!.status = 'approved';
      publishedName = 'New store name';
      Object.assign(changes.get('store_slug')!, { status: 'rejected', rejectionReason: 'آدرس تکراری است' });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await waitText(page, 'آدرس تکراری است');
      assert.equal((await readStore(page)).name, publishedName);
      assert.equal(await page.$eval('#seller-store-name', field => (field as HTMLInputElement).value), publishedName);
      assert.equal(approvalWrites.length, 3);
    });
  } finally {
    failSlugRequest = false;
    changes.clear();
    publishedName = '';
  }
});

test('a 200 response without a stored change receipt leaves the draft editable', async () => {
  missingReceipt = true;
  try {
    await open('settings', async page => {
      await edit(page, '#seller-store-name', 'ثبت آزمایشی');
      await clickText(page, 'ذخیره تغییرات');
      await waitText(page, 'فرستادن اسم جدید انجام نشد');
      assert.equal(await page.$eval('#seller-store-name', field => (field as HTMLInputElement).value), 'ثبت آزمایشی');
      assert.doesNotMatch(await page.$eval('body', body => body.textContent ?? ''), /در انتظار تأیید مدیر:/);
    });
  } finally {
    missingReceipt = false;
  }
});

test('deal visibility and selection keep the saved state on a stale response, then apply a confirmed retry', async () => {
  const toggle = 'input[aria-label="پیشنهادهای ویژه همه فروشگاه‌ها"]';
  staleSettings = true;
  try {
    await open('ads', async page => {
      // An incomplete product response must not allow overwriting the selection.
      await waitText(page, 'فهرست کامل کالاها دریافت نشد.');
      assert.ok(await page.$eval('body', body => [...body.querySelectorAll('button')].some(button =>
        button.disabled && button.textContent?.includes('ذخیره پیشنهاد ویژه'))));
      await clickText(page, 'انتخاب دستی');
      await waitText(page, 'ذخیرهٔ پیشنهادهای ویژه تأیید نشد');
      assert.notEqual((await readStore(page)).centralDealsFilter, 'manual');
      await page.click(toggle);
      await waitText(page, 'ذخیرهٔ وضعیت نمایش پیشنهادها تأیید نشد');
      assert.equal(await page.$eval(toggle, node => (node as HTMLInputElement).checked), true);
      staleSettings = false;
      await clickText(page, 'انتخاب دستی');
      await waitText(page, 'پاک‌کردن انتخاب‌ها');
      assert.equal((await readStore(page)).centralDealsFilter, 'manual');
      await page.click(toggle);
      await page.waitForSelector(toggle + ':not(:checked)');
      assert.equal((await readStore(page)).builderConfig.widgets.dealsSlider, false);
      assert.equal((await readStore(page)).centralDealsFilter, 'manual');
    });
  } finally { staleSettings = false; }
});

test('a suspended shop receives a real support ticket receipt and reuses its key on retry', async () => {
  suspended = true;
  try {
    await open('appeal', async page => {
      await page.type('textarea', 'Please review this store');
      await page.click('button[type=submit]');
      await waitText(page, 'ثبت درخواست رفع تعلیق تأیید نشد');
      assert.equal(await page.$eval('textarea', input => input.value), 'Please review this store');
      await page.click('button[type=submit]');
      await waitText(page, 'appeal-confirmed');
      assert.equal(appeals.length, 2);
      assert.equal(appeals[0].storeId, storeId);
      assert.equal(appeals[0].key.length, 36);
      assert.deepEqual(appeals[0], appeals[1]);
    });
  } finally { suspended = false; }
});

test('a denied clipboard write reports the failure and leaves the referral link available', () => open('links', async page => {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: Promise.reject.bind(Promise, new DOMException('Denied', 'NotAllowedError')) } });
  });
  await clickText(page, 'کپی');
  await waitText(page, 'کپی لینک انجام نشد', '[data-toast-stack]');
  const link = await page.$eval('input[readonly]', input => (input as HTMLInputElement).value);
  assert.equal(new URL(link).searchParams.get('ref'), slug);
}));

test('the banner URL shown after copy matches the URL written to the clipboard', () => open('links', async page => {
  await page.evaluate(() => {
    const writes: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: Array.prototype.push.bind(writes) } });
    Object.defineProperty(window, 'clipboardWrites', { value: writes });
  });
  await page.select('#seller-link-channel', 'website-banner');
  await clickText(page, 'کپی');
  await waitText(page, 'کپی شد', 'button');
  const [copied, shown] = await page.$eval('input[readonly]', input => [(window as Window & { clipboardWrites?: string[] }).clipboardWrites?.[0], (input as HTMLInputElement).value] as const);
  assert.equal(copied, shown);
  assert.ok(new URL(shown).searchParams.get('ad_token'));
}));

test('newly activated domains replace the shop path for links, campaigns and the scannable QR', async () => {
  activeDomain = true;
  try {
    await open('links', async page => {
      await waitText(page, 'https://shop.example.com', '[data-qr-target]');
      for (const channel of ['instagram-bio', 'website-banner']) {
        await page.select('#seller-link-channel', channel);
        const shown = await page.$eval('input[readonly]', el => (el as HTMLInputElement).value);
        assert.equal(new URL(shown).origin, 'https://shop.example.com');
        assert.equal(new URL(shown).pathname, '/');
      }
      const border = await page.$eval('canvas', el => {
        const {width:w, height:h} = el;
        const data = el.getContext('2d')!.getImageData(0,0,w,h).data;
        const firstBlack = data.findIndex((n,i) => i%4===0 && n===0) / 4;
        return [w,h,firstBlack%w, Math.floor(firstBlack/w)];
      });
      assert.equal(border[0],border[1]);
      assert.equal(border[2],border[3]);
      assert.ok(border[2] >= 40);
    });
  } finally { activeDomain = false; }
});

test('a registered domain stays visible when refreshing the domain list fails', async () => {
  try {
    await open('settings', async page => {
      await clickText(page, 'دامنهٔ اختصاصی و HTTPS', 'summary');
      await page.waitForSelector('input[placeholder="shop.example.com"]:enabled');
      await page.type('input[placeholder="shop.example.com"]', domain.domain);
      await clickText(page, 'ثبت دامنه');
      await waitText(page, 'درخواست دامنه ثبت شد.', '[role=status]');
      await waitText(page, 'دامنه‌های حساب · ۱ از ۱');
      assert.equal(await page.$('input[placeholder="shop.example.com"]'), null);
      await waitText(page, domain.verificationToken, 'code');
      await waitText(page, 'به‌روزرسانی فهرست دامنه‌ها انجام نشد.', '[role=alert]');
      failDomainList = false;
      await clickText(page, 'تلاش مجدد');
      await page.waitForFunction(() => !document.querySelector('details [role=alert]'));
      await waitText(page, domain.domain, 'bdi');
    });
  } finally {
    domainRegistered = false;
    failDomainList = false;
  }
});
