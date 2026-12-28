import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { fa, faText, inputAmount, inputDecimal, inputDigits, Metric, PanelAction } from './MerchantUI';

test('merchant values display Persian digits, group totals and preserve leading zeroes on identifiers', () => {
  assert.equal(fa(1200340), '۱٬۲۰۰٬۳۴۰');
  assert.equal(faText('IR01-٠۱۲'), 'IR۰۱-۰۱۲');
  assert.equal(inputDigits('IR۰۲-٠١2'), 'IR02-012');
  assert.equal(inputDecimal('۱۲٫٣۰'), '12.30');
  assert.equal(inputAmount('۱٬۲۰۰٬٣۴۰'), '1200340');
  assert.equal(inputAmount('1,200,340.50'), '1200340.50');
  assert.equal(inputAmount('۱,۵'), '1,5');
  assert.equal(inputAmount('۱۲٬۳۴'), '12٬34');
  assert.equal(inputAmount('۱٬۲۳۴,۵۶۷'), '1٬234,567');
});

test('wallet summaries distinguish loading, unavailable and confirmed zero', () => {
  const amount = (value?: number | null) => renderToStaticMarkup(<dl><Metric label="ماندهٔ حساب" value={value} /></dl>);
  assert.match(amount(), /در حال بارگذاری مبلغ/);
  assert.match(amount(null), /بارگذاری مبلغ انجام نشد/);
  assert.doesNotMatch(amount(null), /تومان/);
  assert.match(amount(0), /۰.*تومان/);
  assert.match(amount(9000), /۹٬۰۰۰/);
});

test('a disabled action is connected to its reason and a busy action retains its label', () => {
  const html = renderToStaticMarkup(<PanelAction reason="یک کالا انتخاب کن">ذخیره</PanelAction>);
  assert.match(html, /disabled/);
  const [, id] = html.match(/aria-describedby="([^"]+)"/) ?? [];
  assert.ok(id && html.includes('id="' + id + '"'));
  assert.match(html, /یک کالا انتخاب کن/);
  const pending = renderToStaticMarkup(<PanelAction pending>ذخیره</PanelAction>);
  assert.match(pending, /aria-busy="true"/);
  assert.match(pending, /ذخیره.*در حال انجام/);
});
