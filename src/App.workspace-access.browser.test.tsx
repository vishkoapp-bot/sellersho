import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'puppeteer';
import { batch8Browser, fillInput, waitText } from '../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
const panels = [
  { id: 'seller_dashboard', path: '/seller', shell: 'seller', label: 'فروشنده' },
  { id: 'supplier_dashboard', path: '/supplier', shell: 'supplier', label: 'تأمین‌کننده' },
  { id: 'warehouse_panel', path: '/warehouse', shell: 'warehouse', label: 'انبار' },
  { id: 'admin_panel', path: '/admin', shell: 'admin', label: 'مدیریت' },
] as const;

const cases = [
  { role: 'customer', capabilities: ['customer'], panels: [] },
  { role: 'seller', capabilities: ['seller'], panels: ['seller'] },
  { role: 'supplier', capabilities: ['supplier'], panels: ['supplier'] },
  { role: 'warehouse_staff', capabilities: ['warehouse_staff'], panels: ['warehouse'] },
  { role: 'logistics_specialist', capabilities: ['logistics_specialist'], panels: ['warehouse'] },
  { role: 'finance', capabilities: ['finance'], panels: ['admin'] },
  { role: 'finance_specialist', capabilities: ['finance_specialist'], panels: ['admin'] },
  { role: 'support_specialist', capabilities: ['support_specialist'], panels: ['admin'] },
  { role: 'admin', capabilities: ['admin'], panels: ['admin'] },
  { role: 'super_admin', capabilities: ['super_admin'], panels: ['admin'] },
  { role: 'supplier', capabilities: ['customer', 'seller', 'supplier'], panels: ['seller', 'supplier'] },
  { role: 'super_admin', capabilities: ['support_specialist', 'logistics_specialist'], panels: ['warehouse', 'admin'] },
  { role: 'admin', capabilities: [], panels: [] },
  { role: 'seller', capabilities: [], panels: [] },
  { role: 'super_admin', capabilities: ['super_admin', 'seller'], panels: ['seller', 'admin'] },
] as const;

test('a supplier opens a seller storefront with the same account and no SMS', () =>
  visit('/become-seller?multi-role&access-fixture-role=supplier&access-fixture-caps=supplier&current-supplier-contract#start', 390, async page => {
    await fillInput(page, '#onboarding-store-name', 'فروشگاه آزمایشی');
    await fillInput(page, '#onboarding-store-slug', 'batch-eight-store');
    await fillInput(page, '#onboarding-owner-name', 'مدیر نمونه');
    assert.equal(await page.$('[role="dialog"] input[type="tel"]'), null);
    await page.locator('::-p-text(مرحله بعدی)').click();
    await waitText(page, 'مرحله ۲ از ۲');
    await page.locator('::-p-text(متن کامل قرارداد همکاری تجاری دراپ‌شیپینگ را مطالعه نموده)').click();
    await page.locator('::-p-text(امضای دیجیتال و افتتاح فروشگاه)').click();
    await page.waitForSelector('[data-panel-workspace="seller"]', { visible: true });
    const user = await page.evaluate(() => JSON.parse(localStorage.getItem('drup_current_user')!));
    assert.deepEqual(user.capabilities, ['supplier', 'seller']);
    await openWorkspace(page, 'supplier_dashboard');
    await page.waitForSelector('[data-panel-workspace="supplier"]', { visible: true });
  }));

for (const initialRole of ['seller', 'supplier'] as const) {
  test(`${initialRole} enables shopping on the existing account`, () =>
    visit(scenario('/account?multi-role', initialRole, [initialRole]), 390, async page => {
      await page.locator('::-p-text(فعال‌سازی خرید با همین حساب)').click();
      await page.waitForSelector('nav[aria-label="امکانات حساب"]', { visible: true });
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('drup_current_user') ?? '{}').capabilities?.includes('customer'));
      const user = await page.evaluate(() => JSON.parse(localStorage.getItem('drup_current_user')!));
      assert.deepEqual(user.capabilities, [initialRole, 'customer']);
      assert.equal(user.role, initialRole);
    }));
}

function scenario(path: string, role: string, capabilities: readonly string[], otp = false) {
  const url = new URL(path, 'http://fixture.test');
  url.searchParams.set('access-fixture-role', role);
  url.searchParams.set('access-fixture-caps', capabilities.join(','));
  if (otp) url.searchParams.set('access-fixture-otp', '1');
  return url.pathname + url.search;
}

async function openWorkspace(page: Page, view: string) {
  await page.evaluate(target => (window as any).batch8Fixture.openWorkspace(target), view);
}

for (const account of cases) {
  test(`only granted workspaces open for ${account.role} [${account.capabilities.join(',')}]`, { timeout: 120000 }, () =>
    visit(scenario('/admin?section=overview', account.role, account.capabilities), 320, async page => {
      await page.waitForFunction(() => (window as any).batch8Fixture?.state().isSessionReady);
      for (const panel of panels) {
        await openWorkspace(page, panel.id);
        const shell = `[data-panel-workspace="${panel.shell}"]`;
        if ((account.panels as readonly string[]).includes(panel.shell)) {
          await page.waitForSelector(shell, { visible: true });
        } else {
          const reason = panel.shell === 'warehouse' ? 'حساب فعلی مجوز پنل انبار را ندارد' : `حساب فعلی مجوز پنل ${panel.label} را ندارد`;
          await waitText(page, reason);
          assert.equal(await page.$('[data-panel-workspace]'), null, `${panel.path} mounted workspace without a grant`);
        }
        assert.equal(new URL(page.url()).pathname, panel.path);
      }
      const seller = (account.capabilities as readonly string[]).includes('seller');
      assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.sellerPricingStatuses),
        seller ? [200] : [], 'only verified sellers should request seller pricing once across panel switches');
      if (seller) assert.equal(await page.evaluate(() => (window as any).batch8Fixture.sellerPricingCeiling()), 27);
      if (!(account.capabilities as readonly string[]).includes('customer')) {
        await openWorkspace(page, 'customer_profile');
        if (account.panels.length) {
          await page.waitForSelector('nav[aria-labelledby="account-panels-title"] a', { visible: true });
          assert.equal(await page.$('nav[aria-label="امکانات حساب"]'), null);
          const links = await page.$$eval('nav[aria-labelledby="account-panels-title"] a', elements => elements.map(link => link.getAttribute('href')));
          assert.deepEqual(links, account.panels.map(panel => '/' + panel));
        } else {
          await waitText(page, 'حساب فعلی مجوز پنل فروشگاه را ندارد');
        }
        assert.equal(await page.$('[data-panel-workspace]'), null);
        await openWorkspace(page, 'customer_orders');
        await waitText(page, 'حساب فعلی مجوز پنل فروشگاه را ندارد');
      }
    }));
}

test('cached seller access cannot trigger a pricing request while restoring a superadmin session', () =>
  visit(scenario('/admin?holdInitialProfile', 'super_admin', ['super_admin']), 390, async page => {
    await page.waitForFunction(() => (window as any).batch8Fixture?.initialProfilePending());
    await page.evaluate(() => localStorage.setItem('drup_current_user', JSON.stringify({
      id: 'previous-user', role: 'seller', capabilities: ['seller'],
    })));
    await page.reloadFixture();
    await page.waitForFunction(() => (window as any).batch8Fixture?.initialProfilePending());
    assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.sellerPricingStatuses), []);
    await page.evaluate(() => (window as any).batch8Fixture.finishInitialProfile());
    await page.waitForSelector('[data-panel-workspace="admin"]', { visible: true });
    assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.sellerPricingStatuses), []);
  }));

test('stored base role does not widen a specialist workspace and combined grants expose both permitted sections', () =>
  visit(scenario('/admin?section=orders', 'super_admin', ['finance_specialist', 'support_specialist', 'logistics_specialist']), 390, async page => {
    await page.waitForSelector('#admin-main');
    await waitText(page, 'این بخش برای حساب شما در دسترس نیست');
    assert.equal(await page.$('aside [data-section="orders"]'), null);
    assert.equal(await page.$('aside [data-section="staff"]'), null);
    assert.equal(await page.$('aside [data-section="finance-callback-retries"]'), null);
    for (const section of ['finance-overview', 'support-tickets', 'ad-network', 'historical-reconciliation']) {
      assert.ok(await page.$(`aside [data-section="${section}"]`), section);
    }
    assert.equal(await page.$('nav[aria-label="پنل‌های مجاز"]'), null);
    await openWorkspace(page, 'customer_profile');
    await page.waitForSelector('#account-panels-title');
    assert.deepEqual(await page.$$eval('nav[aria-labelledby="account-panels-title"] a', links => links.map(link => link.getAttribute('href'))), ['/warehouse', '/admin']);
  }));

test('warehouse city scope is honored in the menu and direct link even with an active admin grant', () =>
  visit(scenario('/admin?section=historical-reconciliation', 'admin', ['admin', 'warehouse_staff']), 390, async page => {
    await page.waitForSelector('#admin-main');
    await waitText(page, 'این بخش برای حساب شما در دسترس نیست');
    for (const section of ['historical-reconciliation', 'warehouses', 'operations']) {
      assert.equal(await page.$(`aside [data-section="${section}"]`), null, section);
    }
    assert.ok(await page.$('aside [data-section="orders"]'));
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.adminReads.includes('/api/v1/admin/warehouses')), false);
  }));

test('admin OTP for a customer shows the access message and does not install the credential', () =>
  visit(scenario('/admin', 'customer', ['customer'], true), 390, async page => {
    await fillInput(page, 'input[type="tel"]', '09120000000');
    await page.click('button[type="submit"]');
    await fillInput(page, '#admin-otp', '1234');
    await page.click('button[type="submit"]');
    await waitText(page, 'این شماره مجوز ورود به پنل مدیریت را ندارد');
    assert.equal(await page.$('#admin-main'), null);
    assert.equal(await page.evaluate(() => localStorage.getItem('seler_sho_jwt_token')), null);
  }));

test('admin OTP login resolves management membership supplied for an account whose base role is customer', () =>
  visit(scenario('/admin?section=orders', 'customer', ['finance_specialist'], true), 390, async page => {
    assert.equal(await page.$('input[type="password"]'), null);
    await fillInput(page, 'input[type="tel"]', '09120000000');
    await page.click('button[type="submit"]');
    await fillInput(page, '#admin-otp', '1234');
    await page.click('button[type="submit"]');
    await page.waitForSelector('#admin-main');
    assert.equal(await page.$eval('#admin-page-title', title => title.textContent), 'تراز و دفتر کل');
    assert.equal(await page.$$('aside [data-section="orders"]').then(links => links.length), 0);
  }));

test('supplier sign-in on mobile lists no suppliers and opens the panel only after SMS verification', () =>
  visit(scenario('/supplier', 'customer', ['supplier'], true), 390, async page => {
    await page.waitForSelector('#supplier-sign-in-mobile');
    assert.equal(await page.$('form select, form input[type="password"], form input[type="checkbox"]'), null);
    assert.equal(await page.$('nav[aria-label="پنل‌های مجاز"]'), null);
    await fillInput(page, '#supplier-sign-in-mobile', '09120000000');
    await page.click('button[type="submit"]');
    await page.waitForSelector('#supplier-sign-in-otp[autocomplete="one-time-code"]');
    assert.equal(await page.$('[data-panel-workspace]'), null);
    await fillInput(page, '#supplier-sign-in-otp', '1234');
    await page.click('button[type="submit"]');
    await page.waitForSelector('[data-panel-workspace="supplier"]', { visible: true });
  }));
