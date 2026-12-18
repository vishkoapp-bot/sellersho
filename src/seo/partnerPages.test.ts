import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { partnerDocuments } from '../../scripts/partner-documents';
import { headForView } from './seo';
import { partnerPages, partnerArt } from './partnerPages';
import { partnerLink } from '../utils/partnerLinks';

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
    assert.equal(html.split('</head>')[1], index.split('</head>')[1]);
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
