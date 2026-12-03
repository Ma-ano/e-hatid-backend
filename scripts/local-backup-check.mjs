import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {MongoClient,BSON} from 'mongodb';
import {env} from '../dist/config/env.js';

assert.equal(env.nodeEnv,'development');
assert.equal(env.mongodbDatabase,'rider_app_local');
const toolsDir=process.env.EHATID_MONGO_TOOLS;
assert.ok(toolsDir,'Set EHATID_MONGO_TOOLS to the database tools bin directory');
const backupDir=join(process.env.LOCALAPPDATA || process.env.TMPDIR || '/tmp','EhatidDev','backups');
await mkdir(backupDir,{recursive:true});
const token=randomUUID().replaceAll('-','');
const archive=join(backupDir,`local-${token}.archive.gz`);
const target=`rider_app_restore_${token}`;
const uri='mongodb://127.0.0.1:27017';
const client=new MongoClient(uri);
const exe=process.platform === 'win32' ? '.exe' : '';
function run(name,args) {
  const result=spawnSync(join(toolsDir,name+exe),args,{encoding:'utf8',timeout:120000});
  if(result.error || result.status !== 0) throw new Error(`${name} failed: ${result.error?.message || result.stderr}`);
}
async function digest(collection) {
  const hash=createHash('sha256');
  for await(const document of collection.find().sort({_id:1})) hash.update(BSON.EJSON.stringify(document));
  return hash.digest('hex');
}
await client.connect();
let createdTarget=false;
try {
  assert.equal((await client.db(target).listCollections().toArray()).length,0);
  run('mongodump',[`--uri=${uri}`,'--db=rider_app_local',`--archive=${archive}`,'--gzip']);
  createdTarget=true;
  run('mongorestore',[`--uri=${uri}`,`--archive=${archive}`,'--gzip','--nsInclude=rider_app_local.*','--nsFrom=rider_app_local.*',`--nsTo=${target}.*`]);
  const collections=await client.db('rider_app_local').listCollections({type:'collection'}).toArray();
  for(const {name} of collections) {
    const source=client.db('rider_app_local').collection(name),restored=client.db(target).collection(name);
    assert.equal(await digest(source),await digest(restored),`Document checksum mismatch: ${name}`);
    const indexes=async collection=>(await collection.listIndexes().toArray())
      .map(index=>({...index,key:Object.entries(index.key)})).sort((a,b)=>a.name.localeCompare(b.name));
    assert.deepEqual(await indexes(restored),await indexes(source),`Index mismatch: ${name}`);
  }
  console.log(`PASS: restored ${collections.length} collections; document checksums and index definitions match`);
  console.log(`Local backup retained at ${archive}`);
} finally {
  // Only this run's randomly named loopback restore database can be removed.
  if(createdTarget) await client.db(target).dropDatabase();
  await client.close();
}
