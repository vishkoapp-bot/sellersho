import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser({ inlineVazirmatn: true });
const editor = '/?panel=seller&tab=template&seller&template=modern&appearance-fixture&template-links';
const slideSelector = 'select[aria-label="مقصد اسلاید"]';
const bannerSelector = 'select[aria-label="مقصد بنر"]';
const intervalSelector = 'select[aria-label="پخش خودکار اسلایدها"]';

test('mobile editor publishes only explicitly and preserves an independent destination for each surface', () =>
  visit(editor, 360, async page => {
    const iframe = await page.waitForSelector('main iframe');
    const frame = await iframe?.contentFrame();
    assert.ok(frame);
    await frame.waitForSelector('#hero');
    await page.$eval('button[aria-label="ویرایش بنر اصلی"]', button => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.click('button[aria-label="ویرایش بنر اصلی"]');
    await waitText(page, 'پیش‌نمایش این تغییر در شبیه‌ساز همین صفحه نمایش داده می‌شود.');
    await page.waitForSelector(slideSelector + ' option[value="product:batch8-product-15"]');
    assert.deepEqual(await page.$$eval(intervalSelector + ' option', nodes => nodes.map(node => node.getAttribute('value'))), ['0', '1', '2', '3', '5']);
    assert.deepEqual(await page.$$eval(slideSelector, nodes => nodes.map(node => (node as HTMLSelectElement).value)), ['product:batch8-product-0', '']);
    const secondSlide = (await page.$$(slideSelector))[1];
    await secondSlide.select('product:batch8-product-4');
    await frame.waitForSelector('#hero a[href$="/product/batch8-product-4"]');
    await page.select(slideSelector, 'category:mobile');
    await page.select('select[aria-label="مقصد دکمه"]', 'product:batch8-product-3');
    await frame.waitForSelector('#hero a[href$="#category:mobile"]');
    await frame.waitForSelector('#hero a[href$="/product/batch8-product-3"]');
    await page.select(intervalSelector, '1');
    await clickText(page, 'دیدن پیش‌نمایش');
    await waitText(page, 'بازگشت به ویرایش');
    // The accessible slider pauses under the pointer. Leave the iframe before testing autoplay.
    await page.mouse.move(1, 1);
    await page.waitForFunction(() => document.querySelector('iframe')?.contentDocument?.querySelector('#hero h1')?.textContent === 'اسلاید دوم', { polling: 100, timeout: 6000 });
    await page.select(intervalSelector, '0');
    await frame.waitForSelector('#hero button[aria-label="توقف پخش خودکار"]', { hidden: true });
    await clickText(page, 'بازگشت به ویرایش');
    await page.select(intervalSelector, '5');
    await page.$eval('button[aria-label="ویرایش بنرها"]', button => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.click('button[aria-label="ویرایش بنرها"]');
    await page.select(bannerSelector, 'product:batch8-product-2');
    await frame.waitForSelector('#banners a[href$="/product/batch8-product-2"]');
    await page.$eval('button[aria-label="ویرایش نوار اطلاع‌رسانی"]', button => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.click('button[aria-label="ویرایش نوار اطلاع‌رسانی"]');
    await page.select('select[aria-label="مقصد اطلاع‌رسانی"]', '#about');
    const announcement = page.locator('::-p-aria([name="متن اطلاع‌رسانی"][role="textbox"])');
    await announcement.fill('https://outside.invalid');
    await waitText(page, 'پیوند، اطلاعات تماس و کد در متن مجاز نیست.');
    const isPublishDisabled = () => page.$$eval('button', buttons =>
      buttons.find(button => button.textContent?.trim() === 'ذخیره و انتشار')?.disabled);
    assert.equal(await isPublishDisabled(), true);
    assert.equal(await frame.$('[data-testid="store-announcement"]'), null);
    await page.$eval('button[aria-label="بستن ویرایش نوار اطلاع‌رسانی"]', button => (button as HTMLButtonElement).click());
    await clickText(page, 'اصلاح «نوار اطلاع‌رسانی»');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-invalid') === 'true');
    await announcement.fill('پیام فوری آزمایشی');
    await frame.waitForSelector('[data-testid="store-announcement"] a[href$="#about"]');
    assert.equal(await isPublishDisabled(), false);
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.publishedAppearance), undefined);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    await clickText(page, 'ذخیره و انتشار');
    await waitText(page, 'ظاهر فروشگاه منتشر شد.');
    const config = await page.evaluate(() => (window as any).batch8Fixture.publishedAppearance.templateConfig);
    assert.equal(config.custom.announcementLink, '#about');
    assert.equal(config.custom.heroCtaLink, 'product:batch8-product-3');
    assert.equal(config.custom.heroAutoplay, true);
    assert.equal(config.custom.heroIntervalSeconds, 5);
    assert.deepEqual(config.custom.heroSlides.map((item: any) => item.link), ['category:mobile', 'product:batch8-product-4']);
    assert.deepEqual(config.custom.banners.map((item: any) => item.link).slice(0, 3), ['product:batch8-product-2', 'product:batch8-product-15', '']);
    assert.doesNotMatch(JSON.stringify(config), /other\.invalid|contactInstagram|aboutText|trustItems|faqItems|"testimonials":/);
  }));

test('desktop edits preview an uploaded logo at both device sizes before a single explicit publication', () =>
  visit(editor, 1440, async page => {
    const iframe = await page.waitForSelector('main iframe');
    const frame = await iframe?.contentFrame();
    assert.ok(frame);
    const logo = 'header .fashion-wordmark img[src="/static/uploads/stores/fixture-upload.webp"]';
    await frame.waitForSelector(logo);
    await page.click('button[aria-label="حذف لوگوی فروشگاه"]');
    await frame.waitForSelector(logo, { hidden: true });
    const imageInput = await page.$('input[type="file"][aria-label="لوگوی فروشگاه"]');
    assert.ok(imageInput);
    await imageInput.uploadFile('public/templates/fashion/hero.webp');
    await frame.waitForSelector(logo);
    await waitText(page, 'پیش‌نویس منتشر نشده است');
    await clickText(page, 'دسکتاپ');
    await page.waitForFunction(() => document.querySelector('iframe')?.contentWindow?.innerWidth === 1280);
    await page.waitForFunction(selector => (document.querySelector('iframe')?.contentDocument?.querySelector<HTMLImageElement>(selector)?.naturalWidth ?? 0) > 0, {}, logo);
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.publishedAppearance), undefined);
    await clickText(page, 'موبایل');
    await page.waitForFunction(() => (document.querySelector('iframe')?.contentWindow?.innerWidth ?? 999) < 420);
    await frame.waitForSelector(logo);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1440);
    await clickText(page, 'ذخیره و انتشار');
    await waitText(page, 'ظاهر فروشگاه منتشر شد.');
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.publishedAppearance.templateConfig.custom.logo), '/static/uploads/stores/fixture-upload.webp');
  }));

test('removing the uploaded hero restores the Modern default without publishing or writing contact fields', () =>
  visit('/?panel=seller&tab=template&seller&template=modern&appearance-fixture&store-contact', 390, async page => {
    await page.waitForSelector('button[aria-label="ویرایش بنر اصلی"]');
    await page.$eval('button[aria-label="ویرایش بنر اصلی"]', button => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.click('button[aria-label="ویرایش بنر اصلی"]');
    const imageInput = await page.$('input[type="file"][aria-label="تصویر بنر اصلی"]');
    assert.ok(imageInput);
    assert.equal(await page.$('input[type="url"], input[type="tel"]'), null);
    await imageInput.uploadFile('public/templates/fashion/hero.webp');
    const image = 'img[alt="پیش‌نمایش تصویر بنر اصلی"]';
    await page.waitForSelector(image + '[src="/static/uploads/stores/fixture-upload.webp"]');
    assert.equal(await page.$eval(image, node => node.getAttribute('src')), '/static/uploads/stores/fixture-upload.webp');
    await waitText(page, 'تغییر تصویر');
    await page.click('button[aria-label="حذف تصویر بنر اصلی"]');
    await page.waitForSelector(image + '[src="/templates/modern/hero.webp"]');
    assert.equal(await page.$('button[aria-label="حذف تصویر بنر اصلی"]'), null);
    for (const section of ['نوار اعتماد', 'نظرات مشتریان', 'پرسش‌های متداول', 'درباره فروشگاه']) {
      const selector = 'button[aria-label="ویرایش ' + section + '"]';
      await page.$eval(selector, button => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.click(selector);
      await page.waitForSelector('button[aria-label="بستن ویرایش ' + section + '"]');
      assert.equal(await page.$eval('button[aria-label="بستن ویرایش ' + section + '"]', button =>
        button.parentElement?.parentElement?.querySelectorAll('input[type="url"],input[type="tel"],textarea,select').length), 0);
      assert.equal(await page.$eval('button[aria-label="بستن ویرایش ' + section + '"]', button =>
        button.parentElement?.parentElement?.querySelectorAll('input[type="text"]').length), section === 'نوار اعتماد' ? 0 : section === 'درباره فروشگاه' ? 2 : 1);
    }
    assert.doesNotMatch(await page.$eval('main', node => node.innerText), /اینستاگرام فروشگاه|شماره تماس فروشگاه|نشانی تصویر/);
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.publishedAppearance), undefined);
  }));

for (const [theme, first, second] of [['modern','glasses','travel'],['tech','headset','keyboard']])
test(theme + ' editor restores mobile and both promotion images in preview and published config', () =>
  visit('/?panel=seller&tab=template&seller&template='+theme+'&appearance-fixture',1440,async page => {
    const frame = await (await page.waitForSelector('main iframe'))?.contentFrame();
    assert.ok(frame);
    for (const id of ['hero','banners']) {
      await page.$eval('#seller-template-section-'+id+' button[aria-label^="ویرایش"]', b => (b as HTMLButtonElement).click());
    }
    if (theme === 'tech') {
      await frame.waitForSelector('main[data-storefront-theme="tpl-tech-1"]');
      await page.$eval('#seller-template-section-about button[aria-label^="ویرایش"]', b => (b as HTMLButtonElement).click());
      for (const [label,asset] of [['تصویر بنر اصلی','hero'],['تصویر معرفی فروشگاه','about'],['تصویر ورود به حساب','login']]) {
        const input = await page.$('input[type=file][aria-label="'+label+'"]');
        assert.ok(input);
        await (await input.toElement('input')).uploadFile('public/templates/fashion/hero.webp');
        const remove = 'button[aria-label="حذف '+label+'"]';
        await page.waitForSelector(remove);
        await page.$eval(remove, b => (b as HTMLButtonElement).click());
        await page.waitForSelector('img[alt="پیش‌نمایش '+label+'"][src="/templates/tech/'+asset+'.webp"]');
      }
    }
    for (const [slot,name] of ['mobile',first,second].entries()) {
      const label = slot ? 'تصویر بنر تبلیغاتی' : 'تصویر موبایل بنر اصلی';
      const fields = await page.$$('input[type=file][aria-label="'+label+'"]');
      const input = await fields[slot === 2 ? 1 : 0].toElement('input');
      await input.uploadFile('public/templates/fashion/hero.webp');
      const remove = 'button[aria-label="حذف '+label+'"]';
      await page.waitForSelector(remove);
      await page.$eval(remove, b => (b as HTMLButtonElement).click());
      const path = '/templates/'+theme+'/'+name+'.webp';
      await frame.waitForSelector(slot ? '#banners img[src="'+path+'"]' : '#hero source[srcset="'+path+'"]');
    }
    await clickText(page,'ذخیره و انتشار');
    await waitText(page,'ظاهر فروشگاه منتشر شد.');
    const custom = await page.evaluate(() => (window as any).batch8Fixture.publishedAppearance.templateConfig.custom);
    if (theme === 'tech') {
      assert.deepEqual([custom.heroImage,custom.storyPhoto,custom.loginPhoto],['hero','about','login'].map(id => '/templates/tech/'+id+'.webp'));
    }
    assert.equal(custom.heroMobileImage,'/templates/'+theme+'/mobile.webp');
    assert.deepEqual(custom.banners.map((b:{image:string})=>b.image),[first,second].map(id => '/templates/'+theme+'/'+id+'.webp'));
  }));
