import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser } from '../../../scripts/fixtures/catalog/batch8-browser';
import { SELLER_DASHBOARD_TABS } from '../../utils/routing';

const visit = batch8Browser();
const back = 'button[aria-label="بازگشت در پنل"]';
const sidebarLink = (section: string) => `aside a[data-section="${section}"]`;

const directoryCases = [
  { panel: 'admin', query: 'سود پلتفرم', target: 'commission', category: 'مالی' },
  { panel: 'seller', query: 'حاشيه سود', target: 'pricing', category: 'کالا و قیمت' },
  { panel: 'supplier', query: 'ثبت محصول', target: 'products', category: 'کالاها و انبار' },
];

const cases = [
  { panel: 'admin', url: '/admin?admin=super&section=catalog', first: 'catalog', second: 'orders' },
  { panel: 'seller', url: '/?panel=seller&tab=orders&seller', first: 'orders', second: 'catalog' },
  { panel: 'supplier', url: '/supplier?supplier&current-supplier-contract&section=orders', first: 'orders', second: 'products' },
  { panel: 'warehouse', url: '/warehouse?warehouse&section=receive', first: 'receive', second: 'qc' },
];

for (const { panel, url, first, second } of cases) {
  test(`${panel} back button restores the previous tab and direct links fall back to the dashboard`, { timeout: 90000 }, () =>
    visit(url, 320, async page => {
      const waitForTab = (section: string) => page.waitForSelector(`${sidebarLink(section)}[aria-current="page"]`);
      const goToTab = async (section: string) => {
        await page.$eval(sidebarLink(section), element => (element as HTMLAnchorElement).click());
        await waitForTab(section);
      };
      await waitForTab(first);
      await page.waitForSelector(back, { visible: true });
      const previousLength = await page.evaluate(() => history.length);
      assert.ok(await page.$eval(back, button => button.getBoundingClientRect().width >= 44));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
      await page.click(back);
      await waitForTab('overview');
      assert.equal(await page.evaluate(() => history.length), previousLength);
      await goToTab(first);
      await goToTab(second);
      await page.click(back);
      await waitForTab(first);
      await page.click(back);
      await waitForTab('overview');
      assert.equal(await page.$(back), null);
    }));
}

for (const { panel, query, target, category } of directoryCases) {
  const { url, first } = cases.find(entry => entry.panel === panel)!;
  test(`${panel} keeps the same directory and searchable categories on desktop and mobile`, { timeout: 90000 }, () =>
    visit(url, 1366, async page => {
      const desktop = 'aside nav.panel-directory';
      const mobile = 'dialog[open] nav.panel-directory';
      const search = mobile + ' input[type=search]';
      const sections = (menu: string) => page.$$eval(menu + ' a[data-section]', links => links.map(link =>
        [link.getAttribute('data-section'), link.textContent, link.closest('details')?.querySelector('summary')?.textContent]));
      await page.waitForSelector(`${desktop} details[open] a[data-section="${first}"]`, { visible: true });
      const original = await sections(desktop);
      assert.equal(new Set(original.map(([id]) => id)).size, original.length);
      if (panel === 'seller') assert.deepEqual(original.map(([id]) => id).sort(), [...SELLER_DASHBOARD_TABS].sort());
      await page.$eval(desktop, nav => { nav.scrollTop = nav.scrollHeight; });
      assert.ok(await page.$eval(desktop, nav => nav.querySelector('input')!.getBoundingClientRect().top >= nav.getBoundingClientRect().top - 1));
      await page.setViewport({ width: 320, height: 640 });
      await page.click('button[aria-label="باز کردن منوی پنل"]');
      await page.waitForSelector(search, { visible: true });
      assert.deepEqual(await sections(mobile), original);
      assert.ok(await page.$eval(mobile, nav => nav.scrollWidth <= nav.clientWidth));
      assert.equal(await page.$$eval(mobile + ' [aria-current=page]', links => links.length), 1);
      assert.ok(await page.$eval('dialog[open] .panel-navigation-heading', el => el.textContent?.includes('‹')));
      if (panel !== 'admin') {
        await page.$eval('dialog[open]', dialog => Promise.all(dialog.getAnimations().map(animation => animation.finished)).then(() => null));
        assert.ok(await page.$eval('dialog[open]', dialog => {
          const box = dialog.getBoundingClientRect();
          return box.top === 0 && box.right === innerWidth && box.height === innerHeight;
        }));
        assert.ok(await page.$eval(mobile + ' details[open] a', link => link.getBoundingClientRect().height >= 44));
      }
      await page.focus(search);
      await page.keyboard.sendCharacter('ناموجود');
      await page.waitForSelector(mobile + ' [role=status]');
      assert.deepEqual(await sections(mobile), []);
      await page.keyboard.press('Escape');
      assert.deepEqual(await sections(mobile), original);
      await page.keyboard.sendCharacter(query);
      await page.waitForSelector(mobile + ' .panel-search-group h4');
      assert.equal(await page.$eval(mobile + ' h4', el => el.textContent), category);
      assert.deepEqual((await sections(mobile)).map(([id]) => id), [target]);
      await page.keyboard.press('Enter');
      await page.waitForSelector(`${sidebarLink(target)}[aria-current=page]`);
      assert.equal(await page.$(mobile), null);
    }));
}

test('finance staff cannot find restricted settings through the menu or its search aliases', () =>
  visit('/admin/orders?admin=finance', 390, async page => {
    await page.waitForSelector('#admin-main');
    await page.click('button[aria-label="باز کردن منوی پنل"]');
    const menu = 'dialog[open] nav.panel-directory';
    await page.waitForSelector(menu);
    assert.equal(await page.$(menu + ' a[data-section="commission"]'), null);
    await page.focus(menu + ' input[type=search]');
    await page.keyboard.sendCharacter('سود پلتفرم');
    await page.waitForSelector(menu + ' [role=status]');
    assert.equal(await page.$(menu + ' a[data-section]'), null);
  }));
