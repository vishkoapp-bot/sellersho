import assert from 'node:assert/strict';
import test from 'node:test';
import { isCentralDestination } from './bannersApi';
import { DEFAULT_CONTENT_LIMITS, contentLimitsFrom, isContentTextValid, isUploadPath } from './contentPolicy';

test('content limits parse both public dotted values and nested admin values', () => {
  assert.deepEqual(DEFAULT_CONTENT_LIMITS, {
    bannerTitle: 60, bannerSubtitle: 140, button: 25, tagline: 80,
    announcement: 160, shortDescription: 300, longDescription: 1000,
  });
  assert.equal(contentLimitsFrom({ 'storefrontLimits.bannerTitle': '90' }).bannerTitle, 90);
  assert.equal(contentLimitsFrom({ storefrontLimits: { bannerTitle: '91' } }).bannerTitle, 91);
  for (const bad of [0, -1, 201, '2e1', '03', 'NaN', ' 4', '۴', '']) {
    assert.equal(contentLimitsFrom({ 'storefrontLimits.bannerTitle': bad }).bannerTitle, 60);
  }
});

test('seller content counts complete Unicode characters and rejects markup, code, links and contacts', () => {
  for (const value of ['🎁🎁', 'پوشاک زمستانی', 'قیمت ۳.۵ میلیون', 'ساعت ۱۲:۳۰', 'خرید آسان']) {
    assert.equal(isContentTextValid(value, Array.from(value).length), true, value);
    assert.equal(isContentTextValid(value, Array.from(value).length - 1), false, value);
  }
  for (const value of ['<b>hello</b>', '&lt;script&gt;', 'window.alert(1)', 'color:red', 'http://example.test', 'مثال.ایران',
    'https%3A%2F%2Fhost', 'example%2Ecom', 'www . example', '%3Cscript%3E', 'background-color:red', 'function()',
    'www.example.org', 'example。org', 'foo@bar.com', '۰۹۱۲-۱۲۳-۴۵۶۷', 'javascript:alert(1)', '@example', 'body { display: none }']) {
    assert.equal(isContentTextValid(value, 500), false, value);
  }
});

test('CMS and storefront media have separate collections, with internal banner destinations only', () => {
  for (const raw of ['/static/uploads/banners/name.webp', '/static/uploads/stores/id_123.webp']) {
    assert.equal(isUploadPath(raw, 'stores'), raw.includes('/stores/'));
  }
  for (const bad of ['/static/uploads/stores/a.svg', 'https://other.invalid/i.webp', '/static/uploads/stores/%2e.webp',
    '/static/uploads/stores/../elsewhere.webp', '/static/uploads/stores/a.webp?key=1']) {
    assert.equal(isUploadPath(bad, 'stores'), false);
  }
  for (const raw of ['', '#products-section', '/catalog', '/?category=کیف', '/catalog?category=test', '/product/sku-1', '/faq',
    '/?shop=1&utm_source=homepage-test', '/?category=style&utm_campaign=launch', '/product/spn-1/کیف/?spnc=MODEL-1']) {
    assert.equal(isCentralDestination(raw), true, raw);
  }
  for (const bad of ['#arbitrary', '#products-section?foo=1', '//example.org', '/store/other', 'javascript:alert(1)', '/?category=slug&other=1',
    '/product/../admin', '/?category=%2F%2Fhost', '/?category=style&category=home', '/?shop=0&category=style', '/product/sku-1?spnc=one%2Ftwo']) {
    assert.equal(isCentralDestination(bad), false, bad);
  }
});
