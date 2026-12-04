import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareExampleCatalog } from '../services/exampleCatalogImport.js';

const owner = '0123456789abcdef01234567';
const source = () => [{ _id: 'preview-stall-1', name: 'Example stall', image: '/preview-images/cover-123.webp',
  logo: '/preview-images/logo-123.webp', rating: 4.9, active: true, vendorId: 'preview-vendor',
  prepTimeMin: 10, prepTimeMax: 20, latitude: 14.55, longitude: 121.02,
  menu: [{ id: 'preview-food-1-1', name: 'Example food', price: 50, image: '/preview-images/food-123.webp' }] }];

test('example import creates stable MongoDB IDs, valid media URLs and a real vendor reference without mutating the source', async () => {
  const input = source(), original = JSON.stringify(input);
  const [first] = await prepareExampleCatalog(input, owner, 'https://e-hatid-ochre.vercel.app');
  const [again] = await prepareExampleCatalog(input, owner, 'https://e-hatid-ochre.vercel.app');
  assert.ok(first && again);
  assert.equal(String(first._id), String(again._id));
  assert.equal(first.vendorId, owner);
  assert.equal(first.menu[0]?.stallId, String(first._id));
  assert.equal(first.image, 'https://e-hatid-ochre.vercel.app/preview-images/cover-123.webp');
  assert.equal(first.menu[0]?.image, 'https://e-hatid-ochre.vercel.app/preview-images/food-123.webp');
  assert.equal(first.active, false);
  assert.equal(first.rating, 0);
  assert.equal(JSON.stringify(input), original);
});

test('catalog import rejects duplicate identities, invalid prices, unsafe media origins and path traversal', async () => {
  const one = source();
  await assert.rejects(prepareExampleCatalog([...one, ...one], owner, 'https://example.com'), /duplicate/);
  const badPrice = source(); badPrice[0]!.menu[0]!.price = -1;
  await assert.rejects(prepareExampleCatalog(badPrice, owner, 'https://example.com'), /price/);
  const badImage = source(); badImage[0]!.image = '/preview-images/../private.webp';
  await assert.rejects(prepareExampleCatalog(badImage, owner, 'https://example.com'), /image path/);
  for (const origin of ['http://example.com', 'https://name:secret@example.com', 'https://example.com/path']) {
    await assert.rejects(prepareExampleCatalog(one, owner, origin), /HTTPS origin/);
  }
  await assert.rejects(prepareExampleCatalog(one, 'preview-vendor', 'https://example.com'), /vendor ObjectId/);
});
