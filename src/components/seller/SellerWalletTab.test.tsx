import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sellerMoneyBrowserFixture } from './sellerMoneyBrowserFixture';

const withPage = sellerMoneyBrowserFixture('wallet');
const withMockPage = sellerMoneyBrowserFixture('wallet', true);
const amountInput = 'form input[type="number"]';
const shabaInput = 'form input[placeholder="IRxxxxxxxxxxxxxxxxxxxxxxxx"]';
const unavailable = 'برداشت زودهنگام فعلاً ممکن نیست.';

test('wallet retains the authoritative withdrawable figure and labels the release rule', () => withPage('', async page => {
  await page.waitForFunction(() => document.body.textContent?.includes('تفکیک موجودی کیف پول'));
  const text = await page.evaluate(() => document.body.textContent);
  assert.match(text ?? '', /پولی که همین حالا می‌توانی برداشت کنی۵۲٬۸۰۰/);
  assert.match(text ?? '', /پایان مهلت مرجوعی همان سفارش/);
  assert.match(text ?? '', /در انتظار آزادسازی۱۲٬۰۰۰ تومان/);
  assert.match(text ?? '', /درخواست‌شده برای واریز/);
  assert.match(text ?? '', /واریزشده‌های اخیر/);
  assert.match(text ?? '', /سود سفارش‌های در راه۱۲٬۰۰۰ تومان/);
  assert.match(text ?? '', /سود آزادشده۶۳٬۰۰۰ تومان/);
}));

test('wallet explicitly labels the local pending value if the breakdown read fails', () => withPage('&breakdownFailure', async page => {
  await page.waitForFunction(() => document.body.textContent?.includes('۹۰۰'));
  const text = await page.evaluate(() => document.body.textContent);
  assert.match(text ?? '', /در انتظار آزادسازی \(برآورد محلی\)۹۰۰/);
  assert.doesNotMatch(text ?? '', /تفکیک موجودی کیف پول/);
}));

test('wallet opens pending orders by keyboard and restores focus when Escape closes the dialog', () => withPage('', async page => {
  const opener = await page.evaluateHandle(() => Array.from(document.querySelectorAll('button[aria-haspopup="dialog"]'))
    .find(el => el.textContent?.includes('در انتظار آزادسازی')));
  assert.ok(opener.asElement(), 'the pending-order breakdown has a keyboard-accessible control');
  await opener.asElement()!.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog[open]', { timeout: 2500 });
  assert.match(await page.$eval('dialog[open]', dialog => dialog.textContent ?? ''), /سفارش‌هایی که سودشان هنوز آزاد نشده/);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { hidden: true, timeout: 2500 });
  assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ''), /^در انتظار آزادسازی/);
}));

test('wallet hides the withdrawal form at 52,800 without a POST or native validation', () => withPage('', async page => {
  await page.waitForFunction(copy => document.body.textContent?.includes(copy), {}, unavailable);
  assert.match(await page.$eval('body', el => el.textContent ?? ''), /موجودی قابل برداشتت ۵۲٬۸۰۰ تومان است\. حداقل مبلغ برداشت زودهنگام ۱٬۰۰۰٬۰۰۰ تومان است؛ برداشت زودهنگام فعلاً ممکن نیست\./);
  await page.evaluate(() => document.querySelector<HTMLButtonElement>('form button[type="submit"]')?.click());
  await page.keyboard.press('Enter');
  assert.equal(await page.$('form'), null);
  const events = await page.evaluate(() => ({
    requests: (window as any).sellerMoney.withdrawalRequests(),
    invalid: (window as any).sellerMoney.invalidEvents(),
  }));
  assert.deepEqual(events, { requests: [], invalid: 0 });
}));

for (const [balance, digits] of [[0, '۰'], [999999, '۹۹۹٬۹۹۹']] as const) {
  test(`wallet hides the withdrawal form at ${balance}`, () => withPage(`&balance=${balance}`, async page => {
    await page.waitForFunction(copy => document.body.textContent?.includes(copy), {}, unavailable);
    assert.ok((await page.$eval('body', el => el.textContent))?.includes(`موجودی قابل برداشتت ${digits} تومان است.`));
    assert.equal(await page.$(amountInput), null);
  }));
}

for (const [balance, digits] of [[1000000, '۱٬۰۰۰٬۰۰۰'], [1250000, '۱٬۲۵۰٬۰۰۰']] as const) {
  test(`wallet can withdraw all at ${balance} with the original native bounds`, () => withPage(`&balance=${balance}`, async page => {
    await page.waitForSelector(amountInput);
    const bounds = await page.$eval(amountInput, el => {
      const input = el as HTMLInputElement;
      return { min: input.min, max: input.max };
    });
    assert.deepEqual(bounds, { min: '1000000', max: String(balance) });
    await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll('form button')).find(el => el.textContent?.includes('برداشت همه موجودی'));
      (button as HTMLButtonElement).click();
    });
    assert.equal(await page.$eval(amountInput, el => (el as HTMLInputElement).value), String(balance));
    const text = await page.$eval('body', el => el.textContent ?? '');
    assert.ok(text.includes(`برداشت همه موجودی (${digits} تومان)`));
    assert.ok(text.includes('حداقل مبلغ برداشت زودهنگام: ۱٬۰۰۰٬۰۰۰ تومان'));
    await page.waitForFunction(() => document.body.textContent?.includes('کارمزد برداشت زودهنگام (۵٪)'));

    const shaba = 'IR060170000000000000000000';
    await page.type(shabaInput, shaba);
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => (window as any).sellerMoney.withdrawalRequests().length > 0);
    assert.deepEqual(await page.evaluate(() => (window as any).sellerMoney.withdrawalRequests()), [{ amount: balance, shaba }]);
  }));
}

test('wallet shows loading until the balance arrives, without flashing unavailable', () => withPage('&deferBalance', async page => {
  await page.waitForFunction(() => (window as any).sellerMoney.balancePending());
  const text = await page.$eval('body', el => el.textContent ?? '');
  assert.ok(text.includes('در حال دریافت موجودی…'));
  assert.ok(!text.includes(unavailable));
  assert.equal(await page.$(amountInput), null);
  await page.evaluate(() => (window as any).sellerMoney.resolveBalance());
  await page.waitForFunction(copy => document.body.textContent?.includes(copy), {}, unavailable);
}));

test('wallet shows its balance load error without the below-floor message', () => withPage('&balanceFailure', async page => {
  await page.waitForFunction(() => document.body.textContent?.includes('دریافت دوبارهٔ موجودی'));
  const text = await page.$eval('body', el => el.textContent ?? '');
  assert.ok(!text.includes(unavailable));
  assert.ok(!text.includes('در حال دریافت موجودی…'));
  assert.equal(await page.$(amountInput), null);
}));

test('wallet hides the form below the configured 2,000,000 floor', () => withPage('&floor=2000000&balance=1500000', async page => {
  await page.waitForFunction(copy => document.body.textContent?.includes(copy), {}, unavailable);
  assert.match(await page.$eval('body', el => el.textContent ?? ''), /حداقل مبلغ برداشت زودهنگام ۲٬۰۰۰٬۰۰۰ تومان است/);
  assert.equal(await page.$('form'), null);
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => (window as any).sellerMoney.withdrawalRequests()), []);
}));

test('wallet shows the form above the configured 50,000 floor', () => withPage('&floor=50000&balance=52800', async page => {
  await page.waitForSelector(amountInput);
  assert.equal(await page.$eval(amountInput, el => (el as HTMLInputElement).min), '50000');
}));

test('wallet waits for the breakdown before showing withdrawal availability', () => withPage('&deferBreakdown&balance=52800', async page => {
  await page.waitForFunction(() =>
    (window as any).sellerMoney.breakdownPending() && document.body.textContent?.includes('پولی که همین حالا می‌توانی برداشت کنی۵۲٬۸۰۰'));
  const text = await page.$eval('body', el => el.textContent ?? '');
  assert.ok(text.includes('در حال دریافت موجودی…'));
  assert.ok(!text.includes(unavailable));
  assert.equal(await page.$('form'), null);
  await page.evaluate(() => (window as any).sellerMoney.resolveBreakdown());
  await page.waitForFunction(copy => document.body.textContent?.includes(copy), {}, unavailable);
}));

test('wallet shows a settings error when the breakdown fails', () => withPage('&breakdownFailure&balance=52800', async page => {
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.includes('دریافت تنظیمات برداشت انجام نشد.'));
  assert.ok(!(await page.$eval('body', el => el.textContent ?? '')).includes(unavailable));
  assert.equal(await page.$('form'), null);
}));

test('wallet mock mode uses the inclusive 500,000 floor', async () => {
  await withMockPage('&balance=499999', async page => {
    await page.waitForFunction(copy => document.body.textContent?.includes(copy), {}, unavailable);
    assert.match(await page.$eval('body', el => el.textContent ?? ''), /۴۹۹٬۹۹۹ تومان است\. حداقل مبلغ برداشت زودهنگام ۵۰۰٬۰۰۰ تومان/);
    assert.equal(await page.$(amountInput), null);
  });
  await withMockPage('&balance=500000', async page => {
    await page.waitForSelector(amountInput);
    assert.deepEqual(await page.$eval(amountInput, el => {
      const input = el as HTMLInputElement;
      return [input.min, input.max];
    }), ['500000', '500000']);
    assert.match(await page.$eval('body', el => el.textContent ?? ''), /کمترین برداشت: ۵۰۰٬۰۰۰ تومان/);
  });
});

test('wallet retries failed payout and withdrawal histories independently', () => withPage('&failPayoutRead&failEarlyRead', async page => {
  await page.waitForFunction(() => document.body.textContent?.includes('دریافت سوابق برداشت زودهنگام انجام نشد.'), { timeout: 3000 });
  assert.doesNotMatch(await page.$eval('body', el => el.textContent ?? ''), /هنوز برداشت زودهنگامی ثبت نشده است/);
  await page.evaluate(() => {
    Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]'))
      .find(button => button.textContent?.includes('درخواست‌شده برای واریز'))?.click();
  });
  await page.waitForFunction(() => document.querySelector('dialog[open]')?.textContent?.includes('دریافت وضعیت واریزها انجام نشد.'), { timeout: 3000 });
  assert.doesNotMatch(await page.$eval('dialog[open]', el => el.textContent ?? ''), /موردی با این وضعیت دیده نشد/);
  await page.click('dialog[open] [role="alert"] button');
  await page.waitForFunction(() => document.querySelector('dialog[open]')?.textContent?.includes('موردی با این وضعیت دیده نشد.'), { timeout: 3000 });
  await page.keyboard.press('Escape');
  await page.click('section[aria-labelledby="seller-early-withdrawals"] [role="alert"] button');
  await page.waitForFunction(() => document.body.textContent?.includes('هنوز برداشت زودهنگامی ثبت نشده است.'), { timeout: 3000 });
}));

test('wallet keeps the newly selected store history when the prior read resolves later', () => withPage('&deferEarlyRead', async page => {
  await page.waitForFunction(() => (window as any).sellerMoney.earlyReads().length === 1);
  await page.evaluate(() => (window as any).sellerMoney.select('b'));
  await page.waitForFunction(() => (window as any).sellerMoney.earlyReads().length === 2);
  await page.evaluate(() => (window as any).sellerMoney.resolveEarlyRead(1, 2345678));
  await page.waitForFunction(() => document.body.textContent?.includes('۲٬۳۴۵٬۶۷۸'), { timeout: 3000 });
  await page.evaluate(async () => {
    (window as any).sellerMoney.resolveEarlyRead(0, 3456789);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const text = await page.$eval('body', elem => elem.textContent ?? '');
  assert.match(text, /۲٬۳۴۵٬۶۷۸/);
  assert.doesNotMatch(text, /۳٬۴۵۶٬۷۸۹/);
}));

test('wallet previews the fee using the server’s whole-toman truncation', () => withPage('&balance=1500000', async page => {
  await page.waitForSelector(amountInput);
  await page.type(amountInput, '1000010');
  const text = await page.$eval('form', elem => elem.textContent ?? '');
  assert.match(text, /کارمزد برداشت زودهنگام \(۵٪\): ۵۰٬۰۰۰ تومان/);
  assert.match(text, /مبلغ خالص دریافتی: ۹۵۰٬۰۱۰ تومان/);
}));

test('wallet replays the same withdrawal after its first response is lost', () => withPage('&balance=1500000&loseWithdrawalResponse', async page => {
  await page.waitForSelector(amountInput);
  await page.type(amountInput, '1400000');
  await page.type(shabaInput, 'IR060170000000000000000000');
  await page.click('form button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent?.includes('نتیجهٔ ثبت درخواست برداشت هنوز مشخص نیست.'), { timeout: 3000 });
  await page.waitForFunction(selector => (document.querySelector(selector) as HTMLInputElement | null)?.max === '100000', { timeout: 3000 }, amountInput);
  assert.equal(await page.$eval(amountInput, el => (el as HTMLInputElement).readOnly), true);
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'پیگیری همین درخواست')?.click();
  });
  await page.waitForFunction(() => document.body.textContent?.includes('درخواست برداشت ثبت شد و در انتظار بررسی است.'), { timeout: 3000 });
  const outcome = await page.evaluate(() => ({
    keys: (window as any).sellerMoney.withdrawalKeys(),
    recorded: (window as any).sellerMoney.recordedWithdrawals(),
  }));
  assert.equal(outcome.recorded, 1);
  assert.equal(outcome.keys.length, 2);
  assert.ok(outcome.keys[0]);
  assert.equal(outcome.keys[0], outcome.keys[1]);
}));

test('wallet reports a confirmed transfer on its linked early withdrawal', () => withPage('&transferredEarlyWithdrawal', async page => {
  await page.waitForFunction(() => document.querySelector('section[aria-labelledby="seller-early-withdrawals"] li')?.textContent?.includes('واریز شد'), { timeout: 3000 });
  const history = await page.$eval('section[aria-labelledby="seller-early-withdrawals"] li', item => item.textContent ?? '');
  assert.match(history, /۱٬۲۳۴٬۵۶۷/);
  assert.doesNotMatch(history, /در انتظار واریز/);
}));

test('wallet labels a negative balance as debt, never as withdrawable money', () => withPage('&balance=-5000', async page => {
  await page.waitForFunction(() => document.body.textContent?.includes('موجودی کیف پولت منفی است'));
  const text = await page.$eval('body', el => el.textContent ?? '');
  assert.doesNotMatch(text, /پولی که همین حالا می‌توانی برداشت کنی/);
  assert.doesNotMatch(text, /موجودی قابل برداشتت/);
  assert.match(text, /فعلاً برداشت ممکن نیست/);
  assert.ok(await page.$('button[aria-label="توضیح: موجودی منفی یعنی چه؟"]'), 'long negative-balance explanation sits behind the ? icon');
  assert.equal(await page.$(amountInput), null);
}));
