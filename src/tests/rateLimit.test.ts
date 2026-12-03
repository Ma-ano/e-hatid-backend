import assert from 'node:assert/strict';
import {test} from 'node:test';
import express from 'express';
import {rateLimit} from '../middlewares/rateLimit.js';
import {errorHandler} from '../middlewares/errorHandler.js';

test('router-wide limits cannot be bypassed by changing resource IDs',async()=>{
  const app=express();
  app.use('/locations',rateLimit({max:2,windowMs:10000}));
  app.get('/locations/:code',(_req,res)=>{res.json({ok:true})});
  app.use(errorHandler);
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    const base=`http://127.0.0.1:${address.port}/locations`;
    assert.equal((await fetch(`${base}/one`)).status,200);
    assert.equal((await fetch(`${base}/two`)).status,200);
    const limited=await fetch(`${base}/three`);
    assert.equal(limited.status,429);
    assert.ok(Number(limited.headers.get('retry-after'))>0);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()))}
});
