import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, clickText, fillInput, waitText } from '../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

test('an unavailable seller contract leads to the separate guide without sending OTP or sharing the store draft', () =>
  visit('/become-seller?campaign-signup&holdInitialProfile&seller-contract-invalid&utm_source=fixture#start', 360, async page => {
    await fillInput(page, '[role="dialog"] input[name="mobile"]', '09120000000');
    await page.click('[role="dialog"] form:has(input[name="mobile"]) button[type="submit"]');
    await fillInput(page, 'input[maxlength="4"]', '1234');
    await page.click('[role="dialog"] form:has(input[name="one-time-code"]) button[type="submit"]');
    await page.waitForFunction(() => (window as any).batch8Fixture.initialProfilePending());
    await page.evaluate(() => (window as any).batch8Fixture.finishInitialProfile());
    await fillInput(page, '#onboarding-store-name', 'فروشگاه شخصی');
    await fillInput(page, '#onboarding-store-slug', 'my-private-store');
    await clickText(page, 'مرحله بعدی', '[role="dialog"] button');
    await waitText(page, 'مرحله ۲ از ۲');
    const button = '[role="dialog"] button[aria-controls="guide-request"]';
    await page.waitForSelector(button, { visible: true, timeout: 5000 });
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      (window as any).guideActions = [];
      window.fetch = async (input, options) => {
        const path = new URL(String(input), location.href).pathname;
        if (options?.method === 'POST' && /otp|register|leads/.test(path)) (window as any).guideActions.push(path);
        return original(input, options);
      };
    });
    await page.focus(button);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'guide-request' && !document.querySelector('[aria-labelledby="seller-onboarding-title"]'));
    assert.equal(new URL(page.url()).hash, '#guide-request');
    assert.equal(new URL(page.url()).searchParams.get('utm_source'), 'fixture');
    assert.deepEqual(await page.evaluate(() => (window as any).guideActions), []);
    assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 0);
    assert.equal(await page.$eval('#guide-request', section => {
      const bounds = section.getBoundingClientRect();
      const fields = [...section.querySelectorAll<HTMLInputElement>('input[type="tel"], input[type="text"], input[type="checkbox"]')];
      return bounds.top < innerHeight && bounds.bottom > 0 && fields.length > 0 &&
        fields.every(field => field.type === 'checkbox' ? !field.checked : !field.value);
    }), true);
  }));

for (const scenario of ['invitation', 'unauthorized', 'store_slug_taken', 'store_plan_limit', 'refresh-failure', 'contract-stale', 'contract-unavailable', 'contract-invalid', 'contract-withdrawn', 'owned-store-retry', 'owned-store-denied']) {
  const invited = scenario === 'invitation';
  const createsStore = scenario.startsWith('owned-store-') || invited || scenario === 'refresh-failure' || scenario.startsWith('contract-');
  test(`seller wizard resumes after login and handles ${scenario}`, async () => {
    const contractCase = scenario === 'contract-stale' ? '&seller-contract-change' : scenario === 'contract-unavailable' ? '&seller-contract-unavailable'
      : scenario === 'contract-invalid' ? '&seller-contract-invalid' : '';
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
      await page.locator('.partner-actions .partner-cta[data-action="hero"]').click();
      const noContract = scenario === 'contract-unavailable' || scenario === 'contract-invalid';
      await waitText(page, noContract ? 'ساخت فروشگاه جدید تا تأیید قرارداد فعال نیست' : 'برای ساخت فروشگاهت شماره موبایلت رو وارد کن');
      if (noContract) {
        const dialog = await page.$eval('[role="dialog"]', el => (el as HTMLElement).innerText);
        assert.match(dialog, /ورود به پنل فروشنده/);
        assert.match(dialog, /دریافت راهنمای شروع فروش/);
        assert.doesNotMatch(dialog, /برای ساخت فروشگاهت شماره موبایلت رو وارد کن/);
      }
      assert.equal(await page.$('input[placeholder="my-store"]'), null);
      assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 0);
      await fillInput(page, '[role="dialog"] input[name="mobile"]', '09120000000');
      await page.click('[role="dialog"] form:has(input[name="mobile"]) button[type="submit"]');
      await page.waitForSelector('input[maxlength="4"]');
      await fillInput(page, 'input[maxlength="4"]', '1234');
      await page.click('[role="dialog"] form:has(input[name="one-time-code"]) button[type="submit"]');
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
      await fillInput(page, '#onboarding-store-name', 'فروشگاه نمونه');
      await fillInput(page, '#onboarding-store-slug', 'batch-eight-store');
      await fillInput(page, '#onboarding-owner-name', 'مدیر نمونه');
      const nextStep = () => page.locator('::-p-text(مرحله بعدی)').click();
      await waitText(page, 'مرحله ۱ از ۲');
      await nextStep();
      await waitText(page, 'مرحله ۲ از ۲');
      await waitText(page, 'SIG-DRP-');
      if (noContract) {
        assert.equal(await page.$('[role="dialog"] [aria-label="متن قرارداد"]'), null);
        assert.equal(await page.$eval('[role="dialog"]', dialog => [...dialog.querySelectorAll('*')].some(node => node.textContent?.trim() === 'test')), false);
        assert.equal(await page.$eval('[role="dialog"] input[type="checkbox"]', input => (input as HTMLInputElement).disabled), true);
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 0);
        await page.evaluate(() => {
          Object.assign((window as any).batch8Fixture, { sellerContractUnavailable: false, sellerContractInvalid: false });
        });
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
        if (value.startsWith('owned-store-')) fixture.ownerReadFailureStatus = value === 'owned-store-denied' ? 403 : 0;
        else if (value === 'refresh-failure') fixture.failRefreshAfterRegistration = true;
        else if (value === 'contract-stale') fixture.activeSellerContractVersion = 3;
        else if (value === 'contract-withdrawn') {
          fixture.sellerContractUnpublished = true;
          const fetchFixture = window.fetch.bind(window);
          window.fetch = async (input, init) => {
            const response = await fetchFixture(input, init);
            if (response.status === 409 && init?.method === 'POST' && String(input).endsWith('/stores/register')) {
              await new Promise<void>(resolve => { fixture.releaseWithdrawal = resolve; });
            }
            return response;
          };
        } else if (value !== 'invitation' && !value.startsWith('contract-')) fixture.rejectRegistration = value === 'unauthorized' ? true : value;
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
      if (scenario === 'contract-withdrawn') {
        const approval = '[role="dialog"] input[type="checkbox"]';
        // Submitting also disables the control. Only the withdrawal response
        // invalidates consent and replaces the previously displayed terms.
        await page.waitForFunction(() => !!(window as any).batch8Fixture.releaseWithdrawal, { timeout: 5000 });
        await page.waitForSelector(approval + ':disabled');
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), 1);
        await page.evaluate(() => (window as any).batch8Fixture.releaseWithdrawal());
        await waitText(page, 'متن تأییدشدهٔ قرارداد فعلاً در دسترس نیست');
        assert.equal(await page.$('[role="dialog"] [aria-label="متن قرارداد"]'), null);
        assert.equal(await page.$eval(approval, input => (input as HTMLInputElement).disabled), true);
        assert.equal(await page.$eval(approval, input => (input as HTMLInputElement).checked), false);
        await page.evaluate(() => { (window as any).batch8Fixture.sellerContractUnpublished = false; });
        await clickText(page, 'دریافت متن قرارداد', '[role="dialog"] button');
        await page.waitForSelector(approval + ':enabled');
        assert.equal(await page.$eval(approval, input => (input as HTMLInputElement).checked), false);
        await page.click(approval);
        await page.locator('::-p-text(امضای دیجیتال و افتتاح فروشگاه)').click();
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
        if (scenario === 'owned-store-denied') {
          await waitText(page, 'دسترسی به فروشگاه تأیید نشد');
          const result = await page.evaluate(() => {
            const { registrations, ownerReads } = (window as any).batch8Fixture;
            return { registrations, ownerReads, panel: !!document.querySelector('[aria-label="قدم‌های افزودن محصول"]') };
          });
          assert.deepEqual(result, { registrations:1, ownerReads:2, panel:false });
          return;
        }
        if (scenario === 'owned-store-retry') {
          await page.waitForFunction(() => document.body.innerText.includes('قدم‌های افزودن محصول') || document.querySelector('[aria-label="قدم‌های افزودن محصول"]') ||
            document.body.innerText.includes('بارگذاری فروشگاه انجام نشد'));
          assert.equal(await page.evaluate(()=>document.body.innerText.includes('بارگذاری فروشگاه انجام نشد')),false);
          assert.equal(await page.evaluate(()=>(window as any).batch8Fixture.ownerReadFailures),1);
        }
        await page.waitForSelector('[aria-label="قدم‌های افزودن محصول"]', { visible: true });
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.state().view), 'seller_dashboard');
        assert.equal(await page.$('[aria-labelledby="seller-onboarding-title"]'), null);
        assert.equal(await page.$$eval('[aria-label="قدم‌های افزودن محصول"]', lists => lists.length), 1);
      }
      if (scenario === 'contract-stale') {
        assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrationRequest?.acceptedContractVersion), 3);
      }
      const content = await page.$eval('body', element => element.innerText);
      assert.doesNotMatch(content, /Unauthorized|\{"error"/);
      if (createsStore) {
        assert.equal((content.match(/افزودن محصول/g) ?? []).length >= 1, true);
        const ids = await page.evaluate(() => (window as any).batch8Fixture.state().stores as string[]);
        assert.equal(ids.filter(id => id === 'fixture-store').length, 1);
        assert.equal(ids.some(id => /^store-\d+$/.test(id)), false);
      }
      assert.equal(await page.evaluate(() => (window as any).batch8Fixture.registrations), scenario === 'contract-stale' || scenario === 'contract-withdrawn' ? 2 : 1);
      const referral = await page.evaluate(() => ({
        submitted: (window as any).batch8Fixture.registrationRequest?.referralCode ?? null,
        shopperStore: localStorage.getItem('sellershow_referral_store'),
      }));
      assert.deepEqual(referral, { submitted: invited ? 'DRUP-7D309C21' : null, shopperStore: null });
    });
  });
}
