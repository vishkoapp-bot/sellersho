import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch8Browser, fillInput, waitText } from '../../../scripts/fixtures/catalog/batch8-browser';

const visit = batch8Browser();

test('typing Persian digits into the admin OTP field keeps them as Latin digits at 390px', async () => {
  await visit('/admin', 390, async page => {
    await waitText(page, 'قدم ۱ از ۲');
    await fillInput(page, 'input[type="tel"]', '09120000000');
    await page.click('button[type="submit"]');
    await waitText(page, 'قدم ۲ از ۲');

    const otpInput = 'input[type="text"][maxlength="4"]';
    await page.waitForSelector(otpInput, { visible: true });
    await page.type(otpInput, '۱۲۳۴');
    assert.equal(await page.$eval(otpInput, input => (input as HTMLInputElement).value), '1234');
  });
});

for (const scenario of ['accepted', 'cooldown', 'connection-loss', 'rejected'] as const) {
  test(`login OTP ${scenario} shows the appropriate step without sending a second SMS`, () =>
    visit('/admin?fixture-otp-wire', 390, async page => {
      await waitText(page, 'قدم ۱ از ۲');
      await page.evaluate(result => {
        const baseFetch = window.fetch.bind(window);
        const sends: unknown[] = [];
        Object.assign(window, { loginSmsRequests: sends });
        window.fetch = async (input, options) => {
          if (!String(input).endsWith('/auth/otp/send')) return baseFetch(input, options);
          sends.push(JSON.parse(String(options?.body)));
          if (result === 'connection-loss') throw new TypeError('Fixture response lost');
          if (result === 'rejected') return Response.json({ code: 'otp_delivery_failed', error: 'ارسال پیامک انجام نشد. دوباره تلاش کنید.' }, { status: 502 });
          return result === 'cooldown'
            ? Response.json({ code: 'otp_resend_cooldown', expiresIn: 101, delivery: 'pending' }, { status: 429 })
            : Response.json({ success: true, expiresIn: 110, delivery: 'pending' }, { status: 202 });
        };
      }, scenario);
      await fillInput(page, 'input[type="tel"]', '۰۹۱۲۰۰۰۰۰۰۰');
      await page.click('button[type="submit"]');
      if (scenario === 'rejected') {
        await waitText(page, 'ارسال پیامک انجام نشد');
        assert.equal(await page.$('input[autocomplete="one-time-code"]'), null);
      } else {
        await page.waitForSelector('input[autocomplete="one-time-code"]', { visible: true });
        await waitText(page, 'اگر پیامک را دریافت کرده‌اید، همان کد را وارد کنید.');
      }
      assert.deepEqual(await page.evaluate(() => (window as Window & { loginSmsRequests?: unknown[] }).loginSmsRequests), [{ mobile: '09120000000' }]);
    }));
}
