import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('test mode uses isolated loopback MongoDB without production env fallback', () => {
  const clean: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test' };
  for (const key of ['MONGODB_URI', 'MONGODB_DATABASE', 'EHATID_ENV_FILE']) delete clean[key];
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { env } from './dist/config/env.js';
    if(env.mongodbDatabase !== 'rider_app_test' || env.mongodbUri !== 'mongodb://127.0.0.1:27017') process.exit(1);
  `], { env: clean, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('test mode rejects remote database configuration', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', "import './dist/config/env.js'"], {
    env: { ...process.env, NODE_ENV: 'test', MONGODB_URI: 'mongodb+srv://invalid.example', MONGODB_DATABASE: 'rider_app_test' },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Local\/test execution requires loopback MongoDB/);
});
