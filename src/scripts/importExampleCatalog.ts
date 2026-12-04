import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { prepareExampleCatalog, planExampleCatalog, applyExampleCatalog } from '../services/exampleCatalogImport.js';

const args = process.argv.slice(2);
function argument(name: string): string {
  const value = args[args.indexOf(name) + 1];
  if (!args.includes(name) || !value || value.startsWith('--')) throw new Error(`Required argument: ${name}`);
  return value;
}

async function run(): Promise<void> {
  const catalogFile = resolve(argument('--catalog'));
  const documents = await prepareExampleCatalog(JSON.parse(await readFile(catalogFile, 'utf8')), argument('--vendor-id'), argument('--media-origin'));
  if (args.includes('--production')) process.env.NODE_ENV = 'production';
  const { env } = await import('../config/env.js');
  const target = `${new URL(env.mongodbUri).hostname}/${env.mongodbDatabase}`;
  if (env.isProduction && argument('--expected-target') !== target) throw new Error('The expected production target does not match the configured database');
  const client = new MongoClient(env.mongodbUri, { serverSelectionTimeoutMS: 10000, maxPoolSize: 3 });
  try {
    await client.connect();
    const db = client.db(env.mongodbDatabase);
    const plan = await planExampleCatalog(db, documents);
    console.log(JSON.stringify({ mode: args.includes('--apply') ? 'apply' : 'dry-run', target, create: plan.create.length, preserve: plan.preserved,
      menuItems: plan.create.reduce((sum, document) => sum + document.menu.length, 0), initiallyClosed: true }));
    if (!args.includes('--apply')) return;
    // Native mongodump/restore backup must already exist before a production write.
    // Refuse a directory or empty file; this script never resets a database.
    const backupFile = resolve(argument('--backup-file'));
    const backupHandle = await open(backupFile, 'r');
    try {
      const header = Buffer.alloc(3);
      await backupHandle.read(header, 0, 3, 0);
      if ((await backupHandle.stat()).size < 20 || !header.equals(Buffer.from([0x1f, 0x8b, 0x08]))) {
        throw new Error('A gzip-compressed pre-import mongodump archive is required');
      }
    } finally { await backupHandle.close(); }
    const backupHash = createHash('sha256');
    for await (const chunk of createReadStream(backupFile)) backupHash.update(chunk);
    const receiptDirectory = resolve(argument('--receipt-dir'));
    await mkdir(receiptDirectory, { recursive: true });
    const receiptFile = join(receiptDirectory, `example-catalog-${randomUUID()}.json`);
    const receipt = { target, backupFile, backupSha256: backupHash.digest('hex'), catalogSha256: createHash('sha256').update(await readFile(catalogFile)).digest('hex'),
      plannedIds: plan.create.map(document => String(document._id)), startedAt: new Date().toISOString() };
    // Persist the planned IDs before the transaction for recovery after interruption.
    await writeFile(receiptFile, JSON.stringify(receipt, null, 2), { flag: 'wx' });
    const result = await applyExampleCatalog(client, db, documents);
    try {
      await writeFile(receiptFile, JSON.stringify({ ...receipt, result, completedAt: new Date().toISOString() }, null, 2));
    } catch {
      console.error('The import committed, but the completion receipt could not be saved. The pre-import receipt contains the IDs; retrying will preserve them.');
      process.exitCode = 1;
    }
    console.log(JSON.stringify({ ...result, committed: true, receiptFile }));
  } finally {
    await client.close();
  }
}

run().catch(error => {
  // Driver errors can embed connection details. Log only safe validation errors.
  const message = error instanceof Error && !error.name.startsWith('Mongo') ? error.message : 'Database connection or import failed; inspect the private deployment configuration';
  console.error(message);
  process.exitCode = 1;
});
