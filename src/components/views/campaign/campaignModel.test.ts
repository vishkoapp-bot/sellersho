import test from 'node:test';
import assert from 'node:assert/strict';
import {
  campaignMobile, campaignTags, campaignVariant, educationalPrice, educationalSales, heroVariants,
  publicProducts, readExamplePrice, readExampleQuantity, supplierName,
} from './campaignModel';

test('the campaign uses the approved A copy with no randomized exposure', () => {
  assert.equal(campaignVariant, 'A');
  assert.deepEqual(Object.keys(heroVariants), ['A', 'B', 'C', 'D']);
  assert.equal(heroVariants.A.join(' '), 'بدون خرید محصول، فروشگاه اینترنتی خودت رو بساز');
});

test('the sample accepts localized whole toman values and uses the same price rounding as checkout', () => {
  for (const amount of ['۱٬۰۰۰٬۰۰۰', '١٠٠٠٠٠٠', '1,000,000']) assert.equal(readExamplePrice(amount), 1e6);
  for (const bad of ['-20', '0', '۱۲.۳', '1e6', '20 تومان', '۹'.repeat(18), '۱,۰۰', '']) assert.equal(readExamplePrice(bad), null);
  assert.deepEqual(educationalPrice(1000000, 20), { retail: 1200000, gross: 200000 });
  assert.deepEqual(educationalPrice(1000042, 20), { retail: 1200100, gross: 200058 });
  assert.deepEqual(educationalPrice(1021, 0), { retail: 1021, gross: 0 });
  assert.equal(educationalPrice(null, 20), null);
});

test('sample sales multiply rounded unit prices and reject invalid or unsafe quantities and totals', () => {
  const unit = educationalPrice(readExamplePrice('۲٬۰۰۰٬۰۰۰'),20);
  assert.deepEqual(unit,{retail:2400000,gross:400000});
  for (const [input,count,gross] of [['۵',5,2000000],['١٠',10,4000000],['30',30,12000000]] as const) {
    assert.equal(readExampleQuantity(input),count);
    assert.deepEqual(educationalSales(unit,readExampleQuantity(input)),{retail:2400000*count,gross});
  }
  for (const input of ['۰','-1','1.5','۲ عدد','۱۰۰۰۰۰۰','']) assert.equal(readExampleQuantity(input),null);
  assert.equal(educationalSales(unit,0),null);
  assert.equal(educationalSales(unit,1.5),null);
  assert.deepEqual(educationalSales(educationalPrice(1021,0),5),{retail:5105,gross:0});
  assert.equal(educationalSales(educationalPrice(999999999999,1000),999999),null);
});

test('campaign contact validation and attribution keep Iranian forms and reject unintended data', () => {
  for (const number of ['۰۹۱۲۳۴۵۶۷۸۹', '٠٩١٢٣٤٥٦٧٨٩', '09123456789', '+98 912 345 6789', '912-345-6789']) {
    assert.equal(campaignMobile(number), '09123456789');
  }
  for (const number of ['۹۹', 'abcd09123456789', '02112345678', '123 456', '']) assert.equal(campaignMobile(number), null);
  assert.equal(supplierName('  بهار  '), 'بهار');
  for (const name of ['آ', '', 'https://example.invalid', '<i>نام</i>', 'x'.repeat(101)]) assert.equal(supplierName(name), null);
  assert.deepEqual(campaignTags('?utm_source=شبکه&utm_campaign=launch-2026&utm_content=hero_a&utm_medium=paid&other=bad'),
    {utmSource:'شبکه', utmCampaign:'launch-2026', utmContent:'hero_a', utmMedium:'paid'});
  assert.deepEqual(campaignTags('?utm_source=۰۹۱۲۳۴۵۶۷۸۹&utm_content=0912-345-6789&utm_medium=bad%40mail&utm_campaign=https://example.invalid&token=no'), {});
});

test('public products keep only eligible display properties and local image paths', () => {
  const safe = { id: 'prod-demo', title: 'چراغ', categorySlug: 'home', categoryTitle: 'خانه',
    imageUrl: '/static/uploads/products/lamp.webp', inStock: true, nicheIds: ['niche-appliances'], nicheTitles: ['لوازم برقی و پخت‌وپز خانه'] };
  const raw = [{...safe, wholesale:1, supplier:'private'}, safe, {...safe,id:'absent',inStock:false},
    {...safe,id:'other',imageUrl:'//outside.example/test.jpg'}, {...safe,id:'relative',imageUrl:'/../session'},
    {...safe,id:'other2',imageUrl:'https://outside.example/1'}, null];
  assert.deepEqual(publicProducts(raw), [safe]);
  assert.deepEqual(publicProducts(null), []);
});
