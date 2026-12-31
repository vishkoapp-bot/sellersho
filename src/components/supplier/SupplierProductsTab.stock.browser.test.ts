import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openSupplierFixture } from './supplierBrowserFixture';

for (const direct of [false, true]) test('stock, origin and SKU changes use one product revision: ' + (direct ? 'direct' : 'warehouse'), async t => {
  const writes: unknown[] = [];
  const fulfillmentMethod = direct ? 'supplier_direct' : 'warehouse';
  const { page, base, clickButton } = await openSupplierFixture(t, (path, method, body) => {
    if (path === '/supplier/products') return { body: [{
      id: 'p1', title: 'کیف', schemaVersion: 2, isActive: true, supplierBaseCost: 1000, stock: 13, fulfillmentMethod,
    }] };
    if (path === '/supplier/products/origin-warehouses') return { body: [{ id: 'north', name: 'شمال', cityName: 'ساری' }] };
    if (path === '/supplier/products/p1/details') return { body: {
      title: 'کیف', categorySlug: 'bag', nicheIds: [], brand: '', barcode: '', warranty: '', description: '', specs: {},
      isOriginal: true, weightGrams: 400, lengthMm: 500, widthMm: 100, heightMm: 200, preparationDays: 1, fulfillmentMethod,
      packagingLengthMm: 0, packagingWidthMm: 0, packagingHeightMm: 0,
    } };
    if (path === '/supplier/products/p1/images') return { body: [{ imageUrl: '/static/uploads/products/bag.webp' }] };
    if (path === '/supplier/products/p1/variants') return { body: [
      { id: 'sku-a', variant_name: 'قرمز', spnc: 'RED', stock: 10, is_default: true },
      { id: 'sku-b', variant_name: 'آبی', spnc: 'BLUE', stock: 3 },
    ] };
    if (method === 'PUT') {
      writes.push({ path, body });
      return writes.length === 1 ? { status: 409, body: { error: 'نیاز به بررسی مجدد' } }
        : direct ? { status: 202, body: { productId:'p1', status:'pending', amendmentId:'pending1', appliedCount:0, pendingPrices:[] } }
        : { status: 200, body: { productId:'p1', status:'applied', appliedCount:1, pendingPrices:[] } };
    }
  });
  await page.goto(base + '?section=inbound&view=products');
  await page.waitForSelector('.supply-product');
  assert.equal(await page.$('.supply-stages'), null);
  if (direct) assert.match(await page.$eval('.supply-product', n => n.textContent || ''), /مبدأ مشخص نشده/);
  await clickButton('ویرایش کالا');
  const priceStep = '.supply-progress li:nth-child(2) button';
  await page.waitForSelector(priceStep);
  await page.click(priceStep);
  const fill = async (name: string, value: string) => {
    const input = await page.waitForFunction(name => [...document.querySelectorAll('.proposal-editor label')]
      .find(el => el.textContent?.includes(name))?.querySelector('input'), {}, name);
    const control = input.asElement();
    assert.ok(control);
    await control.evaluate(el => { if (el instanceof HTMLInputElement) { el.focus(); el.select(); } });
    await page.keyboard.sendCharacter(value);
  };
  await fill('موجودی مدل', '2147483648');
  await clickButton('ادامه');
  await page.waitForSelector('.proposal-editor [role=alert]');
  await fill('موجودی مدل', '۰');
  assert.doesNotMatch(await page.$eval('.proposal-editor', el => el.textContent ?? ''), /علت اصلاح موجودی/);
  assert.equal(writes.length, 0);
  const submit = async () => {
    await page.click('.supply-progress li:last-child button');
    await clickButton('ذخیرهٔ تغییرات');
  };
  if (direct) {
    await submit();
    const origin = 'button[aria-label^="انبار مبدأ موجودی"]';
    await page.waitForSelector(origin);
    assert.equal(writes.length, 0);
    await page.click(origin);
    await page.click('dialog [role=option]:last-child');
  }
  await submit();
  await page.waitForSelector('.proposal-actions [role=alert]');
  await page.click(priceStep);
  assert.equal(await page.$eval('.proposal-editor fieldset fieldset', el =>
    [...el.querySelectorAll('label')].find(l => l.textContent?.includes('موجودی مدل'))?.querySelector('input')?.value), '۰');
  await submit();
  await page.waitForSelector('.supply-proposal', { hidden: true });
  const expected = { path: '/supplier/products/p1/revision', body: { edits: [
    ...(direct ? [{ operation: 'origin', changes: { supplierWarehouseId: 'north' } }] : []),
    { operation: 'stock', changes: { variantId: 'sku-a', new_stock: 0, expectedStock: 10, reason: 'ویرایش دستی موجودی توسط تأمین‌کننده' } },
  ] } };
  assert.deepEqual(writes, [expected, expected]);
  assert.match(await page.$eval('.supply-product', el => el.textContent || ''), /۱۳ عدد/);
});
