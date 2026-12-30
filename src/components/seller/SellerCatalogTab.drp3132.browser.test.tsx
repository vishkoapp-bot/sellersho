import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';
import { OFFICIAL_NICHES } from '../../data/niches';

const visit = batch8Browser();
type Page = Parameters<Parameters<typeof visit>[2]>[0];
type Scenario = 'two-ready' | 'picker' | 'undo' | 'paging' | 'bulk' | 'live-taxonomy' | 'stale-saved-niche';
type FixtureWindow = typeof window & {
  batch8Fixture: {
    settingsPuts: Array<{ slug: string; config: { selectedNicheIds: string[] } }>;
    productsPuts: Array<{ slug: string; productIds: string[] }>;
    candidateCalls: Array<{ storeSlug: string; q?: string; cursor?: string; ids?: string[]; inStockOnly?: boolean; availableFirst?: boolean }>;
    settingsInFlight: number;
    settingsMaxInFlight: number;
    failNextSettingsPut: boolean;
    failNextProductsPut: boolean;
    staleCandidateIds: string[];
    staleCandidateIdsOnProductsFailure: string[];
    settingsDelayMs: number;
    simulateExternalAdd: (id: string) => void;
  };
};

const slug = 'batch-eight-store';
const smartwatch = OFFICIAL_NICHES.find(({ id }) => id === 'niche-smartwatch')!.title;
const audio = OFFICIAL_NICHES.find(({ id }) => id === 'niche-audio')!.title;
const powerbank = OFFICIAL_NICHES.find(({ id }) => id === 'niche-powerbank')!.title;
const nicheTitles = OFFICIAL_NICHES.map(({ title }) => title);
const headphone = 'هدفون بی‌سیم تست';
const speaker = 'اسپیکر بلوتوثی تست';
const watch = 'ساعت مچی تست';
const showcaseProduct = 'کالای دیجیتال نمونه 0';
const showcaseIds = Array.from({ length: 24 }, (_, index) => `batch8-product-${index}`);
const inactiveBadge = 'غیرفعال — تا فعال نشود در فروشگاه نمایش داده نمی‌شود';
const pickerEmpty = 'برای این جست‌وجو کالای موجودی پیدا نشد.';
const confirm = 'تأیید و ذخیره';
const undoBanner = '۱ کالا از فروشگاه حذف شد';
const pickerInput = 'section[aria-labelledby="seller-add-platform-product"] input[type="search"]';
const stockCheckbox = '#seller-picker-list input[type="checkbox"]';
const showcaseInput = 'input[aria-label="جستجو در ویترین من"]';
const platformTab = 'button[aria-label="همهٔ کالاها"]';
const savedTab = 'button[aria-label="کالاهای ویترین من"]';
const addButtons = 'button[aria-label^="افزودن به ویترین، "]';

const waitForCatalog = async (page: Page) => {
  await waitText(page, smartwatch);
  await page.waitForSelector('#seller-saved-products', { visible: true });
};
const withCatalog = (scenario: Scenario, run: (page: Page) => Promise<void>) =>
  visit(`/?panel=seller&tab=catalog&seller&drp3132=${scenario}`, 900, async page => {
    await waitForCatalog(page);
    await run(page);
  });

const clickNiche = (page: Page, title: string) => clickText(page, title);
const chipSelected = (page: Page, title: string) => page.evaluate(value =>
  [...document.querySelectorAll('button')].some(button =>
    button.textContent?.trim() === value && button.getAttribute('aria-pressed') === 'true'),
  title);
const waitForSettings = (page: Page, count: number) => page.waitForFunction((title, expected) => {
  const fixture = (window as FixtureWindow).batch8Fixture;
  const chip = [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === title);
  return fixture.settingsPuts.length === expected && fixture.settingsInFlight === 0 && chip && !chip.disabled;
}, {}, audio, count);

async function openPlatform(page: Page) {
  await page.waitForSelector(platformTab, { visible: true });
  if (await page.$eval(platformTab, button => button.getAttribute('aria-pressed') !== 'true')) {
    await page.click(platformTab);
  }
  await page.waitForSelector(pickerInput, { visible: true });
}
async function searchPicker(page: Page, query: string) {
  await openPlatform(page);
  await fillInput(page, pickerInput, query);
}
async function stockOnly(page: Page) {
  await openPlatform(page);
  if (!await page.$eval(stockCheckbox, input => (input as HTMLInputElement).checked)) await page.click(stockCheckbox);
}
const pickerButton = (title: string) => `button[aria-label="افزودن به ویترین، ${title}"]`;
const pickerRowText = async (page: Page, title: string) => {
  const selector = pickerButton(title);
  await page.waitForSelector(selector, { visible: true });
  return page.$eval(selector, button => button.parentElement?.innerText ?? '');
};
const addPickerRow = async (page: Page, title: string) => {
  await page.waitForSelector(pickerButton(title), { visible: true });
  await page.$eval(pickerButton(title), button => (button as HTMLButtonElement).click());
};
const confirmDraft = async (page: Page) => {
  await page.waitForFunction(value => [...document.querySelectorAll('button')]
    .some(button => button.innerText.trim() === value && !button.disabled), {}, confirm);
  await clickText(page, confirm);
};
const waitForNoConfirm = (page: Page) => page.waitForFunction(value =>
  ![...document.querySelectorAll('button')].some(button =>
    [value, 'در حال ذخیره…', 'انصراف'].includes(button.innerText.trim())), {}, confirm);

const calls = (page: Page) => page.evaluate(() => {
  const { settingsPuts, productsPuts, candidateCalls, settingsMaxInFlight } = (window as FixtureWindow).batch8Fixture;
  return { settingsPuts, productsPuts, candidateCalls, settingsMaxInFlight };
});

const waitShowcaseRow = (page: Page, title: string, present = true) =>
  page.waitForFunction((value, expected) =>
    [...document.querySelectorAll('h4')].some(heading => heading.textContent === value) === expected,
  {}, title, present);
const waitShowcaseSwitch = (page: Page, title: string, checked: boolean) =>
  page.waitForFunction((value, state) => {
    const heading = [...document.querySelectorAll('h4')].find(node => node.textContent === value);
    return heading?.parentElement?.parentElement?.parentElement
      ?.querySelector('button[role="switch"]')?.getAttribute('aria-checked') === String(state);
  }, {}, title, checked);
const toggleShowcaseOff = async (page: Page, title: string) => {
  await waitShowcaseSwitch(page, title, true);
  await page.evaluate(value => {
    const heading = [...document.querySelectorAll('h4')].find(node => node.textContent === value);
    heading?.parentElement?.parentElement?.parentElement?.querySelector<HTMLButtonElement>('button[role="switch"]')?.click();
  }, title);
  await waitShowcaseSwitch(page, title, false);
};

const searchShowcase = (page: Page, query: string) => fillInput(page, showcaseInput, query);
// The showcase list displays the first ten matches. Search for the
// appended fixture products so assertions observe their actual showcase rows.
async function findHeadphoneInShowcase(page: Page) {
  await searchShowcase(page, headphone);
  await waitShowcaseRow(page, headphone);
}
async function removeHeadphone(page: Page) {
  await findHeadphoneInShowcase(page);
  await toggleShowcaseOff(page, headphone);
  await confirmDraft(page);
  await waitText(page, undoBanner);
  await waitShowcaseRow(page, headphone, false);
}
async function reloadFixture(page: Page) {
  await (page as Page & { reloadFixture: () => Promise<void> }).reloadFixture();
  await waitForCatalog(page);
}

const topicQuery = 'input[aria-label="جست‌وجوی موضوع و دسته‌بندی"]';
const topicButton = (title: string) => `button[aria-label="انتخاب موضوع ${title}"]`;
const topicStock = async (page: Page) => page.$$eval('#seller-niche-products h4',
  rows => rows.map(row => row.textContent?.trim()));

test('seller can find a nested category, keep the old niche, and reload a shared topic on mobile', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics', 360, async page => {
    await waitForCatalog(page);
    assert.ok(await page.$(topicQuery), 'catalogue needs a search covering the active category tree');
    const inputOffset = () => page.$eval(topicQuery, input =>
      input.getBoundingClientRect().top - input.closest('section')!.getBoundingClientRect().top);
    const beforeSearch = await inputOffset();
    await fillInput(page, topicQuery, 'غذاي گربه');
    const select = topicButton('غذای گربه');
    await page.waitForSelector(select, { visible: true });
    assert.equal(await inputOffset(), beforeSearch, 'the input must not jump when the first results appear');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.click(select);
    await waitForSettings(page, 1);
    assert.deepEqual((await calls(page)).settingsPuts, [{ slug, config: { selectedNicheIds: ['niche-smartwatch', 'category:food'] } }]);
    await reloadFixture(page);
    await waitShowcaseRow(page, 'غذای خشک گربه');
    assert.deepEqual(await topicStock(page), ['غذای خشک گربه']);
    await clickNiche(page, audio);
    await waitForSettings(page, 1);
    assert.deepEqual((await calls(page)).settingsPuts[0].config.selectedNicheIds, ['niche-smartwatch', 'category:food', 'niche-audio']);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('showcase aligns prices and missing-cost notices on desktop and restores row labels on mobile', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics&three-saved', 1440, async page => {
    await waitForCatalog(page);
    await page.waitForSelector('.shop-no-cost');
    const start = (selector: string) => page.$eval(selector, el => el.getBoundingClientRect().x + el.getBoundingClientRect().width);
    const price = await start('.shop-catalog-head span:nth-child(2)');
    assert.ok(Math.abs(price - await start('.shop-item-overview dl > div')) < 2);
    assert.ok(Math.abs(price - await start('.shop-no-cost')) < 2);
    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.$eval('.shop-catalog-head', el => getComputedStyle(el).display), 'none');
    assert.equal(await page.$eval('.shop-item-overview dt', el => getComputedStyle(el).clipPath), 'none');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));

test('three saved items outside the niche stay visible while the platform and niche lists find new items', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics&three-saved', 390, async page => {
    await waitForCatalog(page);
    const savedTitles = ['غذای خشک گربه', 'ظرف آب گربه', 'کولهٔ کوهنوردی'];
    const saved = () => page.$$eval('h4', headings => headings.filter(el => el.offsetHeight).map(el => el.textContent));
    assert.deepEqual(await saved(), savedTitles);
    await page.click('button[aria-label="همهٔ کالاها"]');
    await page.waitForSelector(pickerButton(speaker), { visible: true });
    assert.equal((await page.$$(addButtons)).length, 3);
    await searchPicker(page, speaker);
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 1, {}, addButtons);
    await page.click('button[aria-label="موضوع‌های من"]');
    await page.waitForSelector(pickerButton(watch), { visible: true });
    assert.equal((await page.$$(addButtons)).length, 1);
    await addPickerRow(page, watch);
    await confirmDraft(page);
    await waitShowcaseRow(page, watch);
    await page.click('button[aria-label="کالاهای ویترین من"]');
    assert.deepEqual((await saved()).sort(), [...savedTitles, watch].sort());
    assert.deepEqual((await calls(page)).productsPuts, [{ slug, productIds: [...showcaseIds.slice(0, 3), 'drp32-watch'] }]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }));

test('multiple account topics filter new products as well as saved descendants without changing the account', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics&three-saved', 390, async page => {
    await waitForCatalog(page);
    await clickText(page, 'دسته‌بندی‌ها');
    await page.click('button[aria-label="زیردسته‌های حیوانات خانگی"]');
    await page.click(topicButton('لوازم گربه'));
    await waitForSettings(page, 1);
    await page.click('button[aria-label="موضوع‌های من"]');
    await page.waitForSelector(pickerButton(watch), { visible: true });
    await page.waitForSelector(pickerButton(speaker), { visible: true });
    const selection = 'select[aria-label="فیلتر بر اساس موضوع"]';
    await page.select(selection, 'category:cats');
    await page.waitForSelector(pickerButton(speaker), { visible: true });
    assert.equal(await page.$(pickerButton(watch)), null);
    assert.equal(await page.$('#seller-saved-products'), null);
    await waitText(page, '۲ کالا در ویترین تو');
    await page.select(selection, 'niche-smartwatch');
    await page.waitForSelector(pickerButton(watch), { visible: true });
    assert.equal(await page.$(pickerButton(speaker)), null);
    assert.equal((await calls(page)).settingsPuts.length, 1);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('items outside the chosen topics are still browsable past the first ten rows', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics&full-catalog', 390, async page => {
    await waitForCatalog(page);
    const rows = '#seller-extra-catalog button[aria-label^="تنظیم سود "]';
    assert.equal((await page.$$(rows)).length, 10);
    const more = 'section[aria-labelledby="seller-saved-products"] button[aria-label="نمایش کالاهای بیشتر"]';
    assert.ok(await page.$(more), 'the rest of the assortment must be reachable');
    await page.click(more);
    await page.waitForFunction(selector => document.querySelectorAll(selector).length > 10, {}, rows);
    await page.click(more);
    assert.equal((await page.$$(rows)).length, 24);
    assert.equal(await page.$(more), null);
    await searchShowcase(page, 'کوهنوردی');
    assert.equal((await page.$$(rows)).length, 1);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('category topics include descendants even with a separate product niche, without unrelated smartwatch matches', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics', 900, async page => {
    await waitForCatalog(page);
    assert.deepEqual(await topicStock(page), [], 'unmapped items must not all appear under watches');
    await clickText(page, 'دسته‌بندی‌ها');
    await page.waitForSelector('button[aria-label="زیردسته‌های حیوانات خانگی"]', { visible: true });
    await page.$eval('button[aria-label="زیردسته‌های حیوانات خانگی"]', el => el.scrollIntoView({block:'center', behavior:'instant'}));
    await page.click('button[aria-label="زیردسته‌های حیوانات خانگی"]');
    await page.waitForSelector(topicButton('لوازم گربه'), { visible: true });
    await page.click(topicButton('لوازم گربه'));
    await waitForSettings(page, 1);
    assert.deepEqual(await topicStock(page), ['غذای خشک گربه', 'ظرف آب گربه']);
    await searchShowcase(page, 'گربه');
    assert.deepEqual(await page.$$eval('#seller-extra-catalog h4', els => els.filter(el => el.textContent?.includes('گربه'))), []);
    await searchShowcase(page, 'کوهنوردی');
    await waitShowcaseRow(page, 'کولهٔ کوهنوردی');
    await fillInput(page, topicQuery, 'ظرف آب');
    const bowlOptions = 'button[aria-label="انتخاب موضوع ظرف آب"], button[aria-label="دیدن کالاهای ظرف آب"]';
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 2, {}, bowlOptions);
    const matches = await page.$$eval(bowlOptions, rows => rows.map(el => el.textContent));
    assert.ok(matches.some(match => match?.includes('حیوانات خانگی')) && matches.some(match => match?.includes('ورزش و سفر')));
  }));

test('an unavailable live taxonomy never exposes historical choices for saving and can be retried', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=live-taxonomy&fail-niches', 390, async page => {
    await page.waitForSelector('#seller-saved-products', { visible: true });
    assert.equal(await page.evaluate(title => document.body.innerText.includes(title), powerbank), false);
    await clickText(page, 'دریافت دوبارهٔ موضوع‌ها');
    await waitForCatalog(page);
    await clickNiche(page, audio);
    await waitForSettings(page, 1);
    assert.deepEqual((await calls(page)).settingsPuts[0].config.selectedNicheIds, ['niche-smartwatch', 'niche-headphone']);
  }));

test('an unavailable branch list is retryable without writing a partial selection', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics&fail-topics', 390, async page => {
    await waitText(page, 'دریافت دوبارهٔ موضوع‌ها');
    assert.equal(await page.$(topicQuery), null);
    await clickText(page, 'دریافت دوبارهٔ موضوع‌ها');
    await waitForCatalog(page);
    await fillInput(page, topicQuery, 'لوازم گربه');
    await page.click(topicButton('لوازم گربه'));
    await waitForSettings(page, 1);
    assert.deepEqual((await calls(page)).settingsPuts[0].config.selectedNicheIds, ['niche-smartwatch', 'category:cats']);
  }));

test('an account at its limit can browse all branches but cannot save an extra topic', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics&full-plan', 390, async page => {
    await waitForCatalog(page);
    await fillInput(page, topicQuery, 'غذای گربه');
    await page.click(topicButton('غذای گربه'));
    await waitText(page, 'ظرفیت موضوع‌ها تکمیل شده');
    assert.equal(await page.evaluate(() => {
      const topics = document.querySelector('#seller-niche-heading')!;
      return Boolean(topics.compareDocumentPosition(document.querySelector('#seller-add-platform-product')!) & Node.DOCUMENT_POSITION_FOLLOWING);
    }), true);
    const warning = 'section[aria-labelledby="seller-niche-heading"] [role="alert"]';
    await page.waitForSelector(warning, { visible: true });
    assert.match(await page.$eval(warning, node => node.textContent ?? ''), /حداکثر ۱ نیچ/);
    assert.equal(await page.$eval(topicButton('غذای گربه'), node => node.getAttribute('aria-pressed')), 'false');
    await fillInput(page, topicQuery, 'ساعت');
    assert.equal(await page.$(warning), null);
    assert.deepEqual((await calls(page)).settingsPuts, []);
  }));

test('a seller at full capacity can open a wearable subcategory and browse its products without saving another topic', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=covered-topics&full-plan', 390, async page => {
    await waitForCatalog(page);
    await waitShowcaseRow(page, 'ساعت فروشگاه نمونه');
    assert.deepEqual(await topicStock(page), ['ساعت فروشگاه نمونه', 'مچ‌بند فروشگاه نمونه']);
    await clickText(page, 'دسته‌بندی‌ها');
    await page.click('button[aria-label="زیردسته‌های کالای دیجیتال"]');
    await page.click('button[aria-label="زیردسته‌های ساعت و مچ بند هوشمند"]');
    const inherited = 'button[aria-label="دیدن کالاهای ساعت هوشمند"]';
    await page.waitForSelector(inherited, { visible: true });
    assert.equal(await page.$eval(inherited, node => node.getAttribute('aria-description')), `زیرمجموعهٔ ${smartwatch}`);
    await page.click(inherited);
    await waitText(page, 'دستهٔ ساعت هوشمند');
    assert.equal(await page.$('#seller-saved-products'), null);
    await waitText(page, '۱ کالا در ویترین تو');
    assert.match(await page.$eval('#seller-niche-heading', node => node.textContent ?? ''), /۱ از ۱/);
    assert.deepEqual((await calls(page)).settingsPuts, []);
    await clickText(page, 'دیدن همهٔ موضوع‌ها');
    assert.equal(await page.$('#seller-saved-products'), null);
    await waitText(page, '۲ کالا در ویترین تو');
    await fillInput(page, topicQuery, 'نمایشگر');
    await page.click(topicButton('نمایشگر'));
    await waitText(page, 'ظرفیت موضوع‌ها تکمیل شده');
    assert.deepEqual((await calls(page)).settingsPuts, []);
  }));

test('a topic chosen from categories and an explicit niche both keep live pricing scoped to the product', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics', 390, async page => {
    await waitForCatalog(page);
    await fillInput(page, topicQuery, 'لوازم گربه');
    await page.click(topicButton('لوازم گربه'));
    await waitForSettings(page, 1);
    const modal = 'dialog[aria-labelledby="seller-profit-title"]';
    await page.click('button[aria-label="تنظیم سود غذای خشک گربه"]');
    await page.waitForSelector(modal, { visible: true, timeout: 5000 });
    const text = await page.$eval(modal, dialog => dialog.textContent ?? '');
    assert.ok(!text.includes(smartwatch) && !text.includes('اعمال روی کالاهای سادهٔ موضوع'));
    await page.keyboard.press('Escape');
    await page.waitForSelector(modal, { hidden: true });
    await page.click('button[aria-label="تنظیم سود ظرف آب گربه"]');
    await page.waitForSelector(modal, { visible: true });
    const linkedText = await page.$eval(modal, dialog => dialog.textContent ?? '');
    assert.ok(linkedText.includes(audio));
    assert.match(linkedText, /فقط برای همین کالا/);
    assert.doesNotMatch(linkedText, /اعمال روی کالاهای سادهٔ موضوع/);
    assert.equal(await page.$(modal + ' input[type="checkbox"]'), null);
  }));

test('DRP-31 saves the audio chip immediately without a products PUT', () =>
  withCatalog('picker', async page => {
    await clickNiche(page, audio);
    await waitForSettings(page, 1);
    const { settingsPuts, productsPuts } = await calls(page);
    assert.deepEqual(settingsPuts, [{ slug, config: { selectedNicheIds: ['niche-smartwatch', 'niche-audio'] } }]);
    assert.deepEqual(productsPuts, []);
    assert.equal(await chipSelected(page, audio), true);
    await waitForNoConfirm(page);
  }));

test('DRP-31 saves the live taxonomy ID instead of a stale frontend alias', () =>
  withCatalog('live-taxonomy', async page => {
    await clickNiche(page, audio);
    await waitForSettings(page, 1);
    const { settingsPuts } = await calls(page);
    assert.deepEqual(settingsPuts, [{ slug, config: { selectedNicheIds: ['niche-smartwatch', 'niche-headphone'] } }]);
    assert.equal(await chipSelected(page, audio), true);
  }));

test('DRP-31 replaces a persisted legacy niche alias before saving a new choice', () =>
  withCatalog('stale-saved-niche', async page => {
    // The old `niche-audio` ID represents the live `niche-headphone` row.
    // The seller sees the meaningful live chip as selected and a subsequent
    // edit never resubmits the invalid legacy value.
    assert.equal(await chipSelected(page, audio), true);
    await clickNiche(page, smartwatch);
    await waitForSettings(page, 1);
    assert.deepEqual((await calls(page)).settingsPuts, [{
      slug,
      config: { selectedNicheIds: ['niche-headphone', 'niche-smartwatch'] },
    }]);
    assert.equal(await chipSelected(page, smartwatch), true);
  }));

test('DRP-31 niche and product edits persist in separate PUTs', () =>
  withCatalog('picker', async page => {
    await clickNiche(page, audio);
    await toggleShowcaseOff(page, showcaseProduct);
    await confirmDraft(page);
    await waitText(page, undoBanner);
    const { settingsPuts, productsPuts } = await calls(page);
    assert.equal(settingsPuts.length, 1);
    assert.deepEqual(productsPuts, [{ slug, productIds: showcaseIds.slice(1) }]);
  }));

test('DRP-31 rolls back the chip on a settings PUT failure', () =>
  withCatalog('picker', async page => {
    await page.evaluate(() => { (window as FixtureWindow).batch8Fixture.failNextSettingsPut = true; });
    await clickNiche(page, audio);
    await waitText(page, 'موضوع ذخیره نشد. دوباره تلاش کن');
    await waitForSettings(page, 1);
    assert.equal(await chipSelected(page, audio), false);
    const { settingsPuts, productsPuts } = await calls(page);
    assert.equal(settingsPuts.length, 1);
    assert.deepEqual(productsPuts, []);
  }));

test('DRP-31 disables all chips during a PUT and lets the next tap save after it settles', () =>
  withCatalog('picker', async page => {
    await page.evaluate(() => { (window as FixtureWindow).batch8Fixture.settingsDelayMs = 200; });
    const disabled = await page.evaluate(async (first, second, titles) => {
      const chips = [...document.querySelectorAll('button')].filter(button => titles.includes(button.innerText.trim()));
      chips.find(button => button.innerText.trim() === first)?.click();
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const allDisabled = chips.length === titles.length && chips.every(button => button.disabled);
      chips.find(button => button.innerText.trim() === second)?.click();
      return allDisabled;
    }, audio, powerbank, nicheTitles);
    assert.equal(disabled, true);
    await waitForSettings(page, 1);
    assert.equal((await calls(page)).settingsMaxInFlight, 1);
    assert.equal(await chipSelected(page, powerbank), false);
    await clickNiche(page, powerbank);
    await waitForSettings(page, 2);
    assert.equal((await calls(page)).settingsMaxInFlight, 1);
    assert.equal(await chipSelected(page, powerbank), true);
  }));

test('DRP-31 reload restores both saved niches', () =>
  withCatalog('picker', async page => {
    await clickNiche(page, audio);
    await waitForSettings(page, 1);
    await reloadFixture(page);
    assert.equal(await chipSelected(page, smartwatch), true);
    assert.equal(await chipSelected(page, audio), true);
    assert.deepEqual((await calls(page)).settingsPuts, []);
  }));

test('DRP-31 last selected niche cannot be deselected', () =>
  withCatalog('picker', async page => {
    assert.equal(await chipSelected(page, smartwatch), true);
    await clickNiche(page, smartwatch);
    await waitForSettings(page, 0);
    assert.equal(await chipSelected(page, smartwatch), true);
    assert.deepEqual((await calls(page)).settingsPuts, []);
  }));

test('the unified showcase search finds saved items only and clears an empty result', () =>
  withCatalog('picker', async page => {
    await searchShowcase(page, 'هدفون');
    await waitText(page, 'کالایی پیدا نشد');
    await waitShowcaseRow(page, headphone, false);
    await clickText(page, 'پاک کردن جستجو');
    await waitShowcaseRow(page, showcaseProduct);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('a seller can search for and add a platform product while their assortment is loading', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=pending-assortment', 390, async page => {
    await waitText(page, 'در حال دریافت قیمت‌های تأمین‌کننده…');
    await page.click(platformTab);
    const search = await page.waitForSelector(pickerInput, { visible: true, timeout: 5000 });
    assert.ok(search);
    await searchPicker(page, 'اسپیکر');
    await addPickerRow(page, speaker);
    await confirmDraft(page);
    await waitForNoConfirm(page);
    await waitText(page, 'کالاها در فهرست فروشگاه ذخیره شدند.');
    assert.deepEqual((await calls(page)).productsPuts, [{ slug, productIds: [...showcaseIds, 'drp32-speaker'] }]);
  }));

test('DRP-32 inactive candidate is labelled and cannot join the showcase', () =>
  withCatalog('picker', async page => {
    await stockOnly(page);
    await searchPicker(page, 'هدفون');
    await waitText(page, pickerEmpty);
    assert.equal(await page.$(pickerButton(headphone)), null);
    await clickText(page, 'نمایش همهٔ کالاها');
    assert.ok((await pickerRowText(page, headphone)).includes(inactiveBadge));
    assert.equal(await page.$eval(pickerButton(headphone), el => el.matches(':disabled')), true);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('picking a sole result keeps it identifiable and lets the seller remove it from the draft', () =>
  withCatalog('picker', async page => {
    await searchPicker(page, speaker);
    await addPickerRow(page, speaker);
    const remove = `button[aria-label="لغو انتخاب ${speaker}"]`;
    const picked = await page.waitForSelector(remove, { visible: true, timeout: 5000 });
    assert.ok(picked);
    assert.equal(await page.evaluate(text => document.body.innerText.includes(text), pickerEmpty), false);
    await picked.click();
    await page.waitForSelector(pickerButton(speaker), { visible: true });
    await waitForNoConfirm(page);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('full account quota prevents additions across stores and keeps current selections intact', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=picker&full-plan', 390, async page => {
    await waitForCatalog(page);
    await waitText(page, 'بررسی ظرفیت حساب');
    await clickNiche(page, audio);
    await waitText(page, 'ظرفیت موضوع‌ها تکمیل شده');
    assert.equal(await chipSelected(page, audio), false);
    await searchPicker(page, speaker);
    await page.waitForSelector(addButtons);
    await page.click(addButtons);
    await waitText(page, 'ظرفیت کالاهای حسابت تکمیل شده');
    await waitForNoConfirm(page);
    assert.deepEqual((await calls(page)).settingsPuts, []);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('seller validation retains all eligible additions across API batch limits', () =>
  withCatalog('bulk', async page => {
    await searchPicker(page, 'کالای سری');
    for (const count of [50, 50, 1]) {
      await page.waitForFunction((selector, expected) => document.querySelectorAll(selector).length === expected, {}, addButtons, count);
      await page.$$eval(addButtons, buttons => buttons.forEach(button => (button as HTMLButtonElement).click()));
      await page.waitForFunction(selector => !document.querySelector(selector), {}, addButtons);
      if (count === 50) await clickText(page, 'نمایش بیشتر');
    }
    await page.evaluate(() => { (window as FixtureWindow).batch8Fixture.staleCandidateIds = ['drp32-bulk-101']; });
    await confirmDraft(page);
    await waitForNoConfirm(page);
    const expected = Array.from({ length: 100 }, (_, index) => `drp32-bulk-${String(index + 1).padStart(3, '0')}`);
    const { productsPuts } = await calls(page);
    assert.deepEqual(productsPuts.map(put => put.productIds.filter(id => id.startsWith('drp32-bulk-'))), [expected]);
  }));

test('DRP-32 active candidate can rejoin the showcase without an inactive badge', () =>
  withCatalog('picker', async page => {
    await searchPicker(page, 'اسپیکر');
    assert.ok(!(await pickerRowText(page, speaker)).includes(inactiveBadge));
    await addPickerRow(page, speaker);
    await confirmDraft(page);
    await searchShowcase(page, speaker);
    await waitShowcaseRow(page, speaker);
  }));

test('the public storefront search finds the saved active item and excludes the saved inactive item', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=undo&template=modern', 1280, async page => {
    await openPlatform(page);
    await searchPicker(page, speaker);
    await addPickerRow(page, speaker);
    await confirmDraft(page);
    await waitText(page, 'کالاها در فهرست فروشگاه ذخیره شدند.');
    assert.equal(await page.$eval('aside a[target="_blank"]', node => (node as HTMLAnchorElement).pathname), `/store/${slug}`);
    await page.evaluate(storeSlug => (window as any).batch8Fixture.openWorkspace('seller_storefront', storeSlug), slug);
    await page.waitForFunction(path => location.pathname === path, {}, `/store/${slug}`);

    const trigger = 'header a[aria-label="جست‌وجو در ویترین"]';
    const search = async (term: string) => {
      await page.waitForSelector(trigger, { visible: true });
      await page.click(trigger);
      await fillInput(page, 'header input[name="q"]', term);
      await page.keyboard.press('Enter');
    };
    const products = '#products [data-testid="product-item"]';
    await search(speaker);
    await page.waitForFunction((selector, title) => [...document.querySelectorAll(selector)]
      .some(product => product.textContent?.includes(title)), {}, products, speaker);
    await search(headphone);
    await waitText(page, 'کالایی با این مشخصات یافت نشد.');
    assert.deepEqual(await page.$$eval(products, nodes => nodes.length), 0);
    assert.deepEqual((await calls(page)).productsPuts, [{ slug, productIds: [...showcaseIds, 'drp32-headphone', 'drp32-speaker'] }]);
  }));

test('DRP-32 picker excludes zero-cost products', () =>
  withCatalog('picker', async page => {
    await stockOnly(page);
    await searchPicker(page, 'بدون قیمت');
    await waitText(page, pickerEmpty);
    assert.equal((await calls(page)).candidateCalls.at(-1)?.q, 'بدون قیمت');
  }));

test('DRP-32 picker excludes products already in the showcase', () =>
  withCatalog('picker', async page => {
    await waitShowcaseRow(page, showcaseProduct);
    await searchPicker(page, showcaseProduct);
    await waitText(page, 'نتیجهٔ جستجو در ویترین توست.');
    assert.equal(await page.$('#seller-saved-products'), null);
    assert.equal(await page.$(pickerButton(showcaseProduct)), null);
    assert.equal((await calls(page)).candidateCalls.at(-1)?.q, showcaseProduct);
    await clickText(page, '۱ کالا در ویترین تو');
    await waitShowcaseRow(page, showcaseProduct);
  }));

test('DRP-32 picker appends the next candidate page', () =>
  withCatalog('paging', async page => {
    await stockOnly(page);
    await page.waitForSelector(pickerButton(speaker), { visible: true });
    assert.equal(await page.$(pickerButton(watch)), null);
    await page.click(stockCheckbox);
    await waitText(page, 'نمایش بیشتر');
    assert.equal(await page.$$eval(addButtons, buttons => buttons.length), 2);
    await clickText(page, 'نمایش بیشتر');
    await page.waitForSelector(pickerButton(watch), { visible: true });
    assert.equal(await page.$$eval(addButtons, buttons => buttons.length), 3);
    assert.deepEqual((await calls(page)).candidateCalls.map(({ q, cursor, inStockOnly }) => [q, cursor ?? null, inStockOnly]),
      [['', null, false], ['', null, true], ['', null, false], ['', 'drp32-cursor-1', false]]);
  }));

test('DRP-32 undo restores a removed product and clears the offer', () =>
  withCatalog('undo', async page => {
    await removeHeadphone(page);
    await clickText(page, 'بازگردانی');
    await waitShowcaseRow(page, headphone);
    await waitText(page, 'کالاهای حذف‌شده بازگردانده شدند');
    assert.ok(!(await page.evaluate(() => document.body.innerText)).includes(undoBanner));
    assert.deepEqual((await calls(page)).productsPuts, [
      { slug, productIds: showcaseIds },
      { slug, productIds: [...showcaseIds, 'drp32-headphone'] },
    ]);
  }));

test('DRP-32 undo offer disappears on reload', () =>
  withCatalog('undo', async page => {
    await removeHeadphone(page);
    await reloadFixture(page);
    assert.ok(!(await page.evaluate(() => document.body.innerText)).includes(undoBanner));
  }));

test('DRP-32 failed undo leaves the removal and offers a retry', () =>
  withCatalog('undo', async page => {
    await removeHeadphone(page);
    await page.evaluate(() => { (window as FixtureWindow).batch8Fixture.failNextProductsPut = true; });
    await clickText(page, 'بازگردانی');
    await waitText(page, 'بازگردانی انجام نشد؛ دوباره تلاش کن');
    await waitShowcaseRow(page, headphone, false);
    await waitForNoConfirm(page);
    await page.waitForFunction(() => [...document.querySelectorAll('button')]
      .some(button => button.innerText.trim() === 'بازگردانی' && !button.disabled));
    assert.equal((await calls(page)).productsPuts.length, 2);
  }));

test('DRP-32 undo preserves a concurrent addition', () =>
  withCatalog('undo', async page => {
    await removeHeadphone(page);
    await page.evaluate(() => (window as FixtureWindow).batch8Fixture.simulateExternalAdd('drp32-speaker'));
    await clickText(page, 'بازگردانی');
    await waitShowcaseRow(page, headphone);
    await searchShowcase(page, speaker);
    await waitShowcaseRow(page, speaker);
    assert.deepEqual((await calls(page)).productsPuts.at(-1),
      { slug, productIds: [...showcaseIds, 'drp32-speaker', 'drp32-headphone'] });
  }));

test('DRP-32 drops a stale candidate and confirms the eligible addition in the same tap', () =>
  withCatalog('two-ready', async page => {
    await openPlatform(page);
    await searchPicker(page, 'هدفون');
    await addPickerRow(page, headphone);
    await page.evaluate(() => { (window as FixtureWindow).batch8Fixture.staleCandidateIds = ['drp32-headphone']; });
    await searchPicker(page, 'اسپیکر');
    await addPickerRow(page, speaker);
    await confirmDraft(page);
    await waitText(page, `«${headphone}» دیگر قابل افزودن نیست و از تغییرات حذف شد`);
    await searchShowcase(page, speaker);
    await waitShowcaseRow(page, speaker);
    await waitForNoConfirm(page);
    const { productsPuts, candidateCalls } = await calls(page);
    assert.deepEqual(productsPuts, [{ slug, productIds: [...showcaseIds, 'drp32-speaker'] }]);
    assert.deepEqual(candidateCalls.filter(call => call.ids), [{ storeSlug: slug, ids: ['drp32-headphone', 'drp32-speaker'], inStockOnly: false }]);
  }));

test('DRP-32 failed PUT drops a newly stale addition and preserves the removal draft for retry', () =>
  withCatalog('picker', async page => {
    await searchPicker(page, 'اسپیکر');
    await addPickerRow(page, speaker);
    await page.click(savedTab);
    await toggleShowcaseOff(page, showcaseProduct);
    await page.evaluate(() => {
      const fixture = (window as FixtureWindow).batch8Fixture;
      fixture.failNextProductsPut = true;
      fixture.staleCandidateIdsOnProductsFailure = ['drp32-speaker'];
    });
    await confirmDraft(page);
    await waitText(page, `«${speaker}» دیگر قابل افزودن نیست و از تغییرات حذف شد`);
    await waitShowcaseSwitch(page, showcaseProduct, false);
    const { productsPuts, candidateCalls } = await calls(page);
    assert.deepEqual(productsPuts, [{ slug, productIds: [...showcaseIds.slice(1), 'drp32-speaker'] }]);
    assert.deepEqual(candidateCalls.filter(call => call.ids).map(call => call.ids), [['drp32-speaker'], ['drp32-speaker']]);
    await confirmDraft(page);
    await waitForNoConfirm(page);
    assert.deepEqual((await calls(page)).productsPuts, [
      { slug, productIds: [...showcaseIds.slice(1), 'drp32-speaker'] },
      { slug, productIds: showcaseIds.slice(1) },
    ]);
  }));

test('DRP-32 cancel resets an unsaved removal without a PUT', () =>
  withCatalog('undo', async page => {
    await findHeadphoneInShowcase(page);
    await toggleShowcaseOff(page, headphone);
    await clickText(page, 'انصراف');
    await waitShowcaseSwitch(page, headphone, true);
    await waitForNoConfirm(page);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('catalog keeps unconfirmed edits when visiting pricing and isolates them by store', { timeout: 25000 }, () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=undo&multi-store', 1280, async page => {
    await waitForCatalog(page);
    await toggleShowcaseOff(page, showcaseProduct);
    await page.$eval('aside a[data-section="pricing"]', link => (link as HTMLElement).click());
    await waitText(page, 'ماشین‌حساب سود');
    await page.$eval('main a[href*="tab=catalog"]', link => (link as HTMLElement).click());
    await waitForCatalog(page);
    await waitShowcaseSwitch(page, showcaseProduct, false);
    await page.select('header select', 'fixture-second-store');
    await page.waitForFunction(() => document.querySelector('header p')?.textContent === 'فروشگاه دوم');
    assert.equal(await page.evaluate(label => [...document.querySelectorAll('main button')].some(button => button.textContent?.trim() === label), confirm), false);
    await page.select('header select', 'fixture-store');
    await waitShowcaseSwitch(page, showcaseProduct, false);
    await confirmDraft(page);
    await waitForNoConfirm(page);
    const { productsPuts } = await calls(page);
    assert.equal(productsPuts.length, 1);
    assert.equal(productsPuts[0].slug, slug);
  }));

test('a late niche save updates its own store without changing the active one', { timeout: 25000 }, () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=picker&multi-store', 1280, async page => {
    await waitForCatalog(page);
    await page.evaluate(() => { (window as FixtureWindow).batch8Fixture.settingsDelayMs = 800; });
    await clickNiche(page, audio);
    await page.waitForFunction(() => (window as FixtureWindow).batch8Fixture.settingsInFlight === 1);
    await page.select('header select', 'fixture-second-store');
    await page.waitForFunction(() => (window as FixtureWindow).batch8Fixture.settingsInFlight === 0);
    assert.equal(await page.$eval('header select', picker => (picker as HTMLSelectElement).value), 'fixture-second-store');
    await page.select('header select', 'fixture-store');
    await waitForCatalog(page);
    assert.equal(await chipSelected(page, audio), true);
  }));

test('search insight only reports adding a product after its store save succeeds', () =>
  withCatalog('two-ready', async page => {
    await page.evaluate(title => {
      (window as FixtureWindow).batch8Fixture.failNextProductsPut = true;
      const originalFetch = window.fetch;
      window.fetch = (input, init) => String(input).includes('/seller/search-insight')
        ? Promise.resolve(Response.json({ topSearches: [], unmetCatalog: [], unmetInStore: [{
          term: 'هدفون', searches: 3, zeroResultSearches: 3, catalogMatches: [{ productId: 'drp32-headphone', title, inStock: true }, { productId: 'drp32-watch', title: 'ساعت تست', inStock: false }],
        }] })) : originalFetch(input, init);
    }, headphone);
    await page.$eval('aside a[data-section="search-insight"]', link => (link as HTMLElement).click());
    const add = `button[aria-label="افزودن به ویترین، ${headphone}"]`;
    await page.waitForSelector(add, { visible: true });
    await page.waitForSelector('button[aria-label="افزودن به ویترین، ساعت تست"]:disabled');
    await page.click(add);
    await page.waitForFunction(() => document.querySelector('main [role="alert"]')?.textContent?.includes('افزودن کالا انجام نشد'), { timeout: 4000 });
    await page.click(add);
    await waitText(page, 'در فروشگاه');
    const { productsPuts } = await calls(page);
    assert.deepEqual(productsPuts, [1, 2].map(() => ({ slug, productIds: [...showcaseIds, 'drp32-headphone'] })));
  }));

test('viewing a saved title and browsing the chosen niche never changes product selection', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics&three-saved', 390, async page => {
    await waitForCatalog(page);
    await page.click('#seller-extra-catalog h4');
    assert.equal(await page.$('#seller-extra-catalog [role="switch"][aria-checked="false"]'), null);
    await clickText(page, 'انتخاب موضوع‌ها');
    await clickText(page, 'دیدن کالاهای این موضوع');
    await page.waitForSelector(pickerButton(watch), { visible: true });
    assert.equal((await calls(page)).settingsPuts.length, 0);
    assert.equal((await calls(page)).productsPuts.length, 0);
    await waitForNoConfirm(page);
  }));

const flowInput = 'input[aria-label="جست‌وجو در کالاهای کاتالوگ"]';
const flowEmpty = 'کالایی با این جست‌وجو پیدا نشد.';

const openAddFlow = async (page: Page) => {
  await clickText(page, 'افزودن محصول', 'main button');
  await page.waitForSelector(flowInput, { visible: true, timeout: 10000 });
};
const searchFlow = (page: Page, query: string) => fillInput(page, flowInput, query);
// The flow debounces search and flashes its empty state first, so
// assertions about a search must wait for the actual candidate call.
const waitCandidateQuery = (page: Page, query: string) =>
  page.waitForFunction(value =>
    (window as FixtureWindow).batch8Fixture.candidateCalls.at(-1)?.q === value, {}, query);
const flowSwitch = (title: string) =>
  `button[role="switch"][aria-label="انتخاب ${title} برای فروشگاه"]`;
const toggleFlowProduct = async (page: Page, title: string, checked: boolean) => {
  await page.waitForSelector(flowSwitch(title), { visible: true, timeout: 10000 });
  await page.$eval(flowSwitch(title), button => (button as HTMLButtonElement).click());
  await page.waitForFunction((selector, expected) =>
    document.querySelector(selector)?.getAttribute('aria-checked') === String(expected),
  {}, flowSwitch(title), checked);
};
const saveFlow = async (page: Page) => {
  await page.waitForFunction(() => [...document.querySelectorAll('button')]
    .some(button => /^(افزودن|حذف|ذخیرهٔ تغییرها)/.test(button.innerText.trim()) && !button.disabled));
  await page.evaluate(() => [...document.querySelectorAll('button')]
    .find(button => /^(افزودن|حذف|ذخیرهٔ تغییرها)/.test(button.innerText.trim()) && !button.disabled)?.click());
};
const waitFlowDone = (page: Page) => waitText(page, 'تمام شد؛ تغییرها ذخیره شدند');
const exitFlowToCatalog = async (page: Page) => {
  await page.click('button[aria-label="بستن افزودن محصول"]');
  await waitForCatalog(page);
};
test('a seller can search for and add a platform product through the flow while their assortment is loading', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=pending-assortment', 390, async page => {
    await waitText(page, 'در حال دریافت قیمت‌های تأمین‌کننده…');
    await openAddFlow(page);
    await searchFlow(page, 'اسپیکر');
    await toggleFlowProduct(page, speaker, true);
    await saveFlow(page);
    await waitFlowDone(page);
    assert.deepEqual((await calls(page)).productsPuts, [{ slug, productIds: [...showcaseIds, 'drp32-speaker'] }]);
  }));

test('the catalog offers one guided add button and the flow does not offer inactive candidates', () =>
  withCatalog('picker', async page => {
    assert.equal(await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('main button')]
      .filter(button => button.innerText.trim() === 'افزودن محصول').length), 1);
    await openAddFlow(page);
    await searchFlow(page, 'هدفون');
    await waitCandidateQuery(page, 'هدفون');
    await page.waitForSelector(flowSwitch(headphone) + ':disabled');
    const { productsPuts, candidateCalls } = await calls(page);
    assert.deepEqual(productsPuts, []);
    assert.ok(candidateCalls.length > 0 && candidateCalls.every(call => !call.inStockOnly && call.availableFirst));
  }));

test('guided product flow saves only the checked variants and clears them on cancellation', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=picker&inspect-product&choose-models', 390, async page => {
    await waitForCatalog(page);
    await openAddFlow(page);
    await searchFlow(page, speaker);
    const picker = 'dialog[open] .seller-variant-pick';
    await page.locator(flowSwitch(speaker)).click();
    await page.locator(picker + ' label:last-child input').click();
    await page.locator(picker + ' > button').click();
    await toggleFlowProduct(page, speaker, false);
    await page.locator(flowSwitch(speaker)).click();
    await page.waitForSelector(picker);
    assert.equal(await page.$$eval(picker + ' input:checked', inputs => inputs.length), 2);
    await page.locator(picker + ' label:last-child input').click();
    await page.locator(picker + ' > button').click();
    await saveFlow(page);
    await waitFlowDone(page);
    assert.deepEqual(await page.evaluate(() => (window as any).batch8Fixture.selectedVariantIds), { 'drp32-speaker': ['m0'] });
  }));

test('picking a sole flow result keeps it identifiable and lets the seller remove it from the draft', () =>
  withCatalog('picker', async page => {
    await openAddFlow(page);
    await searchFlow(page, speaker);
    await toggleFlowProduct(page, speaker, true);
    await waitText(page, 'انتخاب شده — هنوز ذخیره نشده');
    await toggleFlowProduct(page, speaker, false);
    await waitText(page, 'تغییری نداده‌ای');
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('full account quota prevents flow additions across stores and keeps current selections intact', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=picker&full-plan', 390, async page => {
    await waitForCatalog(page);
    await waitText(page, 'بررسی ظرفیت حساب');
    await clickNiche(page, audio);
    await waitText(page, 'ظرفیت موضوع‌ها تکمیل شده');
    assert.equal(await chipSelected(page, audio), false);
    await openAddFlow(page);
    await searchFlow(page, speaker);
    await page.waitForSelector(flowSwitch(speaker), { visible: true });
    await page.$eval(flowSwitch(speaker), button => (button as HTMLButtonElement).click());
    await waitText(page, 'ظرفیت کالای حسابت تکمیل است');
    assert.equal(await page.$eval(flowSwitch(speaker),
      button => button.getAttribute('aria-checked')), 'false');
    assert.deepEqual((await calls(page)).settingsPuts, []);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('seller can add additions across candidate API pages through the flow', { timeout: 60000 }, () =>
  withCatalog('bulk', async page => {
    await openAddFlow(page);
    await searchFlow(page, 'کالای سری');
    const bulkSwitches = 'button[role="switch"][aria-label^="انتخاب کالای سری "]';
    for (const count of [50, 50, 1]) {
      await page.waitForFunction((selector, expected) =>
        [...document.querySelectorAll(selector)]
          .filter(button => button.getAttribute('aria-checked') === 'false').length === expected,
      {}, bulkSwitches, count);
      // Toggle one by one with a frame between clicks, like a seller
      // tapping each card; synchronous bulk clicks are not a real path.
      await page.evaluate(async (selector) => {
        const switches = [...document.querySelectorAll<HTMLButtonElement>(selector)]
          .filter(button => button.getAttribute('aria-checked') === 'false');
        for (const button of switches) {
          button.click();
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }
      }, bulkSwitches);
      if (count === 50) await clickText(page, 'دیدن کالاهای بیشتر');
    }
    await saveFlow(page);
    await waitFlowDone(page);
    const expected = Array.from({ length: 101 }, (_, index) => `drp32-bulk-${String(index + 1).padStart(3, '0')}`);
    const { productsPuts, candidateCalls } = await calls(page);
    assert.deepEqual(productsPuts.map(put => put.productIds.filter(id => id.startsWith('drp32-bulk-'))), [expected]);
    assert.deepEqual(candidateCalls.filter(call => call.ids), [],
      'the flow does not revalidate additions client-side; the products PUT is the guard');
  }));

test('DRP-32 active candidate can rejoin the showcase through the flow', () =>
  withCatalog('picker', async page => {
    await openAddFlow(page);
    await searchFlow(page, 'اسپیکر');
    await toggleFlowProduct(page, speaker, true);
    await saveFlow(page);
    await waitFlowDone(page);
    await exitFlowToCatalog(page);
    await page.click(savedTab);
    await searchShowcase(page, speaker);
    await waitShowcaseRow(page, speaker);
    assert.deepEqual((await calls(page)).productsPuts,
      [{ slug, productIds: [...showcaseIds, 'drp32-speaker'] }]);
  }));

test('the public storefront search finds the item saved through the flow and not an unadded one', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=picker&template=modern', 1280, async page => {
    await waitForCatalog(page);
    await openAddFlow(page);
    await searchFlow(page, speaker);
    await toggleFlowProduct(page, speaker, true);
    await saveFlow(page);
    await waitFlowDone(page);
    await exitFlowToCatalog(page);
    assert.equal(await page.$eval('aside a[target="_blank"]', node => (node as HTMLAnchorElement).pathname), `/store/${slug}`);
    await page.evaluate(storeSlug => (window as any).batch8Fixture.openWorkspace('seller_storefront', storeSlug), slug);
    await page.waitForFunction(path => location.pathname === path, {}, `/store/${slug}`);

    const trigger = 'header a[aria-label="جست‌وجو در ویترین"]';
    const search = async (term: string) => {
      await page.waitForSelector(trigger, { visible: true });
      await page.click(trigger);
      await fillInput(page, 'header input[name="q"]', term);
      await page.keyboard.press('Enter');
    };
    const products = '#products [data-testid="product-item"]';
    await search(speaker);
    await page.waitForFunction((selector, title) => [...document.querySelectorAll(selector)]
      .some(product => product.textContent?.includes(title)), {}, products, speaker);
    await search(headphone);
    await waitText(page, 'کالایی با این مشخصات یافت نشد.');
    assert.deepEqual(await page.$$eval(products, nodes => nodes.length), 0);
    assert.deepEqual((await calls(page)).productsPuts, [{ slug, productIds: [...showcaseIds, 'drp32-speaker'] }]);
  }));

test('the flow search reports no ready product for an unmatched query', () =>
  withCatalog('picker', async page => {
    await openAddFlow(page);
    await searchFlow(page, 'بدون قیمت');
    await waitCandidateQuery(page, 'بدون قیمت');
    await waitText(page, flowEmpty);
    assert.equal((await calls(page)).candidateCalls.at(-1)?.q, 'بدون قیمت');
  }));

test('the flow shows a showcase product once, as already saved, not as a candidate', () =>
  withCatalog('picker', async page => {
    await waitShowcaseRow(page, showcaseProduct);
    await openAddFlow(page);
    await searchFlow(page, showcaseProduct);
    await waitCandidateQuery(page, showcaseProduct);
    await waitText(page, flowEmpty);
    assert.equal((await calls(page)).candidateCalls.at(-1)?.q, showcaseProduct);
    const switches = await page.$$(flowSwitch(showcaseProduct));
    assert.equal(switches.length, 1);
    assert.equal(await switches[0].evaluate(button => button.getAttribute('aria-checked')), 'true');
  }));

test('stocked products come first across pages, sold-out items are dimmed and disabled', () =>
  withCatalog('paging', async page => {
    await openAddFlow(page);
    await page.waitForSelector(flowSwitch(speaker) + ':enabled');
    await page.waitForSelector(flowSwitch(headphone) + ':disabled');
    await clickText(page, 'دیدن کالاهای بیشتر');
    await page.waitForSelector(flowSwitch(watch) + ':disabled');
    assert.deepEqual(await page.$$eval('.seller-choices:first-of-type .seller-choice', rows =>
      rows.slice(0, 3).map(row => row.getAttribute('data-unavailable'))), [null, 'true', 'true']);
    assert.equal(await page.$eval(flowSwitch(watch), el => el.textContent?.trim()), 'به‌زودی');
    const photo = '.seller-choice[data-unavailable] .seller-thumb';
    assert.match(await page.$eval(photo, el => getComputedStyle(el).filter), /brightness/);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('a failed flow save keeps the selection draft and a retry saves it', () =>
  withCatalog('picker', async page => {
    await openAddFlow(page);
    await searchFlow(page, 'اسپیکر');
    await toggleFlowProduct(page, speaker, true);
    await page.evaluate(() => { (window as FixtureWindow).batch8Fixture.failNextProductsPut = true; });
    await saveFlow(page);
    await waitText(page, 'فهرست کالاها ذخیره نشد');
    assert.equal(await page.$eval(flowSwitch(speaker),
      button => button.getAttribute('aria-checked')), 'true');
    await saveFlow(page);
    await waitFlowDone(page);
    assert.deepEqual((await calls(page)).productsPuts, [1, 2].map(() =>
      ({ slug, productIds: [...showcaseIds, 'drp32-speaker'] })));
  }));

test('mobile confirm bar sits fully above the bottom navigation', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=undo', 390, async page => {
    await waitForCatalog(page);
    // Any draft change raises the fixed confirm bar.
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('h4')]
        .find(heading => heading.textContent === 'کالای دیجیتال نمونه 0');
      row?.parentElement?.parentElement?.parentElement
        ?.querySelector<HTMLButtonElement>('button[role="switch"]')?.click();
    });
    await page.waitForFunction(value => [...document.querySelectorAll('button')]
      .some(button => button.innerText.trim() === value), {}, confirm);
    const geometry = await page.evaluate((confirmText) => {
      const nav = document.querySelector('nav[aria-label="ناوبری اصلی فروشنده"]')!;
      const buttons = [...document.querySelectorAll('button')];
      const confirmButton = buttons.find(button => button.innerText.trim() === confirmText)!;
      const cancelButton = buttons.find(button => button.innerText.trim() === 'انصراف')!;
      const confirmRect = confirmButton.getBoundingClientRect();
      const cancelRect = cancelButton.getBoundingClientRect();
      const confirmEl = document.elementFromPoint(
        confirmRect.left + confirmRect.width / 2, confirmRect.top + confirmRect.height / 2);
      const cancelEl = document.elementFromPoint(
        cancelRect.left + cancelRect.width / 2, cancelRect.top + cancelRect.height / 2);
      return {
        navTop: nav.getBoundingClientRect().top,
        confirm: { bottom: confirmRect.bottom, hit: confirmEl === confirmButton || confirmButton.contains(confirmEl) },
        cancel: { bottom: cancelRect.bottom, hit: cancelEl === cancelButton || cancelButton.contains(cancelEl) },
      };
    }, confirm);
    assert.ok(geometry.confirm.bottom <= geometry.navTop + 1,
      `confirm bottom ${geometry.confirm.bottom} overlaps nav top ${geometry.navTop}`);
    assert.ok(geometry.cancel.bottom <= geometry.navTop + 1,
      `cancel bottom ${geometry.cancel.bottom} overlaps nav top ${geometry.navTop}`);
    assert.equal(geometry.confirm.hit, true, 'confirm button centre is covered');
    assert.equal(geometry.cancel.hit, true, 'cancel button centre is covered');
  }));
