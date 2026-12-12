import test from 'node:test';
import assert from 'node:assert/strict';
import { LABEL_SPECS, normalizeLabelBrand } from './labelSpecs';

test('internal labels expose their physical thermal sizes', () => {
  assert.deepEqual(LABEL_SPECS.unit, { widthMm: 100, heightMm: 60 });
  assert.deepEqual(LABEL_SPECS.carton, { widthMm: 100, heightMm: 70 });
  assert.deepEqual(LABEL_SPECS.package, { widthMm: 100, heightMm: 150 });
});

test('white-label branding is optional and never falls back to the platform name', () => {
  assert.deepEqual(normalizeLabelBrand({}), { name: '', logoUrl: '' });
  assert.deepEqual(normalizeLabelBrand({ name: '  فروشگاه نمونه  ', logoUrl: ' https://cdn.example/logo.png ' }), {
    name: 'فروشگاه نمونه', logoUrl: 'https://cdn.example/logo.png',
  });
});
