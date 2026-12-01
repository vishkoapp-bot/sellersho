import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bannersApi } from './bannersApi';
import { siteContentApi } from './siteContentApi';

test('homepage banner positions share one public request and retain their own active banners', async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    requests.push(input);
    return Response.json({ banners: [
      { id: 'hero', position: 'hero', isActive: true },
      { id: 'secondary', position: 'secondary', isActive: true },
      { id: 'disabled', position: 'hero', isActive: false },
    ] });
  });
  const [hero, secondary, tiles] = await Promise.all(['hero', 'secondary', 'tile'].map(position => bannersApi.getBanners(position)));
  assert.deepEqual(requests, ['/api/v1/banners']);
  assert.deepEqual(hero.map(banner => banner.id), ['hero']);
  assert.deepEqual(secondary.map(banner => banner.id), ['secondary']);
  assert.deepEqual(tiles, []);
});

test('site content can retry a failed request and is shared by the footer and trust features', async t => {
  let requests = 0;
  const features = [{ icon: 'Truck', title: 'ارسال', description: 'توضیحات', color: 'green' }];
  t.mock.method(globalThis, 'fetch', async () => ++requests === 1
    ? new Response(null, { status: 503 })
    : Response.json({ content: { trust_features: features, 'footer.about_text': 'دربارهٔ فروشگاه' } }));
  await assert.rejects(() => siteContentApi.getContent());
  const [content, trust] = await Promise.all([siteContentApi.getContent(), siteContentApi.getTrustFeatures()]);
  assert.equal(requests, 2);
  assert.equal(content['footer.about_text'], 'دربارهٔ فروشگاه');
  assert.deepEqual(trust, features);
});
