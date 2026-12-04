import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId, BSON } from 'mongodb';
import { prepareExampleCatalog, applyExampleCatalog } from '../dist/services/exampleCatalogImport.js';

const client = new MongoClient('mongodb://127.0.0.1:27017', { serverSelectionTimeoutMS: 5000 });
const name = `rider_app_catalog_check_${randomUUID().replaceAll('-', '')}`;
assert.match(name, /^rider_app_catalog_check_[a-f\d]{32}$/);
const db = client.db(name);
const owner = new ObjectId();
const row = number => ({ _id: `preview-stall-${number}`, name: `Example stall ${number}`,
  image: '/preview-images/cover-123.webp', logo: '/preview-images/logo-123.webp',
  menu: [{ id: `preview-food-${number}-1`, name: 'Example food', price: 50, image: '/preview-images/food-123.webp' }] });
let created = false;
try {
  await client.connect();
  assert.equal((await db.listCollections().toArray()).length, 0);
  await db.createCollection('users');
  created = true;
  const documents = await prepareExampleCatalog([row(1), row(2)], String(owner), 'https://e-hatid-ochre.vercel.app');
  await assert.rejects(applyExampleCatalog(client, db, documents), /approved vendor/);
  assert.equal(await db.collection('stalls').countDocuments(), 0);
  await db.collection('users').insertOne({ _id: owner, roles: ['vendor'], roleStatus: { vendor: 'approved' }, name: 'Existing owner' });
  const existingStall = { _id: new ObjectId(), name: 'Example stall 1', vendorId: String(owner), menu: [{ id: 'keep-existing-menu-id', price: 123 }], custom: 'preserve this' };
  const existingOrder = { _id: new ObjectId(), stallId: String(existingStall._id), total: 123 };
  await db.collection('stalls').insertOne(existingStall);
  await db.collection('orders').insertOne(existingOrder);
  assert.deepEqual(await applyExampleCatalog(client, db, documents), { inserted: 1, preserved: 1, menuItems: 1 });
  assert.deepEqual(await db.collection('stalls').findOne({ _id: existingStall._id }), existingStall);
  assert.deepEqual(await db.collection('orders').findOne({ _id: existingOrder._id }), existingOrder);
  const beforeRepeat = BSON.EJSON.stringify(await db.collection('stalls').find().sort({ _id: 1 }).toArray());
  assert.deepEqual(await applyExampleCatalog(client, db, documents), { inserted: 0, preserved: 2, menuItems: 0 });
  assert.equal(BSON.EJSON.stringify(await db.collection('stalls').find().sort({ _id: 1 }).toArray()), beforeRepeat);
  const more = await prepareExampleCatalog([row(3), row(4)], String(owner), 'https://e-hatid-ochre.vercel.app');
  const concurrent = await Promise.all([applyExampleCatalog(client, db, more), applyExampleCatalog(client, db, more)]);
  assert.equal(concurrent.reduce((sum, result) => sum + result.inserted, 0), 2);
  assert.equal(await db.collection('stalls').countDocuments(), 4);
  assert.equal(await db.collection('users').countDocuments(), 1);
  assert.equal(await db.collection('orders').countDocuments(), 1);
  console.log('PASS: approved ownership, existing-data preservation, repeat imports and concurrent imports');
} finally {
  // Only this run's newly created, random loopback database can be removed.
  if (created) await db.dropDatabase();
  await client.close();
}
