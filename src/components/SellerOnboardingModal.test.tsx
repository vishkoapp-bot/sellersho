import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();
for (const scenario of ['invitation', 'unauthorized', 'store_slug_taken', 'store_plan_limit', 'refresh-failure', 'contract-stale', 'contract-unavailable']) {
  const invited = scenario === 'invitation';
  const createsStore = invited || scenario === 'refresh-failure' || scenario.startsWith('contract-');
  test(`seller wizard resumes after login and handles ${scenario}`, async () => {
    const contractCase = scenario === 'contract-stale' ? '&seller-contract-change' : scenario === 'contract-unavailable' ? '&seller-contract-unavailable' : '';
    let recipientRoute = '/?holdInitialProfile' + contractCase;
    if (invited) {
      await visit('/?panel=seller&tab=referral&seller', 390, async page => {
        const invite = await page.waitForSelector('#seller-referral-link', { visible: true });
        assert.ok(invite);
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText: sessionStorage.setItem.bind(sessionStorage, 'fixture-copied-invite'),
          } });
        });
        await clickText(page, 'کپی لینک', 'main button');
        await waitText(page, 'لینک دعوت کپی شد.');
        const copiedInvite = await page.evaluate(() => sessionStorage.getItem('fixture-copied-invite'));
        assert.equal(copiedInvite, await invite.evaluate(input => (input as HTMLInputElement).value));
        const url = new URL(copiedInvite!);
        assert.equal(url.pathname, '/become-seller');
        assert.equal(url.searchParams.get('invite'), 'DRUP-7D309C21');
        url.searchParams.set('holdInitialProfile', '');
        recipientRoute = url.pathname + url.search;
      });
    }
    await visit(recipientRoute, 390, async page => {
      if (!invited) await page.locator('footer a[href="/become-seller"]').click();
      await clickText(page, 'ساخت فروشگاه');
      await waitText(page, 'برای افتتاح فروشگاه ابتدا وارد حساب کاربری شوید');
      assert.equal(await page.$('input[placeholder="my-store"]'), null);
      assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 0);
      await fillInput(page, 'input[type="tel"][placeholder="۰۹۱۲۳۴۵۶۷۸۹"]', '09120000000');
      await clickText(page, 'دریافت کد تأیید');
      await page.waitForSelector('input[maxlength="4"]');
      await fillInput(page, 'input[maxlength="4"]', '1234');
      await clickText(page, 'تأیید و ورود');
      try {
        // The form can briefly mount while OTP profile revalidation is still
        // pending. Finishing it changes the private provider keys and remounts
        // the store subtree. Interact only after the verified scope is mounted.
        await page.waitForFunction(() => (window as any).batch8Fixture.initialProfilePending());
        await page.evaluate(() => (window as any).batch8Fixture.finishInitialProfile());
        await page.waitForFunction(() => {
          const snapshot = (window as any).batch8Fixture.state?.();
          return snapshot?.userId === 'fixture-user' && snapshot.isSessionReady;
        }, { timeout: 5000 });
        await page.waitForSelector('input[placeholder="my-store"]', { visible: true, timeout: 5000 });
      } catch {
        const result = await page.evaluate(() => ({
          view: (window as any).batch8Fixture.state().view,
          verified: (window as any).batch8Fixture.verifications,
          auth: (window as any).batch8Fixture.state?.(),
          notices: document.querySelector('.fixed.top-4')?.textContent,
          headings: [...document.querySelectorAll('h1, h3, [role="status"]')].map(node => node.textContent?.trim()).slice(-8),
          inputs: [...document.querySelectorAll('input')].map(node => node.placeholder),
        }));
        assert.fail(JSON.stringify(result));
      }
      assert.equal(new URL(page.url()).pathname, '/become-seller');
      assert.equal(await page.evaluate(() => (window as any).batch8Fixture.state().view), 'dropshipper_landing');
      await fillInput(page, 'input[placeholder^="مثلاً"]', 'فروشگاه نمونه');
      await fillInput(page, 'input[placeholder="my-store"]', 'batch-eight-store');
      await fillInput(page, 'input[placeholder="نام و نام خانوادگی"]', 'مدیر نمونه');
      const nextStep = () => page.locator('::-p-text(مرحله بعدی)').click();
      await waitText(page, 'مرحله ۱ از ۲');
      await nextStep();
      await waitText(page, 'مرحله ۲ از ۲');
      await waitText(page, 'SIG-DRP-');
      if (scenario === 'contract-unavailable') {
        assert.equal(await page.$eval('[role="dialog"] input[type="checkbox"]', input => (input as HTMLInputElement).disabled), true);
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 0);
        await page.evaluate(() => { (window as any).batch8Fixture.sellerContractUnavailable = false; });
        await clickText(page, 'دریافت متن قرارداد', '[role="dialog"] button');
        await waitText(page, 'متن اولیه قرارداد ویترین');
      }
      const signature = () => page.$eval('body', node => node.innerText.match(/SIG-DRP-\d{4}/)?.[0]);
      const code = await signature();
      assert.ok(code);
      await page.locator('::-p-text(متن کامل قرارداد همکاری تجاری دراپ‌شیپینگ را مطالعه نموده)').click();
      await page.waitForSelector('label > input[type="checkbox"]:checked', { visible: true });
      assert.equal(await signature(), code);
      await page.evaluate(value => {
        const fixture = (window as any).batch8Fixture;
        if (value === 'refresh-failure') fixture.failRefreshAfterRegistration = true;
        else if (value === 'contract-stale') fixture.activeSellerContractVersion = 3;
        else if (value !== 'invitation' && value !== 'contract-unavailable') fixture.rejectRegistration = value === 'unauthorized' ? true : value;
      }, scenario);
      await page.evaluate(() => {
        const button = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
          .find(item => item.innerText.trim() === 'امضای دیجیتال و افتتاح فروشگاه');
        button?.click();
        button?.click();
      });
      if (scenario === 'unauthorized') await waitText(page, 'برای افتتاح فروشگاه ابتدا وارد شوید');
      if (scenario === 'store_plan_limit') {
        await waitText(page, 'به سقف تعداد فروشگاه در طرح فعلی رسیده‌اید');
        await waitText(page, 'مرحله ۲ از ۲');
      }
      if (scenario === 'store_slug_taken') {
        await waitText(page, 'این نامک فروشگاه قبلاً گرفته شده است');
        await page.waitForSelector('#onboarding-store-slug', { visible: true });
        assert.equal(await page.$eval('#onboarding-store-slug', input => (input as HTMLInputElement).value), 'batch-eight-store');
      }
      if (scenario === 'contract-stale') {
        await waitText(page, 'متن تازه قرارداد ویترین');
        const approval = '[role="dialog"] input[type="checkbox"]';
        assert.equal(await page.$eval(approval, input => (input as HTMLInputElement).checked), false);
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrationRequest?.acceptedContractVersion), 2);
        await page.locator(approval).click();
        await page.locator('::-p-text(امضای دیجیتال و افتتاح فروشگاه)').click();
      }
      if (scenario === 'refresh-failure') {
        await waitText(page, 'فروشگاه ثبت شده است.');
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 1);
        await clickText(page, 'بررسی دوبارهٔ دسترسی پنل');
      }
      if (createsStore) {
        await waitText(page, 'اولین کالاهایت را انتخاب و ذخیره کن.');
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.state().view), 'seller_dashboard');
        assert.equal(await page.$('[aria-labelledby="seller-onboarding-title"]'), null);
        assert.equal(await page.$$eval('[aria-label="کپی نشانی فروشگاه"]', buttons => buttons.length), 1);
      }
      if (scenario === 'contract-stale') {
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrationRequest?.acceptedContractVersion), 3);
      }
      const content = await page.$eval('body', element => element.innerText);
      assert.doesNotMatch(content, /Unauthorized|\{"error"/);
      if (createsStore) {
        assert.equal((content.match(/اولین کالاهایت را انتخاب و ذخیره کن/g) ?? []).length, 1);
        const ids = await page.evaluate(() => (window as any).batch8Fixture.state().stores as string[]);
        assert.equal(ids.filter(id => id === 'fixture-store').length, 1);
        assert.equal(ids.some(id => /^store-\d+$/.test(id)), false);
      }
      assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), scenario === 'contract-stale' ? 2 : 1);
      const referral = await page.evaluate(() => ({
        submitted: (window as any).batch8Fixture.registrationRequest?.referralCode ?? null,
        shopperStore: localStorage.getItem('sellershow_referral_store'),
      }));
      assert.deepEqual(referral, { submitted: invited ? 'DRUP-7D309C21' : null, shopperStore: null });
    });
  });
}
