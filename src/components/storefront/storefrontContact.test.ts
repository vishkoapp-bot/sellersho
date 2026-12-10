import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storefrontContact } from './storefrontContact';

test('contact settings resolve to tappable links with localized phone input', () => {
  const contact = storefrontContact({ custom: {
    contactPhone: '+۹۸ (۲۱) ۱۲۳۴-۵۶۷۸',
    contactInstagram: 'https://www.instagram.com/shop.sample/?igsh=example',
  } });
  assert.equal(contact.phoneHref, 'tel:+982112345678');
  assert.equal(contact.instagramHandle, 'shop.sample');
});

test('clearing an edited contact suppresses its legacy value', () => {
  const contact = storefrontContact({ contactPhone: '02112345678', contactInstagram: '@legacy', custom: { contactInstagram: '' } });
  assert.equal(contact.phoneHref, 'tel:02112345678');
  assert.equal(contact.instagramHandle, '');
});

test('invalid saved contacts never produce dead links or crash the storefront', () => {
  for (const custom of [
    { contactPhone: {}, contactInstagram: false },
    { contactPhone: '123+45678', contactInstagram: 'https://instagram.com.example.test/shop' },
    { contactPhone: 'support 02112345678', contactInstagram: 'https://instagram.com/direct/inbox/' },
  ]) {
    const contact = storefrontContact({ custom });
    assert.equal(contact.phoneHref, '');
    assert.equal(contact.instagramHandle, '');
  }
});
