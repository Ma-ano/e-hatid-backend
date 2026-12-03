import assert from 'node:assert/strict';
import {MongoClient} from 'mongodb';
import {env} from '../dist/config/env.js';

assert.equal(env.nodeEnv,'development');
assert.equal(env.mongodbDatabase,'rider_app_local');
const client = new MongoClient('mongodb://127.0.0.1:27017/?directConnection=true');
try {
  await client.connect();
  const admin=client.db('admin');
  try { await admin.command({replSetInitiate:{_id:'ehatid-local',members:[{_id:0,host:'127.0.0.1:27017'}]}}); }
  catch(error) { if (error.codeName !== 'AlreadyInitialized') throw error; }
  const deadline=Date.now()+30000;
  while(Date.now()<deadline) {
    const info=await admin.command({hello:1});
    if(info.isWritablePrimary && info.setName) { console.log('Local MongoDB replica set ready'); process.exitCode=0; break; }
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  if (Date.now()>=deadline) throw new Error('Local primary election did not finish in 30 seconds');
} finally { await client.close(); }
