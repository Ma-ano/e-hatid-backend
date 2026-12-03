import {readdir} from 'node:fs/promises';
import mongoose from 'mongoose';
import {connectToDatabase,disconnectFromDatabase} from '../config/db.js';

const directory = new URL('../models/',import.meta.url);
for (const name of await readdir(directory)) {
  if (name.endsWith('.js')) await import(new URL(name,directory).href);
}
await connectToDatabase();
try {
  for (const model of Object.values(mongoose.models)) {
    // createIndexes adds declared indexes; unlike syncIndexes it never drops
    // existing indexes. Duplicate data causes a failed release, not deletion.
    await model.createIndexes();
    console.log(`[indexes] ensured ${model.modelName}`);
  }
} finally { await disconnectFromDatabase(); }
