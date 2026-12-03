import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';

const root=new URL('../',import.meta.url);
const config=dotenv.parse(await readFile(new URL('.env',root)));
config.NODE_ENV='production';
if(!config.JWT_SECRET || config.JWT_SECRET.length<32) {
  throw new Error('Existing production JWT_SECRET is missing or weak. Supply a strong value deliberately; this helper will not rotate existing sessions.');
}
if(!config.GEO_API_KEY || config.GEO_API_KEY.length<32) config.GEO_API_KEY=randomBytes(32).toString('hex');
for(const key of ['MONGODB_URI','MONGODB_DATABASE','CLIENT_ORIGIN','SMTP_HOST','SMTP_USER','SMTP_PASS','SMTP_FROM']) {
  if(!config[key]) throw new Error(`Existing production setting ${key} is missing`);
}
config.PUBLIC_SITE_URL ||= config.CLIENT_ORIGIN;
config.TRUST_PROXY_HOPS ||= '1';
const target=new URL('.env.production',root);
const text='# Private production configuration. Never commit this file.\n'
  +'# Set NODE_ENV=production externally when starting the production server.\n'
  +'# Use this GEO_API_KEY on both the backend and private geo service.\n'
  +Object.entries(config).map(([key,value])=>`${key}=${JSON.stringify(value)}`).join('\n')+'\n';
const parsed=dotenv.parse(text);
if(Object.entries(config).some(([key,value])=>parsed[key]!==value)) {
  throw new Error('Configuration contains values that cannot be copied safely. Create .env.production manually; no file was written.');
}
try {
  await writeFile(target,text,{flag:'wx',mode:0o600});
} catch(error) {
  if(error.code!=='EEXIST') throw error;
  console.error('.env.production already exists; it was not changed. Edit that private file deliberately.');
  process.exit(1);
}
console.log(`Created ${fileURLToPath(target)} without printing secret values`);
console.log('Existing .env and .env.local are unchanged. Verify Atlas connectivity before deployment.');
