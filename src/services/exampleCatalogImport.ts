import { createHash } from 'node:crypto';
import { ObjectId, type Db, type ClientSession, type MongoClient } from 'mongodb';
import { StallModel } from '../models/stall.js';

const fields = ['name', 'description', 'prepTimeMin', 'prepTimeMax', 'deliveryFee', 'minOrder',
  'category', 'cuisine', 'accentColor', 'address', 'latitude', 'longitude', 'isNew'] as const;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid catalog record');
  return value as Record<string, unknown>;
}

/** No database writes, account creation, password changes, reviews or fake ratings. */
export async function prepareExampleCatalog(input: unknown, vendorId: string, mediaOrigin: string) {
  if (!/^[a-f\d]{24}$/i.test(vendorId)) throw new Error('An existing vendor ObjectId is required');
  const origin = new URL(mediaOrigin);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('Media origin must be an HTTPS origin without credentials, paths or query parameters');
  }
  if (!Array.isArray(input) || !input.length || input.length > 500) throw new Error('Expected 1–500 example stalls');
  const ids = new Set<string>();
  const menuIds = new Set<string>();
  const imageUrl = (value: unknown): string => {
    if (typeof value !== 'string' || !/^\/preview-images\/[a-z\d-]+\.webp$/.test(value)) throw new Error('Invalid generated image path');
    return new URL(value, origin).href;
  };
  return Promise.all(input.map(async value => {
    const row = record(value);
    if (typeof row._id !== 'string' || !/^preview-stall-\d+$/.test(row._id) || ids.has(row._id)) throw new Error('Invalid or duplicate example stall ID');
    ids.add(row._id);
    if (typeof row.name !== 'string' || !row.name.trim() || row.name.length > 120) throw new Error('Invalid example stall name');
    if (!Array.isArray(row.menu) || !row.menu.length || row.menu.length > 500) throw new Error('Invalid example menu');
    const id = new ObjectId(createHash('sha256').update(`ehatid:example-catalog:v1:${row._id}`).digest('hex').slice(0, 24));
    const menu = row.menu.map(value => {
      const item = record(value);
      if (typeof item.id !== 'string' || !/^preview-food-\d+-\d+$/.test(item.id) || menuIds.has(item.id)) throw new Error('Invalid or duplicate example food ID');
      menuIds.add(item.id);
      if (typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price < 0) throw new Error('Invalid food price');
      return { id: item.id, stallId: id.toHexString(), name: item.name, description: item.description,
        price: item.price, category: item.category, image: imageUrl(item.image), available: item.available,
        popular: item.popular, options: item.options, addOns: item.addOns };
    });
    const document = new StallModel({
      ...Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])),
      _id: id, vendorId, image: imageUrl(row.image), logo: imageUrl(row.logo), menu,
      // Pickup details in the preview are fictional. Vendors open listings after editing them.
      active: false, rating: 0,
    });
    try { await document.validate(); }
    catch { throw new Error(`Invalid example stall: ${row.name}`); }
    if (document.prepTimeMax < document.prepTimeMin) throw new Error('Invalid preparation-time range');
    return document.toObject();
  }));
}

export type ExampleStall = Awaited<ReturnType<typeof prepareExampleCatalog>>[number];

export async function planExampleCatalog(db: Db, documents: ExampleStall[], session?: ClientSession) {
  if (!documents.length) throw new Error('Empty catalog import');
  const vendorIds = [...new Set(documents.map(document => document.vendorId))];
  const owners = await db.collection('users').find({ _id: { $in: vendorIds.map(id => new ObjectId(id)) },
    roles: 'vendor', 'roleStatus.vendor': 'approved' }, { projection: { _id: 1 }, ...(session ? { session } : {}) }).toArray();
  if (owners.length !== vendorIds.length) throw new Error('Every example needs an existing approved vendor owner');
  const existing = await db.collection('stalls').find({ $or: [
    { _id: { $in: documents.map(document => new ObjectId(String(document._id))) } },
    { name: { $in: documents.map(document => document.name) } },
  ] }, { projection: { _id: 1, name: 1 }, ...(session ? { session } : {}) })
    .collation({ locale: 'en', strength: 2 }).maxTimeMS(5000).toArray();
  const existingIds = new Set(existing.map(document => String(document._id)));
  const existingNames = new Set(existing.map(document => String(document.name).toLowerCase()));
  const create = documents.filter(document => !existingIds.has(String(document._id)) && !existingNames.has(document.name.toLowerCase()));
  return { create, preserved: documents.length - create.length };
}

/** Insert-only transaction: existing stalls, menus, users and orders are never rewritten. */
export async function applyExampleCatalog(client: MongoClient, db: Db, documents: ExampleStall[]) {
  const session = client.startSession();
  try {
    return await session.withTransaction(async () => {
      const plan = await planExampleCatalog(db, documents, session);
      const now = new Date();
      if (plan.create.length) await db.collection('stalls').insertMany(plan.create.map(document => ({ ...document, createdAt: now, updatedAt: now })), { session });
      return { inserted: plan.create.length, preserved: plan.preserved, menuItems: plan.create.reduce((sum, document) => sum + document.menu.length, 0) };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
  } finally {
    await session.endSession();
  }
}
