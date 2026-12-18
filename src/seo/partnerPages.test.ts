import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { partnerDocuments } from '../../scripts/partner-documents';
import { headForView } from './seo';
import { partnerPages, partnerArt } from './partnerPages';
import { earlyPartnerLink, partnerLink } from '../utils/partnerLinks';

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
    assert.equal(html.includes(partnerArt.srcSet), path !== 'become-supplier');
    if (path === 'join') {
      const body = html.split('</head>')[1];
      assert.match(body, /id="root" data-partner-join/);
      assert.equal(body.match(/<h1>/g)?.length, 1);
      assert.ok(body.includes('href="/become-seller#start"'));
      assert.ok(body.includes('href="/become-supplier#supplier-form"'));
      assert.ok(body.includes('src="/storefront/campaigns/partners-shop-1536.webp"'));
      assert.equal(html.match(/as="image"/g)?.length, 1);
      assert.ok(!body.includes('type="tel"'));
    } else assert.equal(html.split('</head>')[1], index.split('</head>')[1]);
  }
  assert.ok(!index.includes('data-partner-preview'));
  assert.ok(!headForView('seller_storefront', { storeName: 'فروشگاه نمونه' }).partnerPage);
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
