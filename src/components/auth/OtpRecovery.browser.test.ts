import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

for (const [panel, reason] of [
  ['admin', 'این شماره مجوز ورود به پنل مدیریت را ندارد'],
  ['warehouse', 'این شماره مجوز ورود به پنل انبار را ندارد'],
  ['supplier', 'این شماره مجوز پنل تأمین‌کننده را ندارد'],
]) {
  test(`an OTP consumed without ${panel} access returns to an editable phone`, () =>
    visit('/' + panel + '?access-fixture-role=customer&access-fixture-caps=customer&access-fixture-otp', 360, async page => {
      const field = 'form input[type="tel"]';
      await fillInput(page, field, '۰۹۱۲۰۰۰۰۰۰۰');
      await page.click('form button[type="submit"]');
      const code = 'input[autocomplete="one-time-code"]';
      await fillInput(page, code, '۱۲۳۴');
      await page.click('form:has(' + code + ') button[type="submit"]');
      await waitText(page, reason);
      assert.ok(!await page.$(code));
      assert.ok(await page.$(field + ':enabled:not([readonly])'));
      assert.ok(!await page.$('[data-panel-workspace], #warehouse-main, #admin-main'));
    }));
}

test('a disconnected device can retry immediately without seeing a phantom OTP', () =>
  visit('/supplier?fixture-otp-wire', 390, async page => {
    await fillInput(page, '#supplier-sign-in-mobile', '۰۹۱۲۰۰۰۰۰۰۰');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      const base = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        if (!String(input).endsWith('/auth/otp/send')) return base(input, init);
        if (!navigator.onLine) throw new TypeError('Fixture offline');
        return Response.json({ success: true, delivery: 'sent', expiresIn: 120 });
      };
    });
    const button = 'form:has(#supplier-sign-in-mobile) button[type="submit"]';
    await page.click(button);
    await page.waitForSelector('#login-error, #supplier-sign-in-otp');
    assert.ok(!await page.$('#supplier-sign-in-otp'));
    await waitText(page, 'اتصال اینترنت');
    await page.evaluate(() => Reflect.deleteProperty(navigator, 'onLine'));
    await page.click(button);
    await page.waitForSelector('#supplier-sign-in-otp:enabled', { timeout: 5000 });
  }));

const roles = [
  ['/account?fixture-otp-wire', '[role="dialog"] input[type="tel"]'],
  ['/admin?fixture-otp-wire', 'input[type="tel"]'],
  ['/warehouse?warehouse-otp&fixture-otp-wire', '#warehouse-mobile'],
  ['/supplier?fixture-otp-wire', '#supplier-sign-in-mobile'],
  ['/seller?campaign-signup&seller&access-fixture-otp&fixture-otp-wire', '#seller-sign-in-mobile'],
  ['/become-seller?campaign-signup&fixture-otp-wire#start', '[role="dialog"] input[type="tel"]'],
];

for (const [url, phone] of roles) {
  test(`OTP cooldown, backgrounding and retry on ${url.split('?')[0]}`, () =>
    visit(url, 360, async page => {
      await page.waitForSelector(phone, { visible: true });
      await page.evaluate(() => {
        const base = window.fetch.bind(window);
        const phones: string[] = [];
        Object.assign(window, { phones });
        window.fetch = async (input, init) => {
          if (!String(input).endsWith('/auth/otp/send')) return base(input, init);
          phones.push(JSON.parse(String(init?.body)).mobile);
          if (phones.length === 1) return Response.json({ code: 'otp_resend_cooldown', expiresIn: 101, resendAfter: 20 }, { status: 429 });
          if (phones.length === 2) return Response.json({ code: 'otp_delivery_failed', error: 'ارسال پیامک انجام نشد.' }, { status: 502 });
          return Response.json({ success: true, expiresIn: 120, delivery: 'sent' });
        };
      });
      const advance = (seconds: number) => page.evaluate(s => {
        const now = Date.now;
        Date.now = () => now() + s * 1000;
        document.dispatchEvent(new Event('visibilitychange'));
      }, seconds);
      const requests = () => page.evaluate(() => (window as any).phones);
      const input = 'input[autocomplete="one-time-code"]';
      const resend = 'button[aria-label="ارسال مجدد کد"]';
      await fillInput(page, phone, '۰۹۱۲۰۰۰۰۰۰۰');
      // The campaign also has a guide request with a phone field. Only
      // submit the login form that owns the field filled above.
      const loginForm = phone.startsWith('[role="dialog"]')
        ? '[role="dialog"] form:has(input[type="tel"])'
        : 'form:has(' + phone + ')';
      assert.equal((await page.$$(loginForm)).length, 1);
      await page.click(loginForm + ' button[type="submit"]');
      await page.waitForSelector(input + ':enabled', { visible: true, timeout: 5000 });
      await waitText(page, 'اگر پیامک را دریافت کرده‌اید، همان کد را وارد کنید.');
      assert.equal(await page.$(resend + ':enabled'), null);
      await advance(12);
      assert.equal(await page.$(resend + ':enabled'), null);
      await advance(9);
      await page.waitForSelector(resend + ':enabled', { timeout: 2000 });
      assert.deepEqual(await requests(), ['09120000000']);
      await page.focus(input);
      await page.$eval(input, el => {
        const data = new DataTransfer();
        data.setData('text/plain', '١ ٢-۳ ۴');
        const paste = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
        if (el.dispatchEvent(paste)) document.execCommand('insertText', false, data.getData('text/plain'));
      });
      assert.equal(await page.$eval(input, e => (e as HTMLInputElement).value), '1234');
      await page.click(resend);
      await waitText(page, 'ارسال پیامک انجام نشد');
      assert.equal(await page.$eval(input, e => (e as HTMLInputElement).value), '1234');
      await page.click(resend);
      await page.waitForFunction(el => (document.querySelector(el) as HTMLInputElement)?.value === '', {}, input);
      assert.equal(await page.$(resend + ':enabled'), null);
      assert.deepEqual(await requests(), Array(3).fill('09120000000'));
      await advance(121);
      await waitText(page, 'کد منقضی شد');
      assert.deepEqual(await requests(), Array(3).fill('09120000000'));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }));
}

test('WebOTP starts before the send and fills the code without submitting', () =>
  visit('/supplier?fixture-otp-wire', 390, async page => {
    await fillInput(page, '#supplier-sign-in-mobile', '۰۹۱۲۰۰۰۰۰۰۰');
    await page.evaluate(() => {
      Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
      Object.defineProperty(window, 'OTPCredential', { value: true, configurable: true });
      Object.defineProperty(navigator, 'credentials', { value: {}, configurable: true });
      let receive: ((credential: Credential) => void) | undefined;
      navigator.credentials.get = () => new Promise(resolve => { receive = resolve; });
      const base = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        if (String(input).endsWith('/auth/otp/verify')) throw new Error('Unexpected verification');
        if (!String(input).endsWith('/auth/otp/send')) return base(input, init);
        if (!receive) throw new Error('The receiver must be ready before sending');
        receive({ code: '۴۲۱۹' } as unknown as Credential);
        return Response.json({ success: true, delivery: 'sent', expiresIn: 118, resendAfter: 28 });
      };
    });
    await page.click('form:has(#supplier-sign-in-mobile) button[type="submit"]');
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#supplier-sign-in-otp')?.value === '4219');
    assert.ok(await page.$('#supplier-sign-in-otp:enabled'));
    assert.equal(await page.$('#login-error'), null);
  }));
