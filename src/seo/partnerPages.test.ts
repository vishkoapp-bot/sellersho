import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { partnerDocuments } from '../../scripts/partner-documents';
import { headForView } from './seo';
import { partnerPages, partnerArt, journeyModels, sellerJourneyArt } from './partnerPages';
import { earlyPartnerLink, partnerLink } from '../utils/partnerLinks';

test('the immutable campaign texture changes its URL whenever the artwork changes', () => {
  for (const src of Object.values(journeyModels)) {
    const bytes = readFileSync(new URL('../../public' + src, import.meta.url));
    const version = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    assert.equal(src, '/assets/seller-journey-' + version + '.webp');
  }
});

test('the first seller frame uses only the opening models and keeps the cold image budget under 50 KB', () => {
  const index = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const doc of partnerDocuments(index).filter(doc=>!doc.fileName.includes('supplier'))) {
    const files = new Set([...doc.source.matchAll(/<image\b[^>]* href="(\/assets\/seller-journey-[^"]+\.webp)"/g)].map(match=>match[1]));
    assert.ok(files.has(sellerJourneyArt));
    const total = [...files].reduce((bytes, src) => bytes+readFileSync(new URL('../../public'+src,import.meta.url)).length, 0);
    assert.ok(total < 50_000, 'opening screen downloads '+total+' bytes of model images');
    assert.equal(files.size,4);
  }
});

test('the prerendered guide cannot submit contact fields before hydration or put them in the URL', () => {
  const index = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const doc of partnerDocuments(index)) {
    const markup = doc.source.match(/<section id="guide-request".*?<\/section>/s)?.[0];
    assert.ok(markup);
    assert.match(markup, /<form\b[^>]*\bmethod="post"/);
    assert.match(markup, /<fieldset\b[^>]*\bdisabled=/);
  }
});

test('only the supplier entry preloads its responsive AVIF and it still has a WebP fallback', () => {
  const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const {fileName,source} of partnerDocuments(template)) {
    const [head,body] = source.split('</head>');
    if (fileName !== 'campaign-become-supplier.html') {
      // Join reuses the WebP in a lazy invitation below the fold.
      assert.ok(!head.includes('partners-shop-'));
      assert.ok(!body.match(/<link\b[^>]*partners-shop-/));
      continue;
    }
    const preload = head.match(/<link [^>]*type="image\/avif"[^>]*imagesrcset="([^"]+)"[^>]*>/);
    assert.ok(preload);
    assert.match(preload[0], /fetchpriority="high"/);
    assert.ok(preload[0].includes('imagesizes="'+partnerArt.sizes+'"'));
    assert.ok(body.includes('<picture><source type="image/avif" srcSet="'+preload[1]+'"'));
    assert.ok(body.includes(partnerArt.srcSet));
    assert.ok(!source.match(/<link [^>]*partners-shop-[^"]+\.webp/));
    for (const asset of preload[1].split(', ')) {
      const [url,width] = asset.split(' ');
      assert.match(width, /^\d+w$/);
      const data = readFileSync(new URL('../../public'+url,import.meta.url));
      assert.equal(data.toString('ascii',4,12), 'ftypavif');
      assert.ok(data.length < 50_000);
    }
  }
});

test('social previews describe each recruitment path and never rewrite the neutral storefront shell', () => {
  const index = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const documents = partnerDocuments(index);
  assert.equal(documents.length, 3);
  for (const { view, path } of partnerPages) {
    const { title, description } = headForView(view);
    const html = documents.find(doc => doc.fileName === 'campaign-' + path + '.html')!.source;
    assert.ok(html.includes('<title>' + title + '</title>'));
    assert.ok(html.includes('property="og:title" content="' + title + '"'));
    assert.ok(html.includes('name="twitter:description" content="' + description + '"'));
    assert.ok(html.includes('rel="canonical" href="https://sellersho.com/' + path + '"'));
    assert.ok(html.includes('property="og:image" content="https://sellersho.com/storefront/campaigns/partners-share.jpg"'));
    assert.equal(html.includes(partnerArt.srcSet), path === 'become-supplier');
    assert.equal(html.includes(sellerJourneyArt), path === 'become-seller' || path === 'join');
    const body = html.split('</head>')[1];
    assert.equal(body.match(/<h1\b/g)?.length, 1);
    const heroCopy = body.split('class="partner-copy">')[1].split('<div class="partner-actions">')[0];
    const introduction = heroCopy.split('</h1>')[1].replace(/<[^>]*>/g,' ').trim();
    assert.ok(introduction.split(/\s+/).length <= 34, 'keep the introductory copy short on mobile');
    if (path !== 'become-supplier') {
      assert.match(introduction, /سود/);
      assert.match(introduction, /جذب مشتری با توئه/);
      assert.match(introduction, /تأمین‌کننده یا انبار سلرشو/);
    }
    if (path === 'become-seller') {
      assert.equal(heroCopy.split('</h1>')[0].match(/<span>/g)?.length, 2);
    }
    assert.ok(body.includes('id="partner-questions"'));
    assert.ok(!body.includes('partner-fork'));
    assert.match(body, /class="partner-brand" href="#partner-top"/);
    assert.match(body, /<a [^>]*href="#partner-nav"/);
    assert.ok(body.includes('id="partner-nav"'));
    const json = html.match(/<script [^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/)?.[1];
    assert.equal(JSON.parse(json || '{}').url, 'https://sellersho.com/' + path);
    assert.ok(!body.includes('name="companyName"'), 'no static registration form or stale contract');
    if (path === 'join') {
      assert.match(body, /id="root" data-partner-join/);
      assert.ok(body.includes('بدون خرید محصول،'));
      assert.ok(body.includes('href="/become-seller#start"'));
      assert.ok(body.includes('href="/become-supplier"'));
    } else {
      assert.ok(body.includes('data-partner-entry'));
      assert.ok(body.includes(path === 'become-seller' ? 'href="#start"' : 'href="#supplier-form"'));
    }
    if (path === 'join' || path === 'become-supplier') {
      const area = path === 'join' ? body.split('id="supply"')[1] : body.split('class="partner-copy"')[1];
      const supplierCopy = area.split('</section>')[0];
      assert.match(supplierCopy, /یک‌بار ثبت کن.*فروشنده‌ها.*ویترین/);
      assert.doesNotMatch(supplierCopy, /هزاران فروشگاه/);
    }
    if (path === 'become-seller') {
      assert.ok(body.includes('id="seller-route"'));
      assert.ok(body.indexOf('id="catalog"') < body.indexOf('id="profit"'));
      assert.ok(body.indexOf('id="plans"') < body.indexOf('id="dashboard"'));
      assert.ok(!body.includes('id="supply"'));
    }
    if (path === 'join') {
      assert.ok(body.indexOf('id="profit"') < body.indexOf('id="catalog"'));
      assert.ok(body.includes('id="supply"'));
    }
    if (path !== 'become-supplier') {
      assert.ok(body.includes('class="seller-journey-stage"'));
      assert.ok(body.includes('href="' + sellerJourneyArt + '"'));
      assert.ok(!body.includes(partnerArt.src));
      assert.equal(html.match(/as="image"/g)?.length, 1);
      assert.ok(body.includes('سود ناخالص'));
    } else {
      const headline = body.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1].replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();
      assert.equal(headline, 'محصولاتت رو به فروشگاه‌های بیشتری برسون');
      assert.ok(body.includes('شرایط همکاری'));
    }
  }
  assert.ok(!index.includes('data-partner-preview'));
  assert.ok(!headForView('seller_storefront', { storeName: 'فروشگاه نمونه' }).partnerPage);
});

test('the campaign logo stays on the campaign and the clearly named shop link still works before JavaScript', () => {
  const index = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const doc = partnerDocuments(index).find(doc => doc.fileName === 'campaign-join.html')!.source;
  assert.match(doc, /class="partner-brand" href="#partner-top"/);
  assert.match(doc, /href="\/\?shop=1">خرید از فروشگاه<\/a>/);
});

test('a fast click on the platform root keeps only allowed campaign attribution', () => {
  const entry = new URL('https://sellersho.com/become-seller#start');
  assert.equal(earlyPartnerLink(entry, 'https://sellersho.com/?utm_source=launch&utm_medium=social'),
    '/become-seller?utm_source=launch&utm_medium=social#start');
  for (const source of ['https://sellersho.com/?shop=1&utm_source=test', 'https://sellersho.com/?category=pet&utm_source=test', 'https://example.test/?utm_source=test']) {
    assert.equal(earlyPartnerLink(entry, source), undefined);
  }
  assert.equal(earlyPartnerLink(new URL('https://tenant.example/become-seller'), 'https://tenant.example/?utm_source=a'), undefined);
});

test('only campaign tags and a valid seller invitation survive a public campaign link', () => {
  const source = '?utm_source=social&utm_campaign=آغاز&utm_medium=story&utm_content=v3&invite=drup-ABCD&token=discard&next=/admin';
  const seller = new URL(partnerLink('/become-seller#start', source), 'https://example.test');
  assert.equal(seller.hash, '#start');
  assert.deepEqual(Object.fromEntries(seller.searchParams), {
    utm_source: 'social', utm_campaign: 'آغاز', utm_medium: 'story', utm_content: 'v3', invite: 'DRUP-ABCD',
  });
  assert.ok(!partnerLink('/become-supplier#supplier-form', source).includes('invite'));
  assert.equal(partnerLink('/supplier', source), '/supplier');
  assert.equal(partnerLink('/join', '?utm_source=bad%2Fvalue&invite=bad'), '/join');
});

test('a click before hydration can recover only public attribution from the same campaign', () => {
  const entry = new URL('https://sellersho.com/become-seller#start');
  const ref = 'https://sellersho.com/join/?utm_source=ad&invite=DRUP-TEST&ignored=1';
  assert.equal(earlyPartnerLink(entry, ref), '/become-seller?utm_source=ad&invite=DRUP-TEST#start');
  for (const bad of ['', 'not a URL', 'https://other.example/join?utm_source=ad', 'https://sellersho.com/cart?utm_source=x']) {
    assert.equal(earlyPartnerLink(entry, bad), undefined);
  }
  entry.pathname = '/become-supplier';
  entry.hash = '#supplier-form';
  assert.equal(earlyPartnerLink(entry, ref), '/become-supplier?utm_source=ad#supplier-form');
  entry.search = '?utm_medium=direct';
  assert.equal(earlyPartnerLink(entry, ref), undefined);
  assert.equal(earlyPartnerLink(new URL('/admin', entry), ref), undefined);
});
