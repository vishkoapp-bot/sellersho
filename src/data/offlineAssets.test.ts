import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mockCategories } from './categories';
import { mockProducts } from './products';
import { mockSuppliers } from './suppliers';

test('sample catalog and warehouse fallback assets ship with the storefront', () => {
  const paths = [
    ...mockCategories.map(c => c.image),
    ...mockSuppliers.map(s => s.logo),
    ...mockProducts.flatMap(p => [p.image, ...p.images]),
  ];
  for (const file of [
    'src/context/WarehouseContext.tsx', 'src/context/StoreContext.tsx',
    'backend/internal/database/seeder/bootstrap_data.go',
    'backend/internal/database/seeder/dev_data_part1.go',
    'backend/internal/database/seeder/dev_data_part2.go',
  ]) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /https?:\/\/[^'"\s]+\.(?:png|svg|jpe?g|webp|avif)/i, file);
    paths.push(...text.match(/\/catalog-icons\/[\w-]+\.svg/g) ?? []);
  }
  for (const path of new Set(paths)) {
    assert.ok(path && /^\/catalog-icons\/[\w-]+\.svg$/.test(path), String(path));
    const svg = readFileSync('public' + path, 'utf8');
    assert.match(svg, /^<svg /);
    assert.doesNotMatch(svg, /<script|<image|href=|url\(/i);
  }
});
