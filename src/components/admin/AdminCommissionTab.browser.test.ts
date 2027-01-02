import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true });

test('superadmin reviews two real rates, rejects invalid input and recovers from concurrent changes', { timeout: 60000 }, () =>
  visit('/admin?admin=super', 360, async page => {
    await page.waitForSelector('#admin-main');
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      const writes: unknown[] = [];
      Object.assign(window, { writes });
      let settings = { platformPct: 20, centralProfitPct: 10, maxProfitMargin: 35 };
      window.fetch = async (input, options) => {
        if (new URL(String(input), location.href).pathname !== '/api/v1/admin/settings/pricing') return original(input, options);
        if (options?.method !== 'PATCH') return Response.json({ settings });
        const request = JSON.parse(String(options.body));
        writes.push(request);
        if (writes.length === 2) {
          settings.platformPct = 22;
          return Response.json({ error: 'pricing_settings_changed' }, { status: 409 });
        }
        settings = { ...settings, ...request.rates };
        return Response.json({ settings });
      };
    });
    await page.click('button[aria-label="باز کردن منوی پنل"]');
    const section = 'dialog[open] a[data-section="commission"]';
    await page.waitForSelector(section);
    await page.$eval(section, link => link.closest('details')?.querySelector('summary')?.click());
    await page.click(section);
    await page.waitForSelector('#platformPct');
    const fill = async (id: string, value: string) => {
      await page.$eval('#' + id, input => (input as HTMLInputElement).select());
      await page.keyboard.sendCharacter(value);
      assert.equal(await page.$eval('#' + id, input => (input as HTMLInputElement).value), value);
    };
    const writes = () => page.evaluate(() => (window as any).writes);
    await waitText(page, '۱۳۲٬۰۰۰ تومان');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await fill('centralProfitPct', '۱۰۰٫۰۱');
    assert.ok(await page.$('#centralProfitPct[aria-invalid=true]'));
    await fill('centralProfitPct', '۰');
    await fill('platformPct', '۲۵٫۵');
    await waitText(page, '۱۲۵٬۵۰۰ تومان');
    await clickText(page, 'بررسی تغییرات');
    await clickText(page, 'بازگشت به ویرایش');
    assert.deepEqual(await writes(), []);
    await clickText(page, 'بررسی تغییرات');
    await clickText(page, 'تأیید و اعمال درصدها');
    await waitText(page, 'درصدها ذخیره و اعمال شدند.');
    assert.deepEqual(await writes(), [{
      expected: { platformPct: 20, centralProfitPct: 10 },
      rates: { platformPct: 25.5, centralProfitPct: 0 },
    }]);
    await fill('platformPct', '۲۳');
    await clickText(page, 'بررسی تغییرات');
    await clickText(page, 'تأیید و اعمال درصدها');
    await waitText(page, 'درصدها در این فاصله تغییر کرده‌اند');
    await clickText(page, 'دریافت مقادیر فعلی');
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#platformPct')?.value === '22');
    assert.equal((await writes()).length, 2);
  }));

test('regular admin cannot edit platform profit rates', { timeout: 60000 }, () =>
  visit('/admin?admin=regular&section=commission', 1100, async page => {
    await waitText(page, 'سهم ثبت‌شده پلتفرم');
    assert.equal(await page.$('#profit-rates-title'), null);
  }));

test('a superadmin can review both suggested agreements without publishing or overwriting either one', { timeout: 60000 }, () =>
  visit('/admin?admin=super', 360, async page => {
    await page.waitForSelector('#admin-main');
    const proposal = (party: string) => readFileSync(`backend/cmd/server/agreements/${party}.fa.txt`, 'utf8').trim().replace(/\r\n/g, '\n');
    const seller = proposal('seller');
    const supplier = proposal('supplier');
    await page.evaluate(({ seller, supplier }) => {
      const originalFetch = window.fetch.bind(window);
      Object.assign(window, { contractWrites: 0 });
      window.fetch = async (input, options) => {
        if (new URL(String(input), location.href).pathname !== '/api/v1/admin/settings/contracts') return originalFetch(input, options);
        if ((options?.method ?? 'GET') !== 'GET') (window as any).contractWrites++;
        return Response.json({
          sellerContractVersion: 3, sellerContractAvailable: false, sellerContractText: '', sellerContractProposal: seller,
          supplierContractVersion: 3, supplierContractAvailable: false, supplierContractText: '', supplierContractProposal: supplier,
        });
      };
    }, { seller, supplier });
    await page.click('button[aria-label="باز کردن منوی پنل"]');
    const section = 'dialog[open] a[data-section="commission"]';
    await page.waitForSelector(section);
    assert.match(await page.$eval(section, link => link.textContent ?? ''), /قراردادها/);
    await page.$eval(section, link => link.closest('details')?.querySelector('summary')?.click());
    await page.click(section);
    const editor = '#admin-contract-seller-text';
    await page.waitForSelector(editor, { visible: true });
    await page.click('#admin-main a[href="#admin-contracts"]');
    await page.waitForFunction(() => {
      const top = document.getElementById('admin-contracts-title')?.getBoundingClientRect().top;
      return location.hash === '#admin-contracts' && top !== undefined && top >= 0 && top < 240;
    }, {timeout: 3500});
    const value = (selector: string) => page.$eval(selector, el => (el as HTMLTextAreaElement).value);
    assert.equal(await value(editor), seller);
    await waitText(page, 'پیش‌نویس پیشنهادی');
    await page.focus(editor);
    await page.keyboard.press('End');
    await page.keyboard.sendCharacter(' تأیید تحویل');
    const changed = await value(editor);
    assert.notEqual(changed, seller);
    await page.evaluate(() => {
      HTMLAnchorElement.prototype.click = async function () {
        const file = await (await fetch(this.href)).text();
        Object.assign(window, { downloaded: { file, name: this.download } });
      };
    });
    await clickText(page, 'دریافت فایل متنی', '#admin-contract-seller button');
    await page.waitForFunction(() => 'downloaded' in window);
    assert.deepEqual(await page.evaluate(() => (window as any).downloaded),
      { file: changed, name: 'sellersho-seller-draft.txt' });
    const tabs = '#admin-main [aria-label="انتخاب قرارداد"] button';
    await clickText(page, 'تأمین‌کنندگان', tabs);
    await page.waitForSelector('#admin-contract-supplier-text');
    assert.equal(await value('#admin-contract-supplier-text'), supplier);
    await clickText(page, 'بازبینی و انتشار', '#admin-contract-supplier button');
    const dialog = 'dialog[open][aria-labelledby="admin-contract-confirm-title"]';
    await page.waitForSelector(dialog, { visible: true });
    assert.ok((await page.$eval(dialog, el => el.textContent ?? '')).includes(supplier));
    assert.equal(await page.$$eval(dialog + ' [role=region] strong', elements => elements.length), 11);
    assert.ok(await page.$(dialog + ' button:disabled'));
    await page.keyboard.press('Escape');
    await page.waitForSelector(dialog, { hidden: true });
    await clickText(page, 'فروشندگان', tabs);
    assert.equal(await value(editor), changed);
    assert.equal(await page.evaluate(() => (window as any).contractWrites), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));

test('connected commission keeps the recorded report and price reviews and hides demo settings', { timeout: 60000 }, () =>
  visit('/admin?admin=super', 320, async page => {
    await page.waitForSelector('#admin-main');
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      let pending = true;
      window.fetch = async (input, options) => {
        const { pathname, searchParams } = new URL(String(input), location.href);
        if (pathname === '/api/v1/finance/treasury/commission') {
          return Response.json({
            success: true, days: Number(searchParams.get('days')), total: 25000,
            releasedTotal: 20000, unreleasedTotal: 5000, orderCount: 1, trend: [],
          });
        }
        if (pathname === '/api/v1/admin/price-increases') {
          return Response.json(pending ? [{
            id: 'review-1', productId: 'product-fixture', supplierId: 'supplier-fixture',
            productTitle: 'کالای نمونه افزایش قیمت', supplierName: 'تأمین‌کننده نمونه', oldReference: 100000,
            newReference: 120000, pct: 20, status: 'pending', isException: false,
            autoApproved: false, agreementReview: false, createdAt: '2026-11-22',
          }] : []);
        }
        if (pathname === '/api/v1/admin/price-increases/review-1/review' && options?.method === 'POST') {
          if (JSON.parse(String(options.body)).approved !== true) return new Response(null, { status: 400 });
          pending = false;
          return Response.json({ success: true, id: 'review-1', status: 'approved' });
        }
        return originalFetch(input, options);
      };
    });
    await page.click('button[aria-label="باز کردن منوی پنل"]');
    const section = 'dialog[open] a[data-section="commission"]';
    await page.waitForSelector(section);
    await page.$eval(section, link => link.closest('details')?.querySelector('summary')?.click());
    await page.click(section);
    await waitText(page, 'کالای نمونه افزایش قیمت');
    await waitText(page, '۲۵٬۰۰۰');
    assert.doesNotMatch(await page.$eval('#admin-main', main => main.textContent ?? ''), /ذخیره قواعد مالی|تعریف پروموشن جدید|نسخه‌بندی و متن قراردادها/);
    await clickText(page, 'تأیید و اعمال');
    await waitText(page, 'درخواستی در انتظار بررسی نیست.');
  }));

test('mobile admin publishes only after confirming the reviewed contract draft', { timeout: 60000 }, () =>
  visit('/admin?admin=super', 390, async page => {
    await page.waitForSelector('#admin-main');
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      const terms = {
        sellerContractVersion: 4, sellerContractAvailable: true, sellerContractText: 'متن فعال فروشندگان روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود.',
        supplierContractVersion: 3, supplierContractAvailable: false, supplierContractText: 'test',
      };
      const writes: unknown[] = [];
      Object.assign(window, {
        contractPublicationWrites: writes,
        contractPublicationFixture: terms,
      });
      window.fetch = async (input, options) => {
        const { pathname } = new URL(String(input), location.href);
        if (pathname !== '/api/v1/admin/settings/contracts') return originalFetch(input, options);
        if (options?.method !== 'POST') return Response.json(terms);
        const draft = JSON.parse(String(options.body));
        writes.push(draft);
        if (draft.expectedVersion !== terms.sellerContractVersion) {
          return Response.json({ code: 'contract_version_changed', published: { version: terms.sellerContractVersion, text: terms.sellerContractText, available: true } }, { status: 409 });
        }
        terms.sellerContractVersion += 1;
        terms.sellerContractText = draft.text;
        return Response.json({ version: terms.sellerContractVersion, text: terms.sellerContractText, available: true });
      };
    });
    await page.click('button[aria-label="باز کردن منوی پنل"]');
    const section = 'dialog[open] a[data-section="commission"]';
    await page.waitForSelector(section);
    await page.$eval(section, link => link.closest('details')?.querySelector('summary')?.click());
    await page.click(section);
    const editor = '#admin-contract-seller-text';
    await page.waitForSelector(editor, { visible: true, timeout: 7000 });
    assert.match(await page.$eval(editor, input => (input as HTMLTextAreaElement).value), /^متن فعال فروشندگان/);
    const replaceDraft = async (text: string) => {
      await page.focus(editor);
      await page.keyboard.down('Control');
      await page.keyboard.press('a');
      await page.keyboard.up('Control');
      await page.keyboard.sendCharacter(text);
    };
    await replaceDraft('test');
    await page.waitForSelector('#admin-contract-seller button:disabled', { timeout: 2500 });
    const reviewed = 'شرایط تازهٔ همکاری فروشندگان روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود.';
    await replaceDraft(reviewed);
    assert.equal(await page.$eval(editor, input => (input as HTMLTextAreaElement).value), reviewed);
    assert.equal(await page.$eval(editor, input => input.getAttribute('aria-invalid')), 'false');
    const preview = '#admin-contract-seller button:enabled';
    await page.waitForSelector(preview, { visible: true, timeout: 3000 });
    await page.click(preview);
    const dialog = 'dialog[open][aria-labelledby="admin-contract-confirm-title"]';
    await page.waitForSelector(dialog, { visible: true });
    assert.match(await page.$eval(dialog, node => node.textContent ?? ''), /شرایط تازهٔ همکاری فروشندگان/);
    assert.deepEqual(await page.evaluate(() => (window as any).contractPublicationWrites), []);
    await page.keyboard.press('Escape');
    await page.waitForSelector(dialog, { hidden: true });
    assert.equal(await page.$eval(editor, input => (input as HTMLTextAreaElement).value), reviewed);
    await page.waitForSelector(preview, { visible: true, timeout: 3000 });
    await page.click(preview);
    assert.ok(await page.$(`${dialog} button:disabled`));
    await page.click(`${dialog} input[type="checkbox"]`);
    await clickText(page, 'انتشار نسخهٔ ۵', `${dialog} button`);
    await page.waitForSelector(dialog, { hidden: true });
    assert.deepEqual(await page.evaluate(() => (window as any).contractPublicationWrites), [
      { party: 'seller', expectedVersion: 4, text: reviewed, approved: true },
    ]);
    await page.waitForFunction(() => document.querySelector('#admin-contract-seller')?.textContent?.includes('نسخهٔ فعال ۵'));
    const draftText = 'نسخهٔ پیشنهادی روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود.';
    await replaceDraft(draftText);
    await clickText(page, 'تأمین‌کنندگان', '#admin-main [aria-label="انتخاب قرارداد"] button');
    await page.waitForSelector('#admin-contract-supplier-text');
    assert.equal(await page.$eval('#admin-contract-supplier-text', input => (input as HTMLTextAreaElement).value), '');
    await clickText(page, 'فروشندگان', '#admin-main [aria-label="انتخاب قرارداد"] button');
    await page.evaluate(() => {
      const terms = (window as any).contractPublicationFixture;
      terms.sellerContractVersion += 1;
      terms.sellerContractText = 'نسخهٔ منتشرشده توسط مدیر دیگر روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود.';
    });
    await page.waitForSelector(preview, { visible: true, timeout: 3000 });
    await page.click(preview);
    await page.click(`${dialog} input[type="checkbox"]`);
    await clickText(page, 'انتشار نسخهٔ ۶', `${dialog} button`);
    await page.waitForSelector(dialog, { hidden: true });
    await waitText(page, 'نسخهٔ فعال تغییر کرده است. پیش‌نویس شما حفظ شد.');
    assert.equal(await page.$eval(editor, input => (input as HTMLTextAreaElement).value), draftText);
    await clickText(page, 'متن نسخهٔ فعال', '#admin-contract-seller summary');
    await waitText(page, 'نسخهٔ منتشرشده توسط مدیر دیگر');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));
