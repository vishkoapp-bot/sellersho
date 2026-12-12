import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
const back = 'button[aria-label="بازگشت در پنل"]';
const sidebarLink = (section: string) => `aside a[data-section="${section}"]`;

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
