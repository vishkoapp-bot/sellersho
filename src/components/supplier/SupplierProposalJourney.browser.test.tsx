import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { type TestContext } from 'node:test';
import { build } from 'esbuild';
import puppeteer, { type Page } from 'puppeteer';

type Route = { status?: number; body: unknown };
const productTitle = 'کیف آبی نمونه';
const cover = '/static/uploads/products/handbag.webp';
const leaf = { id: 'handbag', title: 'کیف', slug: 'handbag' };
const niche = { id: 'handbag-originals', slug: 'handbag-originals', title: 'کیف روزمره', categorySlug: leaf.slug };
const proposal = { id: 'proposal-new', title: productTitle, supplierBaseCost: 10000, created_at: '2026-11-25T10:00:00Z' };
const approval = {
  id: 'approved-1', kind: 'proposal_approved', title: 'پیشنهاد شما تأیید شد',
  body: 'کالا در کاتالوگ منتشر شد', status: 'pending', createdAt: proposal.created_at,
  payload: { proposal_id: proposal.id, product_id: 'new-product' },
};

async function mockProductUploads(page: Page, ...urls: string[]) {
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (!request.url().endsWith('/upload/product-image')) { void request.continue(); return; }
    void request.respond({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, imageUrl: urls.shift() }) });
  });
}

function attachCover(page: Page) {
  return page.$eval('#product-image-input', input => {
    const files = new DataTransfer();
    files.items.add(new File(['fixture'], 'cover.png', { type: 'image/png' }));
    (input as HTMLInputElement).files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function openSupplierFixture(t: TestContext, route: (path: string, method: string, body: unknown) => Route | undefined) {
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

test('opening an approval notification locates the published product by ID even when titles match', { timeout: 35000 }, async t => {
  let markedRead: unknown;
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/supplier/notifications') return { body: { notifications: [approval], unreadCount: 1 } };
    if (path === '/supplier/notifications/read' && method === 'POST') {
      markedRead = body;
      return { body: { unreadCount: 0 } };
    }
    if (path === '/supplier/products') return { body: [
      { id: 'old-product', title: productTitle, stock: 3, supplierBaseCost: 10000, isActive: false, offerReady: false },
      { id: 'new-product', title: productTitle, stock: 5, supplierBaseCost: 11000, offerReady: true },
    ] };
    if (path === '/supplier/products/proposals') return { body: [
      { ...proposal, status: 'approved', entity_type: 'proposed_product', product_id: 'new-product', rejection_reason: 'یادداشت تأیید مدیر' },
      { ...proposal, id: 'mutation', status: 'approved', entity_type: 'product_gallery_update' },
      { ...proposal, id: 'needs-edit', status: 'rejected', rejection_reason: 'اندازه‌ها را کامل کنید.' },
    ] };
  });
  await page.setViewport({ width: 320, height: 730 });
  await page.goto(base);
  const correctionLink = 'section[aria-labelledby="supplier-offer-progress"] a[href$="view=needs-correction"]';
  await page.waitForFunction(selector => document.querySelector(selector)?.textContent?.includes('1'), {}, correctionLink);
  await page.click(correctionLink);
  await page.waitForSelector('#proposal-card-needs-edit');
  assert.equal(await page.$('#proposal-card-proposal-new'), null);
  assert.match(await page.$eval('#proposal-card-needs-edit', card => card.textContent || ''), /اندازه‌ها را کامل کنید/);
  await page.goBack();
  const readyLink = 'section[aria-labelledby="supplier-offer-progress"] a[href$="view=offer-ready"]';
  await page.waitForFunction(selector => document.querySelector(selector)?.textContent?.includes('1'), {}, readyLink);
  await page.click(readyLink);
  await page.waitForSelector('article[aria-labelledby="supplier-product-title-new-product"]');
  assert.equal(await page.$('article[aria-labelledby="supplier-product-title-old-product"]'), null);
  assert.match(await page.$eval('article[aria-labelledby="supplier-product-title-new-product"]', article => article.textContent || ''), /قابل عرضه/);
  await page.goto(`${base}?section=products&view=propose`);
  await page.waitForSelector('section[aria-label="فرم پیشنهاد کالای جدید"]:not([hidden])');
  await page.click('header button[aria-label^="اعلان‌ها"]');
  await page.waitForSelector('dialog[open] #supplier-notifications-title');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/supplier/notifications/read')),
    clickButton('مشاهدهٔ کالای تأییدشده', 'dialog[open]'),
  ]);
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-labelledby') === 'supplier-product-title-new-product');
  assert.deepEqual(markedRead, { ids: ['approved-1'] });
  assert.equal(new URL(page.url()).searchParams.get('product'), 'new-product');
  await page.reload();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-labelledby') === 'supplier-product-title-new-product');
  await page.goto(`${base}?section=products&view=proposals`);
  const approvalCard = await page.waitForSelector('#proposal-card-proposal-new');
  assert.ok(approvalCard);
  assert.doesNotMatch(await approvalCard.evaluate(card => card.textContent || ''), /عدم تأیید/);
  assert.match(await approvalCard.evaluate(card => card.textContent || ''), /یادداشت مدیر/);
  const mutationCard = await page.waitForSelector('#proposal-card-mutation');
  assert.ok(mutationCard);
  assert.doesNotMatch(await mutationCard.evaluate(card => card.textContent || ''), /در حال فروش/);
  await clickButton('مشاهدهٔ کالای تأییدشده', '#proposal-card-proposal-new');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-labelledby') === 'supplier-product-title-new-product');
  await page.goto(`${base}?section=products&product=missing-product`);
  await page.waitForFunction(() => [...document.querySelectorAll('main [role="status"]')].some(item => item.textContent?.includes('در فهرست کالاهای حساب شما پیدا نشد')));
  assert.equal(await page.$('article[tabindex="-1"]'), null);
});

test('a first proposal survives a niche retry and draft reload, then returns for targeted correction', { timeout: 35000 }, async t => {
  let nicheLoads = 0;
  let reviewLoads = 0;
  let state: 'pending' | 'rejected' = 'pending';
  let ownedWarehouse = false;
  const writes: Record<string, unknown>[] = [];
  const corrections: unknown[] = [];
  const reason = 'توضیحات کاربرد کیف را کامل کنید.';
  const rejected = {
    id: 'rejected-1', kind: 'proposal_rejected', title: 'پیشنهاد شما نیاز به اصلاح دارد',
    body: reason, status: 'pending', createdAt: proposal.created_at, payload: { proposal_id: proposal.id },
  };
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/niches') {
      return ++nicheLoads === 1 ? { status: 503, body: { error: 'موضوع‌ها در دسترس نیستند' } } : { body: [niche] };
    }
    if (path === '/categories') return { body: [leaf] };
    if (path === '/categories/handbag/product-attributes') return { body: { attributes: [], brands: [{ id: 'one', titleFa: 'کیف ۱۲' }] } };
    if (path === '/supplier/products/origin-warehouses') return { body: ownedWarehouse ? [
      { id: 'existing-origin', name: 'انبار اصلی', cityName: 'اصفهان', isDefault: true },
      { id: 'chosen-origin', name: 'انبار محل نگهداری', cityName: 'شیراز' },
    ] : [] };
    if (path === '/supplier/products/propose' && method === 'POST') {
      writes.push(body as Record<string, unknown>);
      return { status: 201, body: { proposal_id: proposal.id, status: 'pending' } };
    }
    if (path === '/supplier/products/proposals') return { body: writes.length ? [{ ...proposal, status: state }] : [] };
    if (path === '/supplier/notifications') return { body: { notifications: state === 'rejected' ? [rejected] : [], unreadCount: state === 'rejected' ? 1 : 0 } };
    if (path === '/supplier/notifications/read') return { body: { unreadCount: 0 } };
    if (path === `/supplier/catalog/review/${proposal.id}`) return ++reviewLoads === 1 ? { status: 503, body: { error: 'بازخورد مدیر در دسترس نیست' } } : { body: {
      proposal: { ...writes[0], ...proposal, status: state },
      fields: [
        { field_key: '/title', decision: 'approved' },
        { field_key: '/description', decision: 'rejected', reason },
      ],
      history: [],
    } };
    if (path === `/supplier/catalog/review/${proposal.id}/resubmit` && method === 'POST') {
      corrections.push(body);
      state = 'pending';
      return { body: { success: true } };
    }
  });
  await page.goto(`${base}?section=products&view=propose`);
  const typeText = async (selector: string, value: string) => {
    await page.waitForSelector(selector);
    await page.focus(selector);
    await page.keyboard.sendCharacter(value);
  };
  await typeText('input[id$="-title"]', productTitle);
  await page.locator('button[aria-label^="دستهٔ اصلی،"]').click();
  await page.waitForSelector('dialog input[role=combobox]');
  await page.type('dialog input[role=combobox]', 'ناموجود');
  await page.waitForSelector('dialog [role=status]::-p-text(نتیجه‌ای پیدا نشد)');
  await clickButton('پاک کردن جست‌وجو', 'dialog');
  await page.keyboard.sendCharacter('كيف');
  await page.keyboard.press('Enter');
  await page.waitForSelector('button[aria-label^="دستهٔ اصلی، کیف"]');
  await page.locator('button[id$="-brand"]:enabled').click();
  await page.waitForSelector('dialog input[role=combobox]');
  await page.keyboard.sendCharacter('كيف ١2');
  await page.keyboard.press('Enter');
  await page.waitForSelector('button[id$="-brand"][value="کیف ۱۲"]');
  await page.click('label::-p-text(بدون برند)');
  await typeText('textarea[id$="-description"]', 'این توضیح کامل و معتبر برای ثبت یک کالا در کاتالوگ است.');
  assert.ok(await page.$('.proposal-actions .merchant-primary:disabled'));
  await mockProductUploads(page, '/invalid.webp', cover);
  await attachCover(page);
  await page.waitForSelector('.proposal-preview [role=alert]');
  assert.ok(await page.$('.proposal-actions .merchant-primary:disabled'));
  await attachCover(page);
  await clickButton('ادامه');
  assert.ok(await page.$('input[id$="-title"]'), 'step one must wait for a valid niche');
  await clickButton('دریافت دوبارهٔ موضوع‌ها');
  await page.waitForSelector('input[value="handbag-originals"]:checked');
  await clickButton('ادامه');
  await page.locator('button[id$="-warranty"]').click();
  await page.waitForSelector('dialog input[role=combobox]');
  await page.keyboard.sendCharacter('18');
  await page.waitForSelector('dialog [role=option]::-p-text(۱۸ ماه)');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { hidden: true });
  await typeText('input[aria-label="قیمت مدل اصلی"]', '۱۰۰۰۰');
  await page.waitForFunction(() => Object.keys(localStorage).some(key => {
    if (!key.startsWith('sellersho:supplier-propose-draft:')) return false;
    return JSON.parse(localStorage.getItem(key) || '{}').variants?.[0]?.cost === '10000';
  }));
  await page.reload();
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[aria-label="قیمت مدل اصلی"]')?.value === '۱۰٬۰۰۰');
  await typeText('input[aria-label="موجودی مدل اصلی"]', '۴');
  for (const [field, value] of [['weight', '۴۵۰'], ['length', '۲۵'], ['width', '۱۵'], ['height', '۱۰']]) {
    await typeText(`input[id$="-${field}"]`, value);
  }
  await clickButton('ادامه');
  await page.waitForSelector('button[id$="-fulfillment"]');
  await clickButton('ادامه');
  await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('برای ثبت موجودی اولیه، یک انبار مبدأ فعال لازم است.'));
  assert.equal(writes.length, 0);
  await clickButton('رفتن به انبارهای من');
  await page.waitForFunction(() => new URLSearchParams(location.search).get('section') === 'my-warehouses');
  ownedWarehouse = true;
  await page.goBack();
  await page.waitForSelector('button[id$="-origin"][value="existing-origin"]');
  assert.equal(await page.$eval('button[id$="-origin"]', input => (input as HTMLButtonElement).value), 'existing-origin');
  assert.equal(await page.$eval('button[id$="-fulfillment"]', input => (input as HTMLButtonElement).value), 'warehouse');
  await page.click('button[id$="-origin"]');
  await page.type('dialog input[role=combobox]', 'شيراز');
  await page.click('dialog [role=option]');
  await page.waitForSelector('button[id$="-origin"][value="chosen-origin"]');
  await clickButton('ادامه');
  await clickButton('فرستادن برای بررسی مدیر');
  await page.waitForSelector('#proposal-card-proposal-new');
  assert.equal(writes.length, 1);
  const request = writes[0];
  assert.equal(request.imageUrl, cover);
  assert.deepEqual(request.imageUrls, [cover]);
  assert.deepEqual(request.nicheIds, ['handbag-originals']);
  assert.equal(request.supplierBaseCost, 10000);
  assert.equal(request.stock, 4);
  assert.equal(request.supplierWarehouseId, 'chosen-origin');
  assert.equal(request.weightGrams, 450);
  assert.equal(request.lengthMm, 250);
  assert.ok(await page.evaluate(() => Object.keys(localStorage).every(key => !key.startsWith('sellersho:supplier-propose-draft:'))));
  await page.waitForFunction(() => new URLSearchParams(location.search).get('view') === 'proposals');
  await page.reload();
  await page.waitForSelector('#proposal-card-proposal-new');

  state = 'rejected';
  await page.click('header button[aria-label^="اعلان‌ها"]');
  await clickButton('مشاهدهٔ نتیجهٔ بازبینی', 'dialog[open]');
  await clickButton('تلاش دوباره', 'dialog[open]');
  const textArea = await page.waitForSelector('[role="dialog"] [data-field-key="/description"] textarea');
  assert.ok(textArea);
  assert.match(await page.$eval('[role="dialog"] [data-field-key="/description"]', field => field.textContent || ''), new RegExp(reason));
  assert.equal(await page.$('[role="dialog"] [data-field-key="/title"] textarea'), null);
  await textArea.focus();
  await textArea.evaluate(input => (input as HTMLTextAreaElement).select());
  const revised = 'این کیف سبک برای استفادهٔ روزانه و حمل وسایل کاری ساخته شده است.';
  await page.keyboard.sendCharacter(revised);
  await clickButton('ارسال اصلاحات برای بازبینی', '[role="dialog"]');
  await page.waitForSelector('[role="dialog"]', { hidden: true });
  assert.deepEqual(corrections, [{ data: { '/description': revised } }]);
  await page.waitForFunction(() => document.querySelector('#proposal-card-proposal-new')?.textContent?.includes('در انتظار بررسی'));
  await page.waitForFunction(() => new URLSearchParams(location.search).get('view') === 'proposals');
});

test('supplier attaches a photo while requesting warranty without leaving product details', { timeout: 35000 }, async t => {
  const requests: unknown[] = [];
  const image = '/static/uploads/products/warranty.webp';
  const description = 'توضیحات کامل کالا جهت بررسی درخواست گارانتی';
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/niches') return { body: [niche] };
    if (path === '/categories/handbag/product-attributes') return { body: { attributes: [], brands: [] } };
    if (path === '/supplier/warranties' && method === 'POST') {
      requests.push(body);
      return { status: 201, body: { success: true, id: 'requested', status: 'pending' } };
    }
  });
  await page.setViewport({ width: 390, height: 844 });
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.url().endsWith('/upload/product-image')) {
      void request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, imageUrl: image }) });
    } else void request.continue();
  });
  await page.evaluateOnNewDocument((leaf, niche, description) => {
    const key = 'sellersho:supplier-propose-draft:v1:' + JSON.stringify(['fixture', 'fixture-user']);
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 1, step: 2, title: leaf.title, description, noBrand: true, selectedNicheIds: [niche.id],
      category: { ...leaf, isLeaf: true, path: [leaf], pathDisplay: leaf.title },
    }));
  }, leaf, niche, description);
  await page.goto(base + '?section=products&view=propose');
  await page.waitForSelector('.proposal-actions .merchant-primary:disabled');
  await clickButton('درخواست گارانتی جدید');
  await page.type('dialog input:not([type=file])', 'گارانتی آزمایشی');
  assert.ok(await page.$('dialog .merchant-primary:disabled'));
  await page.$eval('dialog input[type=file]', element => {
    const data = new DataTransfer();
    data.items.add(new File(['test'], 'test.png', { type: 'image/png' }));
    (element as HTMLInputElement).files = data.files;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await clickButton('ارسال برای بررسی مدیر', 'dialog');
  await page.waitForSelector('dialog[open]', { hidden: true });
  assert.deepEqual(requests, [{ name: 'گارانتی آزمایشی', description, images: [image] }]);
  assert.ok(await page.$('.proposal-actions .merchant-primary:enabled'));
  await page.waitForFunction(() => document.querySelector('.proposal-title')?.textContent?.includes('پیش‌نویس ذخیره شد'));
  await page.reload();
  await page.waitForSelector('button[id$="-warranty"]');
  assert.equal(await page.$eval('button[id$="-warranty"]', el => (el as HTMLButtonElement).value), 'گارانتی آزمایشی');
  assert.match(await page.$eval('.proposal-editor', el => el.textContent || ''), /درخواست گارانتی برای بررسی مدیر ارسال شد/);
});

test('a zero-stock proposal does not need an origin warehouse', { timeout: 35000 }, async t => {
  let submitted: Record<string, unknown> | undefined;
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/niches') return { body: [niche] };
    if (path === '/supplier/products/origin-warehouses') return { body: [] };
    if (path === '/supplier/products/propose' && method === 'POST') {
      submitted = body as Record<string, unknown>;
      return { status: 500, body: {} };
    }
    if (path === '/supplier/products/proposals') return { body: submitted ? [{
      ...proposal, ...submitted, status: 'pending', entity_type: 'proposed_product',
      variants: (submitted.variants as object[]).map(row => ({ ...row, variant_name: 'پیش‌فرض' })),
    }] : [] };
  });
  await page.evaluateOnNewDocument((leaf, niche, title, cover) => {
    const key = 'sellersho:supplier-propose-draft:v1:' + JSON.stringify(['fixture', 'fixture-user']);
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify({
      version: 1, step: 3, title, noBrand: true, images: [cover],
      category: { isLeaf: true, slug: leaf.slug, title: leaf.title, path: [leaf], pathDisplay: leaf.title },
      selectedNicheIds: [niche.id], description: 'این توضیح کامل و معتبر برای ثبت یک کالا در کاتالوگ است.',
      productType: 'simple', productSchema: { version: 2, type: 'simple', attributes: [] },
      variants: [{ id: 'fc3aeeb3-17a2-4c62-9ca4-01d40d9480d2', selection: {}, name: 'مدل اصلی', cost: '10000', stock: '0', active: true }],
      weightGrams: '450', lengthCm: '25', widthCm: '15', heightCm: '10',
    }));
  }, leaf, niche, productTitle, cover);
  await page.goto(`${base}?section=products&view=propose`);
  await page.waitForSelector('button[id$="-fulfillment"]');
  await clickButton('ادامه');
  await page.waitForSelector('.proposal-actions .merchant-primary:enabled');
  await page.click('button[aria-label="حذف تصویر ۱"]');
  assert.ok(await page.$('.proposal-actions .merchant-primary:disabled'));
  await page.click('.proposal-actions .merchant-primary');
  assert.equal(Boolean(submitted), false);
  await page.waitForFunction(() => Object.keys(localStorage).some(key => {
    if (!key.startsWith('sellersho:supplier-propose-draft:')) return false;
    const draft = JSON.parse(localStorage.getItem(key) || '{}');
    return draft.step === 4 && draft.images?.length === 0;
  }));
  await page.reload();
  await page.waitForSelector('.proposal-actions .merchant-primary:disabled');
  assert.equal(Boolean(submitted), false);
  await mockProductUploads(page, cover);
  await attachCover(page);
  await clickButton('فرستادن برای بررسی مدیر');
  await page.waitForSelector('#proposal-card-proposal-new');
  assert.equal(submitted?.stock, 0);
  assert.equal(submitted?.supplierWarehouseId, '');
});

test('multi-model submission keeps the draft on rejection and verifies an uncertain receipt by SKU', { timeout: 35000 }, async t => {
  let submittedMany: Record<string, unknown> | undefined;
  let attempts = 0;
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/niches') return { body: [niche] };
    if (path === '/supplier/products/origin-warehouses') return { body: [{ id: 'chosen-origin', name: 'انبار محل نگهداری', cityName: 'شیراز' }] };
    if (path === '/supplier/products/propose' && method === 'POST') {
      attempts++;
      submittedMany = body as Record<string, unknown>;
      if (attempts === 1) return { status: 400, body: { error: 'قیمت کالا معتبر نیست.' } };
      if (attempts === 2) return { status: 200, body: { status: 'pending' } };
      if (attempts === 4) return { status: 400, body: { error: 'SKU UUID is already used by another product or proposal' } };
      return { status: 503, body: {} };
    }
    if (path === '/supplier/products/proposals') return { body: submittedMany ? [{
      ...proposal, ...submittedMany, status: 'pending', entity_type: 'proposed_product',
      ...(attempts < 4 ? { variants: [] } : {}),
    }] : [] };
  });
  await page.evaluateOnNewDocument((leaf, niche, title, cover) => {
    const key = 'sellersho:supplier-propose-draft:v1:' + JSON.stringify(['fixture', 'fixture-user']);
    if (localStorage.getItem(key)) return;
    const axis = 'requested:' + crypto.randomUUID();
    const values = ['کوچک', 'بزرگ'].map(label => ({ id: 'requestedv:' + crypto.randomUUID(), label }));
    localStorage.setItem(key, JSON.stringify({
      version: 1, step: 4, warehouseId: 'chosen-origin', title, noBrand: true, images: [cover],
      category: { isLeaf: true, slug: leaf.slug, title: leaf.title, path: [leaf], pathDisplay: leaf.title },
      selectedNicheIds: [niche.id], description: 'این توضیح کامل و معتبر برای ثبت یک کالا در کاتالوگ است.',
      productType: 'variable', productSchema: { version: 2, type: 'variable', attributes: [
        { id: axis, name: 'اندازه', source: 'requested', role: 'axis', values },
      ] },
      variants: values.map(({ id, label }, i) => ({ id: crypto.randomUUID(), selection: { [axis]: id },
        name: 'اندازه: ' + label, cost: '12000', stock: String(i * 3), active: true, selected: true })),
      weightGrams: '450', lengthCm: '25', widthCm: '15', heightCm: '10',
    }));
  }, leaf, niche, productTitle, cover);
  await page.goto(`${base}?section=products&view=propose`);
  const submit = () => clickButton('فرستادن برای بررسی مدیر');
  await submit();
  await page.waitForSelector('.proposal-actions [role=alert]');
  assert.equal(attempts, 1);
  assert.equal(submittedMany?.stock, 3);
  assert.equal((submittedMany?.variants as unknown[]).length, 2);
  await page.reload();
  await submit();
  await page.waitForFunction(() => document.querySelector('.proposal-actions [role=alert]')?.textContent?.includes('پیشنهادها'));
  assert.equal(attempts, 2);
  await submit();
  await page.waitForFunction(() => document.querySelector('.proposal-actions [role=alert]')?.textContent?.includes('پیشنهادها'));
  assert.equal(attempts, 3);
  await submit();
  await page.waitForSelector('#proposal-card-proposal-new');
  assert.equal(attempts, 4);
});

test('a rejected legacy price can be corrected using Persian digits and grouping', { timeout: 35000 }, async t => {
  let correction: unknown;
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    const record = { ...proposal, status: correction ? 'pending' : 'rejected' };
    if (path === '/supplier/products/proposals') return { body: [record] };
    if (path === `/supplier/catalog/review/${proposal.id}`) return { body: {
      proposal: record, fields: [{ field_key: 'price_c', decision: 'rejected', reason: 'قیمت عمده را اصلاح کنید.' }], history: [],
    } };
    if (path === `/supplier/catalog/review/${proposal.id}/resubmit` && method === 'POST') {
      correction = body;
      return { body: { success: true } };
    }
  });
  await page.goto(`${base}?section=products&view=proposals`);
  await clickButton('بازخورد و ارسال مجدد');
  const price = await page.waitForSelector('dialog[open] input[inputmode="numeric"]');
  assert.ok(price);
  await price.focus();
  await price.evaluate(input => (input as HTMLInputElement).select());
  await page.keyboard.sendCharacter('۱۲٬۳۴۵');
  await clickButton('اصلاح و ارسال مجدد', 'dialog[open]');
  await page.waitForSelector('dialog[open]', { hidden: true }).catch(cause => {
    throw new Error('The review dialog did not close after entering a valid localized wholesale price', { cause });
  });
  assert.deepEqual(correction, { data: { supplierBaseCost: 12345 } });
  await clickButton('دیدن نظر مدیر درباره هر بخش');
});

test('published product edits and sale suspension await approval and leave the current card unchanged', { timeout: 35000 }, async t => {
  const writes: unknown[] = [];
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/supplier/products') return { body: [{ id: 'published', title: productTitle, stock: 3, supplierBaseCost: 10000, isActive: true, offerReady: true }] };
    if (path === '/categories') return { body: [leaf] };
    if (path === '/niches') return { body: [niche] };
    if (path === '/supplier/products/proposals' && writes.length >= 2) return { body: [{
      id: 'change-1', entity_type: 'product_amendment', productId: 'published', title: productTitle,
      operation: 'details', status: 'rejected', previous: { title: productTitle, brand: 'قدیمی' },
      changes: { title: productTitle + ' چرمی', brand: 'دیگر' }, rejection_reason: 'نام را اصلاح کنید.',
    }] };
    if (path === '/supplier/products/published/details' && method === 'GET') return { body: {
      title: productTitle, categorySlug: leaf.slug, nicheIds: [niche.id], brand: '', barcode: '', warranty: '',
      description: 'توضیحات کامل کالا برای بررسی مشخصات محصول و ثبت ویرایش', specs: {}, isOriginal: true,
      weightGrams: 400, lengthMm: 500, widthMm: 100, heightMm: 200, preparationDays: 1, fulfillmentMethod: 'warehouse',
    } };
    if (method === 'PUT' && path.startsWith('/supplier/products/published/')) {
      writes.push(body);
      return { status: 202, body: { status: 'pending', amendmentId: 'change-' + writes.length } };
    }
  });
  await page.goto(base + '?section=products&product=published');
  await clickButton('ویرایش اطلاعات');
  await page.waitForSelector('dialog fieldset input');
  await page.focus('dialog fieldset input');
  await page.keyboard.press('End');
  await page.keyboard.sendCharacter(' چرمی');
  await clickButton('ارسال برای تأیید سوپرادمین', 'dialog');
  await page.waitForSelector('dialog', { hidden: true });
  assert.equal((writes[0] as { title: string }).title, productTitle + ' چرمی');
  assert.equal(await page.$eval('.supply-product h3', el => el.textContent?.trim()), productTitle);
  await page.click('.supply-product summary');
  await clickButton('توقف فروش');
  await clickButton('ارسال برای تأیید سوپرادمین', 'dialog');
  await page.waitForSelector('dialog', { hidden: true });
  assert.deepEqual(writes[1], { isActive: false });
  assert.match(await page.$eval('.supply-product', el => el.textContent ?? ''), /توقف فروش/);
  await page.goto(base + '?section=products&view=proposals');
  await clickButton('اصلاح و ارسال مجدد');
  await page.waitForSelector('dialog fieldset input');
  assert.deepEqual(await page.$$eval('dialog fieldset input', nodes => nodes.slice(0, 2).map(n => (n as HTMLInputElement).value)), [productTitle + ' چرمی', '']);
  await clickButton('ارسال برای تأیید سوپرادمین', 'dialog');
  await page.waitForSelector('dialog', { hidden: true });
  assert.equal(writes.length, 3);
});
