import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';
import { OFFICIAL_NICHES } from '../../data/niches';

const visit = batch8Browser();
type Page = Parameters<Parameters<typeof visit>[2]>[0];
type Scenario = 'picker' | 'undo' | 'paging' | 'bulk' | 'live-taxonomy' | 'stale-saved-niche';
type FixtureWindow = typeof window & {
  batch8Fixture: {
    settingsPuts: Array<{ slug: string; config: { selectedNicheIds: string[] } }>;
    productsPuts: Array<{ slug: string; productIds: string[] }>;
    candidateCalls: Array<{ storeSlug: string; q?: string; cursor?: string; ids?: string[]; inStockOnly?: boolean }>;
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
const confirm = 'تأیید و ذخیره';
const undoBanner = '۱ کالا از فروشگاه حذف شد';
const extraInput = 'input[placeholder="جستجو در بقیه کالاها…"]';
const nicheInput = 'input[placeholder="جستجوی کالا در موضوع‌هایی که انتخاب کردی…"]';
const flowInput = 'input[aria-label="جست‌وجو در کالاهای آمادهٔ فروش"]';
const flowEmpty = 'کالایی با این جست‌وجو پیدا نشد.';

const waitForCatalog = async (page: Page) => {
  await waitText(page, smartwatch);
  await waitText(page, 'کالاهای موضوع‌های تو');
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

async function openExtras(page: Page) {
  await page.waitForFunction(() => [...document.querySelectorAll('button')]
    .some(button => button.innerText.includes('بقیه کالاها')));
  await page.evaluate(() => [...document.querySelectorAll('button')]
    .find(button => button.innerText.includes('بقیه کالاها'))?.click());
  await page.waitForSelector(extraInput, { visible: true });
}

// The three-step flow is the only add path; the old browse picker
// («افزودن کالا از پلتفرم») must not reappear in the catalog tab.
const assertNoBrowsePicker = async (page: Page) => {
  assert.equal(await page.$('section[aria-labelledby="seller-add-platform-product"]'), null);
  assert.equal(await page.$('#seller-picker-list'), null);
  const text = await page.evaluate(() => document.body.innerText);
  assert.ok(!text.includes('افزودن کالا از پلتفرم') && !text.includes('مرور کالاها'));
};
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

const searchExtras = (page: Page, query: string) => fillInput(page, extraInput, query);
// The extra showcase list displays the first ten matches. Search for the
// appended fixture products so assertions observe their actual showcase rows.
async function findHeadphoneInExtras(page: Page) {
  await openExtras(page);
  await searchExtras(page, headphone);
  await waitShowcaseRow(page, headphone);
}
async function removeHeadphone(page: Page) {
  await findHeadphoneInExtras(page);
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
const topicStock = async (page: Page) => page.$$eval('section[aria-labelledby="seller-niche-products"] h4',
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

test('items outside the chosen topics are still browsable past the first ten rows', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics&full-catalog', 390, async page => {
    await waitForCatalog(page);
    await openExtras(page);
    const rows = '#seller-extra-catalog button[aria-label^="تنظیم سود "]';
    assert.equal((await page.$$(rows)).length, 10);
    const more = '#seller-extra-catalog button[aria-label="نمایش کالاهای بیشتر"]';
    assert.ok(await page.$(more), 'the rest of the assortment must be reachable');
    await page.click(more);
    await page.waitForFunction(selector => document.querySelectorAll(selector).length > 10, {}, rows);
    await page.click(more);
    assert.equal((await page.$$(rows)).length, 24);
    assert.equal(await page.$(more), null);
    await searchExtras(page, 'کوهنوردی');
    assert.equal((await page.$$(rows)).length, 1);
    assert.deepEqual((await calls(page)).productsPuts, []);
  }));

test('category topics include descendants even with a separate product niche, without unrelated smartwatch matches', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=topics', 900, async page => {
    await waitForCatalog(page);
    assert.deepEqual(await topicStock(page), [], 'unmapped items must not all appear under watches');
    await clickText(page, 'دسته‌بندی‌ها');
    await page.click('button[aria-label="زیردسته‌های حیوانات خانگی"]');
    await page.click(topicButton('لوازم گربه'));
    await waitForSettings(page, 1);
    assert.deepEqual(await topicStock(page), ['غذای خشک گربه', 'ظرف آب گربه']);
    await openExtras(page);
    await searchExtras(page, 'گربه');
    assert.deepEqual(await page.$$eval('#seller-extra-catalog h4', els => els.filter(el => el.textContent?.includes('گربه'))), []);
    await searchExtras(page, 'کوهنوردی');
    await waitShowcaseRow(page, 'کولهٔ کوهنوردی');
    await fillInput(page, topicQuery, 'ظرف آب');
    const bowlOptions = 'button[aria-label="انتخاب موضوع ظرف آب"], button[aria-label="دیدن کالاهای ظرف آب"]';
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 2, {}, bowlOptions);
    const matches = await page.$$eval(bowlOptions, rows => rows.map(el => el.textContent));
    assert.ok(matches.some(match => match?.includes('حیوانات خانگی')) && matches.some(match => match?.includes('ورزش و سفر')));
  }));

test('an unavailable live taxonomy never exposes historical choices for saving and can be retried', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=live-taxonomy&fail-niches', 390, async page => {
    await waitText(page, 'کالاهای موضوع‌های تو');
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
    await waitText(page, 'ظرفیت موضوع‌های حسابت تکمیل شده');
    assert.equal(await page.$eval(topicButton('غذای گربه'), node => node.getAttribute('aria-pressed')), 'false');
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
    assert.deepEqual(await topicStock(page), ['ساعت فروشگاه نمونه']);
    assert.match(await page.$eval('#seller-niche-heading', node => node.textContent ?? ''), /۱ از ۱/);
    assert.deepEqual((await calls(page)).settingsPuts, []);
    await clickText(page, 'نمایش همهٔ کالاهای موضوع‌ها');
    assert.deepEqual(await topicStock(page), ['ساعت فروشگاه نمونه', 'مچ‌بند فروشگاه نمونه']);
    await fillInput(page, topicQuery, 'نمایشگر');
    await page.click(topicButton('نمایشگر'));
    await waitText(page, 'ظرفیت موضوع‌های حسابت تکمیل شده');
    assert.deepEqual((await calls(page)).settingsPuts, []);
  }));

test('a topic chosen from categories never offers bulk pricing for an unrelated niche', () =>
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
    assert.ok((await page.$eval(modal, dialog => dialog.textContent ?? '')).includes(audio));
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
    await waitText(page, 'ذخیره موضوع انجام نشد؛ دوباره تلاش کن');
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

test('DRP-32 absent product is absent from both showcase searches', () =>
  withCatalog('picker', async page => {
    await waitShowcaseRow(page, headphone, false);
    await fillInput(page, nicheInput, 'هدفون');
    await waitText(page, 'کالایی پیدا نشد');
    await openExtras(page);
    await waitShowcaseRow(page, headphone, false);
    await searchExtras(page, 'هدفون');
    await page.waitForFunction(() => [...document.querySelectorAll('p')]
      .filter(node => node.textContent === 'کالایی پیدا نشد').length === 2);
    await waitShowcaseRow(page, headphone, false);
  }));

test('a seller can search for and add a platform product through the flow while their assortment is loading', () =>
  visit('/?panel=seller&tab=catalog&seller&drp3132=pending-assortment', 390, async page => {
    await waitText(page, 'در حال دریافت قیمت‌های پایه…');
    await assertNoBrowsePicker(page);
    await openAddFlow(page);
    await searchFlow(page, 'اسپیکر');
    await toggleFlowProduct(page, speaker, true);
    await saveFlow(page);
    await waitFlowDone(page);
    assert.deepEqual((await calls(page)).productsPuts, [{ slug, productIds: [...showcaseIds, 'drp32-speaker'] }]);
  }));

test('the catalog offers one add path and the flow does not offer inactive candidates', () =>
  withCatalog('picker', async page => {
    await assertNoBrowsePicker(page);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('main button')]
      .filter(button => button.innerText.trim() === 'افزودن محصول').length), 1);
    await openAddFlow(page);
    await searchFlow(page, 'هدفون');
    await waitCandidateQuery(page, 'هدفون');
    await waitText(page, flowEmpty);
    assert.equal(await page.$(flowSwitch(headphone)), null);
    const { productsPuts, candidateCalls } = await calls(page);
    assert.deepEqual(productsPuts, []);
    assert.ok(candidateCalls.length > 0 && candidateCalls.every(call => call.inStockOnly === true),
      'the only add path asks the server for ready-to-sell candidates only');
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
    await waitText(page, 'ظرفیت موضوع‌های حسابت تکمیل شده');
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
    await openExtras(page);
    await searchExtras(page, speaker);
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

test('the flow offers in-stock candidates only, without a show-all escape', () =>
  withCatalog('paging', async page => {
    await openAddFlow(page);
    await page.waitForSelector(flowSwitch(speaker), { visible: true });
    assert.equal(await page.$(flowSwitch(watch)), null, 'out-of-stock candidate is not offered');
    assert.equal(await page.$(flowSwitch(headphone)), null, 'inactive candidate is not offered');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('button')]
      .some(button => button.innerText.trim() === 'دیدن کالاهای بیشتر')), false);
    assert.deepEqual((await calls(page)).candidateCalls.map(({ q, cursor, inStockOnly }) => [q, cursor ?? null, inStockOnly]),
      [['', null, true]]);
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
    await searchExtras(page, speaker);
    await waitShowcaseRow(page, speaker);
    assert.deepEqual((await calls(page)).productsPuts.at(-1),
      { slug, productIds: [...showcaseIds, 'drp32-speaker', 'drp32-headphone'] });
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

test('a failed catalog PUT preserves the removal draft for retry', () =>
  withCatalog('picker', async page => {
    await toggleShowcaseOff(page, showcaseProduct);
    await page.evaluate(() => { (window as FixtureWindow).batch8Fixture.failNextProductsPut = true; });
    await confirmDraft(page);
    await waitText(page, 'ذخیره کالاها انجام نشد؛ دوباره تلاش کن');
    await waitShowcaseSwitch(page, showcaseProduct, false);
    await confirmDraft(page);
    await waitForNoConfirm(page);
    await waitText(page, undoBanner);
    assert.deepEqual((await calls(page)).productsPuts, [
      { slug, productIds: showcaseIds.slice(1) },
      { slug, productIds: showcaseIds.slice(1) },
    ]);
  }));

test('DRP-32 cancel resets an unsaved removal without a PUT', () =>
  withCatalog('undo', async page => {
    await findHeadphoneInExtras(page);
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
  withCatalog('picker', async page => {
    await page.evaluate(title => {
      (window as FixtureWindow).batch8Fixture.failNextProductsPut = true;
      const originalFetch = window.fetch;
      window.fetch = (input, init) => String(input).includes('/seller/search-insight')
        ? Promise.resolve(Response.json({ topSearches: [], unmetCatalog: [], unmetInStore: [{
          term: 'هدفون', searches: 3, zeroResultSearches: 3, catalogMatches: [{ productId: 'drp32-headphone', title }],
        }] })) : originalFetch(input, init);
    }, headphone);
    await page.$eval('aside a[data-section="search-insight"]', link => (link as HTMLElement).click());
    const add = `button[aria-label="افزودن ${headphone} به فروشگاه"]`;
    await page.waitForSelector(add, { visible: true });
    await page.click(add);
    await page.waitForFunction(() => document.querySelector('main [role="alert"]')?.textContent?.includes('افزودن کالا انجام نشد'), { timeout: 4000 });
    await page.click(add);
    await waitText(page, 'در فروشگاه');
    const { productsPuts } = await calls(page);
    assert.deepEqual(productsPuts, [1, 2].map(() => ({ slug, productIds: [...showcaseIds, 'drp32-headphone'] })));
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
