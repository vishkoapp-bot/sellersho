import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'puppeteer';
import { openSupplierFixture } from './supplierBrowserFixture';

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

test('opening an approval notification locates the published product by ID even when titles match', { timeout: 35000 }, async t => {
  let markedRead: unknown;
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/supplier/exclusivity-challenges') return { body: [
      { id: 'pending', productTitle: 'درخواست باز انحصار', status: 'pending' },
      { id: 'resolved', productTitle: 'نتیجهٔ قبلی', status: 'rejected' },
    ] };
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
      { ...proposal, id: 'pending-edit', entity_type: 'product_amendment', productId: 'old-product', status: 'pending' },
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
  await page.waitForSelector('#proposal-card-pending-edit');
  const queue = await page.$$eval('[id^="proposal-card-"]', cards => cards.map(c => c.id));
  assert.deepEqual(queue, ['proposal-card-pending-edit']);
  assert.deepEqual(await page.$$eval('.supply-product-tabs button', buttons => buttons.map(b => b.textContent)),
    ['کالاهای من', 'نیازمند اصلاح', 'در انتظار بررسی', 'مکمل‌ها']);
  await page.waitForFunction(() => document.body.innerText.includes('درخواست باز انحصار'));
  assert.doesNotMatch(await page.$eval('.supply-catalog', el => el.textContent ?? ''), /یادداشت مدیر|اندازه‌ها را کامل کنید|نتیجهٔ قبلی/);
  await clickButton('کالاهای من', '.supply-product-tabs');
  await page.waitForSelector('#supplier-product-title-new-product');
  const approved = await page.$eval('article[aria-labelledby="supplier-product-title-new-product"]', n => n.textContent || '');
  assert.match(approved, /یادداشت مدیر.*یادداشت تأیید مدیر/);
  assert.doesNotMatch(approved, /عدم تأیید/);
  assert.equal(await page.$('#proposal-card-mutation'), null);
  await page.click('.supply-catalog details.supply-fold summary');
  await page.waitForFunction(() => document.body.innerText.includes('نتیجهٔ قبلی'));
  await page.goto(`${base}?section=products&product=missing-product`);
  await page.waitForFunction(() => [...document.querySelectorAll('main [role="status"]')].some(item => item.textContent?.includes('در فهرست کالاهای حساب شما پیدا نشد')));
  assert.equal(await page.$('article[tabindex="-1"]'), null);
});

test('requesting a brand opens a separate page, sends proof privately and preserves product input', { timeout: 35000 }, async t => {
  const { page, base, clickButton } = await openSupplierFixture(t, path => {
    if (path === '/niches') return { body: [niche] };
    if (path === '/categories') return { body: [leaf] };
  });
  await page.setViewport({ width: 390, height: 844 });
  await page.setRequestInterception(true);
  let count = 0;
  page.on('request', request => {
    if (request.url().endsWith('/supplier/brands') && request.method() === 'POST') {
      count++;
      assert.match(request.headers()['content-type'], /^multipart\/form-data/);
      void request.respond({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'test-brand', status: 'pending' }) });
    } else void request.continue();
  });
  await page.goto(base + '?section=products&view=propose');
  await page.locator('input[id$="-title"]').fill(productTitle);
  await page.locator('a[href="#request-brand"]').click();
  await page.waitForSelector('input[name="origin"]');
  assert.equal(await page.$('input[id$="-title"]'), null);
  await page.click('[value="foreign"]');
  await page.click('[value="public"]');
  assert.ok(await page.$('input[name="website"]:required'));
  assert.ok(await page.$('textarea[name="description"]:required'));
  assert.equal(await page.$('input[type="file"]'), null);
  await page.click('[value="iran"]');
  await page.click('[value="agent"]');
  await page.type('input[name="name"]', 'Example');
  await page.click('[value="false"]');
  await clickButton('ارسال برای بررسی');
  assert.equal(count, 0);
  await page.$eval('input[type="file"]', input => {
    const files = new DataTransfer();
    files.items.add(new File(['%PDF-1.6'], 'proof.pdf', { type: 'application/pdf' }));
    (input as HTMLInputElement).files = files.files;
  });
  await clickButton('ارسال برای بررسی');
  await page.waitForFunction(() => document.body.innerText.includes('test-brand'));
  assert.equal(count, 1);
  await clickButton('بازگشت به کالا');
  await page.waitForSelector('input[id$="-title"]');
  assert.equal(await page.$eval('input[id$="-title"]', input => (input as HTMLInputElement).value), productTitle);
});

test('a first proposal survives a niche retry and draft reload, then returns for targeted correction', { timeout: 35000 }, async t => {
  let nicheLoads = 0;
  let brandApproved = false;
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
    if (path === '/supplier/brands') return { body: brandApproved ? [{ id: -1, titleFa: 'کیف ۱۲', titleEn: '' }] : [] };
    if (path === '/categories/handbag/product-attributes') return { body: { attributes: [], brands: [] } };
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
      return { body: { ok: true, id: proposal.id, status: 'pending' } };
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
  assert.doesNotMatch(await page.$eval('dialog[open]', el => el.textContent ?? ''), /کیف ۱۲/);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { hidden: true });
  brandApproved = true;
  await page.locator('button[id$="-brand"]:enabled').click();
  await page.waitForFunction(() => document.querySelector('dialog[open]')?.textContent?.includes('کیف ۱۲'));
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
  assert.equal(await page.$('input[aria-label="قیمت پیشنهادی شما"]'), null);
  await page.click('input[name="productType"]');
  assert.equal(await page.$('input[aria-label^="ایجاد ترکیب"]'), null);
  assert.equal(await page.$$eval('[data-sku-id] input[inputmode="numeric"]', inputs => inputs.length), 2);
  const saleToggle = 'input[aria-label="فعال کردن حراج"]';
  const saleInput = 'input[aria-label="قیمت حراج"]';
  assert.equal(await page.$(saleInput), null);
  await page.click(saleToggle);
  await typeText(saleInput, '۹۰۰۰');
  await page.click(saleToggle);
  assert.equal(await page.$(saleInput), null);
  await typeText('input[aria-label="قیمت پیشنهادی شما"]', '۱۰۰۰۰');
  await page.waitForFunction(() => Object.keys(localStorage).some(key => {
    if (!key.startsWith('sellersho:supplier-propose-draft:')) return false;
    return JSON.parse(localStorage.getItem(key) || '{}').variants?.[0]?.cost === '10000';
  }));
  await page.reload();
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[aria-label="قیمت پیشنهادی شما"]')?.value === '۱۰٬۰۰۰');
  await typeText('input[aria-label="موجودی اولیه"]', '۴');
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
  assert.equal((request.variants as { sale_price: number | null }[])[0].sale_price, null);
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
  assert.equal(Object.hasOwn(submitted ?? {}, 'barcode'), false);
  assert.equal(submitted?.supplierWarehouseId, '');
});

test('multi-model submission keeps the draft on rejection and verifies an uncertain receipt by SKU', { timeout: 35000 }, async t => {
  let submittedMany: Record<string, unknown> | undefined;
  let attempts = 0;
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/categories/handbag/product-attributes') return { body: { attributes: [], brands: [] } };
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
        name: 'اندازه: ' + label, cost: i ? '14000' : '12000', stock: String(i * 3), active: true, selected: true })),
      weightGrams: '450', lengthCm: '25', widthCm: '15', heightCm: '10',
    }));
  }, leaf, niche, productTitle, cover);
  await page.goto(`${base}?section=products&view=propose`);
  const submit = () => clickButton('فرستادن برای بررسی مدیر');
  await page.click('.supply-progress li:nth-child(2) button');
  await page.waitForSelector('[data-sku-id]');
  assert.equal(await page.$$eval('[data-sku-id] > .supply-pair input[inputmode="numeric"]', inputs => inputs.map(input => input.value).join('|')), '۱۲٬۰۰۰|۰|۱۴٬۰۰۰|۳');
  assert.equal(await page.$('input[aria-label^="قیمت حراج"]'), null);
  await page.click('input[aria-label^="فعال کردن حراج"]');
  assert.equal((await page.$$('input[aria-label^="قیمت حراج"]')).length, 1);
  await page.type('input[aria-label^="قیمت حراج"]', '13300');
  await clickButton('ادامه');
  await page.waitForSelector('button[id$="-fulfillment"]');
  await clickButton('ادامه');
  await submit();
  await page.waitForSelector('.proposal-actions [role=alert]');
  assert.equal(attempts, 1);
  assert.equal(submittedMany?.stock, 3);
  assert.equal(submittedMany?.supplierBaseCost, 12000);
  const rows = submittedMany?.variants as Array<{ supplier_base_cost: number; stock: number; sale_price: number | null }>;
  assert.deepEqual(rows.map(row => [row.supplier_base_cost, row.stock, row.sale_price]), [[12000, 0, 13300], [14000, 3, null]]);
  await page.reload();
  await submit();
  await page.waitForFunction(() => document.querySelector('.proposal-actions [role=alert]')?.textContent?.includes('در انتظار بررسی'));
  assert.equal(attempts, 2);
  await submit();
  await page.waitForFunction(() => document.querySelector('.proposal-actions [role=alert]')?.textContent?.includes('در انتظار بررسی'));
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
      proposal: record, fields: [{ field_key: 'price_c', decision: 'rejected', reason: 'قیمت پیشنهادی شما را اصلاح کنید.' }], history: [],
    } };
    if (path === `/supplier/catalog/review/${proposal.id}/resubmit` && method === 'POST') {
      correction = body;
      return { body: { ok: true, id: proposal.id, status: 'pending' } };
    }
  });
  await page.goto(`${base}?section=products&view=needs-correction`);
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
    if (path === '/supplier/products/published/images') return { body: [{ id: 'primary', imageUrl: cover }] };
    if (path === '/categories/handbag/product-attributes') return { body: { attributes: [], brands: [] } };
    if (path === '/categories') return { body: [leaf] };
    if (path === '/niches') return { body: [niche] };
    if (path === '/supplier/products/proposals' && writes.length >= 2) return { body: [{
      id: 'change-1', entity_type: 'product_amendment', productId: 'published', title: productTitle,
      operation: 'details', status: 'rejected', previous: { title: productTitle, brand: 'قدیمی' },
      changes: { title: productTitle + ' چرمی', brand: 'دیگر' }, rejection_reason: 'نام را اصلاح کنید.',
    }] };
    if (path === '/supplier/products/published/details' && method === 'GET') return { body: {
      title: productTitle, categorySlug: leaf.slug, nicheIds: [niche.id], brand: '', barcode: '000712', warranty: '',
      description: 'توضیحات کامل کالا برای بررسی مشخصات محصول و ثبت ویرایش', specs: {}, isOriginal: true,
      packagingLengthMm: 0, packagingWidthMm: 0, packagingHeightMm: 0, weightGrams: 400, lengthMm: 503, widthMm: 100, heightMm: 200, preparationDays: 1, fulfillmentMethod: 'warehouse',
    } };
    if (method === 'PUT' && path.startsWith('/supplier/products/published/')) {
      writes.push(body);
      return { status: 202, body: { status: 'pending', amendmentId: 'change-' + writes.length } };
    }
  });
  await page.goto(base + '?section=products&product=published');
  await clickButton('ویرایش کالا');
  const titleInput = '.supply-proposal input[id$="-title"]';
  await page.waitForSelector(titleInput);
  assert.equal(await page.$('dialog[open]'), null);
  assert.equal(await page.$eval(titleInput, n => (n as HTMLInputElement).value), productTitle);
  await page.focus(titleInput);
  await page.keyboard.press('End');
  await page.keyboard.sendCharacter(' چرمی');
  await page.click('.supply-progress li:last-child button');
  await clickButton('ذخیرهٔ تغییرات', '.supply-proposal');
  await page.waitForSelector('.supply-proposal', { hidden: true });
  assert.equal((writes[0] as { title: string }).title, productTitle + ' چرمی');
  assert.equal((writes[0] as { barcode: string }).barcode, '000712');
  assert.equal(await page.$eval('.supply-product h3', el => el.textContent?.trim()), productTitle);
  await clickButton('ویرایش کالا');
  await page.waitForSelector(titleInput);
  await page.click('.supply-progress li:nth-child(2) button');
  assert.doesNotMatch(await page.$eval('.proposal-editor', el => el.textContent ?? ''), /بارکد|000712/);
  await page.click('.proposal-editor input[type=checkbox]');
  await page.click('.supply-progress li:last-child button');
  await clickButton('ذخیرهٔ تغییرات', '.supply-proposal');
  await page.waitForSelector('.supply-proposal', { hidden: true });
  assert.deepEqual(writes[1], { edits: [{ operation: 'availability', changes: { isActive: false } }] });
  assert.match(await page.$eval('.supply-product', el => el.textContent ?? ''), /تأییدشده/);
  await page.goto(base + '?section=products&view=needs-correction');
  await clickButton('اصلاح و ارسال مجدد');
  await page.waitForSelector(titleInput);
  assert.equal(await page.$eval(titleInput, n => (n as HTMLInputElement).value), productTitle + ' چرمی');
  await page.click('.supply-progress li:last-child button');
  await clickButton('ذخیرهٔ تغییرات', '.supply-proposal');
  await page.waitForSelector('.supply-proposal', { hidden: true });
  assert.equal(writes.length, 3);
  assert.equal((writes[2] as {brand:string}).brand, '');
  assert.equal((writes[2] as {lengthMm:number}).lengthMm, 503);
});

for (const kind of ['legacy', 'simple', 'variable']) test('one revision for price, inventory and model edits — ' + kind, { timeout: 45000 }, async t => {
  const sku = kind !== 'legacy';
  const simple = kind === 'simple';
  const writes: { edits: {operation: string; changes: any}[] }[] = [];
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/supplier/products') return { body: [{ id: 'p1', title: productTitle, stock: 3, supplierBaseCost: 10000,
      productType: kind, schemaVersion: sku ? 2 : 1, isActive: true, offerReady: true }] };
    if (path === '/categories/handbag/product-attributes') return { body: { attributes: [], brands: [] } };
    if (path === '/categories') return { body: [leaf] };
    if (path === '/niches') return { body: [niche] };
    if (path === '/supplier/products/proposals' && writes.length === 2) return { body: [{
      id: 'edit-1', entity_type: 'product_amendment', productId: 'p1', title: productTitle, status: 'rejected',
      operation: 'revision', changes: writes[1], previous: { edits: [
        { changes: 10000 }, { changes: { stock: sku ? 2 : 3 } }, { changes: { price: 15000 } },
        { changes: simple ? { sale: 9000, from: null, to: null } : { name: 'کیف آبی', active: true } },
      ] }, rejection_reason: 'قیمت را بازبینی کنید.',
    }] };
    if (path === '/supplier/products/p1/images') return { body: [{ id: 'primary', imageUrl: cover }] };
    if (path === '/supplier/products/p1/variants') return { body: { variants: sku ? [
      { id: 'first', variant_name: 'کیف آبی', stock: 2, spnc: 'SKU1', inventory_mode: 'tracked', supplier_base_cost: 15000, is_default: true, sale_price: simple ? 9000 : null },
      ...(simple ? [] : [{ id: 'second', variant_name: 'کیف سبز', stock: 1, spnc: 'SKU2', inventory_mode: 'legacy' }]),
    ] : [] } };
    if (path === '/supplier/products/p1/details') return { body: {
      title: productTitle, categorySlug: leaf.slug, nicheIds: [niche.id], brand: 'برند اولیه', barcode: '0007', warranty: 'گارانتی پیشین',
      description: 'توضیحات کامل کالا برای بررسی مشخصات محصول و ثبت ویرایش', specs: { جنس: 'چرم' }, isOriginal: false,
      weightGrams: 400, lengthMm: 503, widthMm: 100, heightMm: 200, preparationDays: 1, fulfillmentMethod: 'warehouse',
      packagingLengthMm: 0, packagingWidthMm: 0, packagingHeightMm: 0,
    } };
    if (method === 'PUT' && path === '/supplier/products/p1/revision') {
      writes.push(body as typeof writes[number]);
      return writes.length === 1 ? { status: 409, body: { error: 'نیاز به بررسی مجدد' } }
        : { status: 202, body: { status: 'pending', amendmentId: 'edit-1' } };
    }
  });
  await page.setViewport({ width: sku ? 390 : 1440, height: 900 });
  await page.goto(base + '?section=products');
  await clickButton('ویرایش کالا');
  await page.waitForSelector('.supply-proposal input[id$="-title"]');
  await page.click('.supply-progress li:nth-child(2) button');
  const fill = async (name: string, text: string, index = 0) => {
    const input = await page.waitForFunction((name, index) => [...document.querySelectorAll('.proposal-editor label')].filter(l => l.textContent?.includes(name))[index]?.querySelector('input'), {}, name, index);
    const control = input.asElement();
    assert.ok(control);
    await control.evaluate(el => {
      if (!(el instanceof HTMLInputElement)) throw new Error('Expected an editable input');
      el.focus();
      el.select();
    });
    await page.keyboard.sendCharacter(text);
  };
  if (simple) {
    const prices = await page.$$eval('.revision-prices input', inputs => inputs.map(input => input.value));
    assert.deepEqual(prices, ['۱۵٬۰۰۰', '۲']);
    assert.ok(await page.$('input[aria-label="فعال کردن حراج"]:checked'));
    await page.click('input[aria-label="فعال کردن حراج"]');
    assert.equal(await page.$('input[aria-label="قیمت حراج"]'), null);
  }
  if (kind === 'variable') {
    assert.equal(await page.$$eval('.revision-prices label', labels => labels.filter(label => label.textContent?.includes('قیمت')).length), 2);
    assert.equal(await page.$('input[aria-label^="قیمت حراج"]'), null);
    await fill('قیمت مدل', '۱۲٬۰۰۰', 1);
    await page.waitForFunction(() => document.querySelector('.proposal-editor')?.textContent?.includes('به‌صورت مستقل قابل تغییر نیست'));
    await page.click('.proposal-editor fieldset fieldset .revision-section > summary');
    await fill('نام مدل', 'کیف آبی روشن');
    await fill('قیمت مدل', '١٣٠٠٠');
  } else await fill('قیمت پیشنهادی شما', '۱۲٬۰۰۰');
  await fill(kind === 'variable' ? 'موجودی مدل' : 'موجودی کالا', '۰');
  assert.doesNotMatch(await page.$eval('.proposal-editor', el => el.textContent ?? ''), /علت اصلاح موجودی/);
  assert.equal(writes.length, 0);
  await clickButton('ادامه');
  const prep = 'input[id$="-prep-days"]';
  await page.waitForSelector(prep);
  await page.$eval(prep, input => (input as HTMLInputElement).select());
  await page.keyboard.press('Backspace');
  await clickButton('ادامه');
  await page.waitForSelector(prep + '[aria-invalid=true]');
  assert.equal(writes.length, 0);
  await page.focus(prep);
  await page.keyboard.sendCharacter('۱');
  await clickButton('ادامه');
  assert.doesNotMatch(await page.$eval('.proposal-editor', el => el.textContent ?? ''), /علت اصلاح موجودی/);
  await clickButton('ذخیرهٔ تغییرات');
  await page.waitForSelector('.proposal-actions [role=alert]');
  await clickButton('ذخیرهٔ تغییرات');
  await page.waitForSelector('.supply-proposal', { hidden: true });
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], writes[1]);
  const { edits } = writes[1];
  assert.deepEqual(edits.map(e => e.operation), sku ? ['pricing', 'stock', 'variants/first/pricing', simple ? 'variants/first/sale' : 'variants/first/model'] : ['pricing', 'stock']);
  assert.equal(edits[0].changes.new_supplier_base_cost, 12000);
  assert.deepEqual(edits[1].changes, { new_stock: 0, reason: 'ویرایش دستی موجودی توسط تأمین‌کننده', expectedStock: sku ? 2 : 3, ...(sku ? { variantId: 'first' } : {}) });
  if (simple) {
    assert.equal(edits[2].changes.supplierBaseCost, 12000);
    assert.deepEqual(edits[3].changes, { salePrice: null });
  } else if (sku) {
    assert.equal(edits[2].changes.supplierBaseCost, 13000);
    assert.equal(edits[3].changes.name, 'کیف آبی روشن');
  }
  assert.match(await page.$eval('.supply-product', el => el.textContent ?? ''), /۱۰٬۰۰۰/);
  await page.goto(base + '?section=products&view=needs-correction');
  await clickButton('اصلاح و ارسال مجدد');
  await page.waitForSelector('.supply-progress li:nth-child(2) button');
  await page.click('.supply-progress li:nth-child(2) button');
  await page.waitForSelector('.proposal-editor input[inputmode="numeric"]');
  const restored = await page.$$eval('.proposal-editor input', nodes => nodes.map(el => el.value));
  assert.ok(restored.includes('۱۲٬۰۰۰') && restored.includes('۰'));
  assert.doesNotMatch(await page.$eval('.proposal-editor', el => el.textContent ?? ''), /علت اصلاح موجودی/);
  assert.ok(!restored.includes('ویرایش دستی موجودی توسط تأمین‌کننده'));
  if (simple) assert.equal(await page.$('input[aria-label="قیمت حراج"]'), null);
  if (kind === 'variable') assert.ok(restored.includes('کیف آبی روشن') && restored.includes('۱۳٬۰۰۰'));
});

test('editing retries a missing response, protects the proposal draft and searches a large model list', { timeout: 45000 }, async t => {
  let reads = 0;
  let mutations = 0;
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method) => {
    if (method !== 'GET' && path.startsWith('/supplier/products')) mutations++;
    if (path === '/supplier/products') return { body: [{ id: 'many', title: productTitle, stock: 0, schemaVersion: 2, supplierBaseCost: 21000, isActive: true, offerReady: true }] };
    if (path === '/categories') return { body: [leaf] };
    if (path === '/categories/handbag/product-attributes') return { body: { attributes: [], brands: [] } };
    if (path === '/niches') return { body: [niche] };
    if (path === '/supplier/products/many/details') {
      if (++reads === 1) return { status: 503, body: { error: 'خواندن کالا ناموفق بود' } };
      return { body: {
        title: productTitle, categorySlug: leaf.slug, nicheIds: [niche.id], brand: '', barcode: '', warranty: '',
        description: 'توضیحات کامل کالا برای بررسی مشخصات محصول و ثبت ویرایش', specs: {}, isOriginal: false,
        weightGrams: 400, lengthMm: 503, widthMm: 100, heightMm: 200, preparationDays: 1, fulfillmentMethod: 'warehouse',
        packagingLengthMm: 0, packagingWidthMm: 0, packagingHeightMm: 0,
      } };
    }
    if (path === '/supplier/products/many/images') return { body: [{ imageUrl: cover }] };
    if (path === '/supplier/products/many/variants') return { body: Array.from({ length: 47 }, (_, i) => ({
      id: 'v' + i, spnc: 'SKU' + (i + 1), variant_name: productTitle.repeat(4) + ' ' + (i + 1), stock: 0,
    })) };
  });
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(base + '?section=products');
  await clickButton('پیشنهاد کالای جدید');
  const titleInput = '.supply-proposal input[id$="-title"]';
  await page.waitForSelector(titleInput);
  await page.focus(titleInput);
  await page.keyboard.sendCharacter('پیش‌نویس کالای دیگر');
  await clickButton('بازگشت به کالاها');
  await clickButton('ویرایش کالا');
  await clickButton('تلاش دوباره', '#supplier-proposal-form');
  await page.waitForSelector(titleInput);
  assert.equal(await page.$eval(titleInput, el => (el as HTMLInputElement).value), productTitle);
  await page.click('.supply-progress li:nth-child(2) button');
  const search = 'input[aria-label="جست‌وجوی مدل"]';
  await page.waitForSelector(search);
  await page.focus(search);
  await page.keyboard.sendCharacter('SKU۴۷');
  await page.waitForFunction(() => document.querySelectorAll('.proposal-editor fieldset fieldset').length === 1);
  assert.match(await page.$eval('.proposal-editor fieldset fieldset', el => el.textContent ?? ''), /SKU47/);
  await page.click('.supply-progress li:nth-child(4) button');
  await page.waitForFunction(() => document.querySelector('.proposal-actions')?.textContent?.includes('هنوز تغییری'));
  await clickButton('بازگشت به کالاها');
  await clickButton('پیشنهاد کالای جدید');
  await page.waitForSelector(titleInput);
  assert.equal(await page.$eval(titleInput, el => (el as HTMLInputElement).value), 'پیش‌نویس کالای دیگر');
  assert.equal(mutations, 0);
});

test('gallery and model additions and removals submit as one pending revision', { timeout: 35000 }, async t => {
  const writes: unknown[] = [];
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/supplier/products') return { body: [{ id: 'published', title: productTitle, stock: 3, supplierBaseCost: 10000, isActive: true, offerReady: true }] };
    if (path === '/supplier/products/published/variants') return { body: [{ id: 'old', variant_name: 'قدیمی', stock: 0, spnc: 'old' }] };
    if (path === '/supplier/products/published/images') return { body: [{ id: 'primary', imageUrl: cover }, { id: 'second', imageUrl: '/static/uploads/products/second.webp' }] };
    if (path === '/categories/handbag/product-attributes') return { body: { attributes: [], brands: [] } };
    if (path === '/categories') return { body: [leaf] };
    if (path === '/niches') return { body: [niche] };
    if (path === '/supplier/products/published/details' && method === 'GET') return { body: {
      title: productTitle, categorySlug: leaf.slug, nicheIds: [niche.id], brand: '', barcode: '000712', warranty: '',
      description: 'توضیحات کامل کالا برای بررسی مشخصات محصول و ثبت ویرایش', specs: {}, isOriginal: true,
      packagingLengthMm: 0, packagingWidthMm: 0, packagingHeightMm: 0, weightGrams: 400, lengthMm: 503, widthMm: 100, heightMm: 200, preparationDays: 1, fulfillmentMethod: 'warehouse',
    } };
    if (method !== 'GET' && path.startsWith('/supplier/products/')) {
      assert.equal(path, '/supplier/products/published/revision');
      writes.push(body);
      return { status: 202, body: { status: 'pending', amendmentId: 'change-' + writes.length } };
    }
  });
  await page.setViewport({ width: 390, height: 844 });
  const image = '/static/uploads/products/41e73197-6294-4458-a934-59babccd33fa.webp';
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.url().endsWith('/upload/product-image')) {
      void request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, imageUrl: image }) });
    } else void request.continue();
  });
  await page.goto(base + '?section=products&product=published');
  await clickButton('ویرایش کالا');
  const titleInput = '.supply-proposal input[id$="-title"]';
  await page.waitForSelector(titleInput);
  await page.click('.supply-progress li:last-child button');
  await page.click('button[aria-label="حذف تصویر ۱"]');
  await page.click('.supply-progress li:nth-child(2) button');
  await page.click('.proposal-editor fieldset fieldset .revision-section > summary');
  await clickButton('حذف تنوع');
  await clickButton('لغو حذف');
  await page.click('.proposal-editor fieldset fieldset .revision-section > summary');
  await clickButton('حذف تنوع');
  await clickButton('افزودن تنوع');
  await page.focus('.proposal-editor fieldset fieldset input[maxlength="100"]');
  await page.keyboard.sendCharacter('مدل جایگزین');
  await page.click('.proposal-editor fieldset fieldset details summary');
  await page.$eval('.proposal-editor fieldset fieldset input[type=file]', element => {
    const data = new DataTransfer();
    data.items.add(new File(['test'], 'test.png', { type: 'image/png' }));
    (element as HTMLInputElement).files = data.files;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => document.querySelector('.proposal-editor fieldset fieldset details')?.textContent?.includes('حذف عکس'));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.click('.supply-progress li:last-child button');
  assert.equal(writes.length, 0);
  await clickButton('ذخیرهٔ تغییرات', '.supply-proposal');
  await page.waitForSelector('.supply-proposal', { hidden: true });
  assert.equal(writes.length, 1);
  const { edits } = writes[0] as { edits: { operation: string; changes: Record<string, unknown> }[] };
  assert.deepEqual(edits.map(e => e.operation.split('/').at(-1)), ['gallery', 'remove', 'add']);
  assert.deepEqual(edits[0].changes.images, ['/static/uploads/products/second.webp']);
  assert.deepEqual(edits[2].changes.images, [image]);
  assert.equal(edits[2].changes.name, 'مدل جایگزین');
});

test('variable features stay selected across Persian search, no results and reset', { timeout: 35000 }, async t => {
  const attributes = ['رنگ', 'جنس بدنه', 'جنس بند', 'سایز قاب', 'فرم صفحه', 'نوع قفل بند', 'تکنولوژی‌های مکان‌یابی (GPS)']
    .map((name, i) => ({ id: 'a' + i, name, source: 'catalog',
      values: ['سفید', 'مشکی'].map((label, j) => ({ id: 'v' + i + j, label })) }));
  const { page, base, clickButton } = await openSupplierFixture(t, path => {
    if (path === '/niches') return { body: [niche] };
    if (path === '/categories') return { body: [leaf] };
    if (path === '/categories/handbag/product-attributes') return { body: { attributes, brands: [] } };
  });
  await page.setViewport({ width: 390, height: 844 });
  await page.evaluateOnNewDocument((leaf, niche, title, cover) => {
    const key = 'sellersho:supplier-propose-draft:v1:' + JSON.stringify(['fixture', 'fixture-user']);
    localStorage.setItem(key, JSON.stringify({
      version: 1, step: 2, title, noBrand: true, images: [cover], selectedNicheIds: [niche.id],
      category: { isLeaf: true, slug: leaf.slug, title: leaf.title, path: [leaf], pathDisplay: leaf.title },
      productType: 'variable', productSchema: { version: 2, type: 'variable', attributes: [] }, variants: [],
    }));
  }, leaf, niche, productTitle, cover);
  await page.goto(base + '?section=products&view=propose');
  const color = 'input[aria-label="انتخاب ویژگی رنگ"]';
  const search = 'input[aria-label="جست‌وجوی ویژگی"]';
  await page.waitForSelector(color);
  await page.click(color);
  await page.click('.supply-attribute-values input');
  await page.type(search, 'مكان gps');
  await page.waitForFunction(() => document.querySelectorAll('.supply-attributes label input[type=checkbox]').length === 1);
  assert.match(await page.$eval('.supply-attribute-list', x => x.textContent || ''), /GPS/);
  await page.type(search, ' ناشناخته');
  await clickButton('نمایش همه', '.supply-attributes');
  assert.equal(await page.$eval(color, x => (x as HTMLInputElement).checked), true);
  assert.equal(await page.$eval('.supply-attribute-values input', x => (x as HTMLInputElement).checked), true);
  assert.match(await page.$eval('.supply-attribute-tools', x => x.textContent || ''), /۱ از ۷/);
});
