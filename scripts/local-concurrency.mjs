import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mongoose from 'mongoose';
import {env} from '../dist/config/env.js';
import {disconnectFromDatabase} from '../dist/config/db.js';
import {createApp} from '../dist/app.js';
import {PromoModel} from '../dist/models/promo.js';
import {PromoRedemptionModel} from '../dist/models/promoRedemption.js';
import {OrderModel} from '../dist/models/order.js';
import {NotificationModel} from '../dist/models/notification.js';
import {reservePromoUse} from '../dist/services/promoService.js';
import {UserModel} from '../dist/models/user.js';
import {StallModel} from '../dist/models/stall.js';
import bcrypt from 'bcryptjs';
import {sweepExpiredPendingOrders} from '../dist/services/orderLifecycleService.js';

assert.equal(env.nodeEnv,'development');
assert.equal(env.mongodbDatabase,'rider_app_local');
const scratchDatabase=`rider_app_test_${randomUUID().replaceAll('-','')}`;
await mongoose.connect(env.mongodbUri,{dbName:scratchDatabase});
await Promise.all(Object.values(mongoose.models).map(model=>model.init()));
const server = createApp().listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const prefix = `concurrency-${randomUUID()}`;
const temporaryEmail=`${prefix}@example.test`;
const promoCodes = [];
function account() {
  let cookie='',csrf='';
  return async (path,method='GET',body,headers={}) => {
    const response = await fetch(base+path,{method,signal:AbortSignal.timeout(30000),
      headers:{'content-type':'application/json',cookie,'x-csrf-token':csrf,...headers},
      ...(body === undefined ? {} : {body:JSON.stringify(body)})});
    const result = await response.json();
    if (result.csrfToken) { csrf=result.csrfToken; cookie=response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '); }
    return {...result,status:response.status};
  };
}
const customer=account(),vendor=account(),other=account(),rider=account(),secondRider=account();
async function promo(options={}) {
  const code=`C${randomUUID().replaceAll('-','').slice(0,20)}`.toUpperCase();
  promoCodes.push(code);
  return PromoModel.create({code,type:'fixed',value:1,usageLimit:2,perUserLimit:0,...options});
}
try {
  assert.equal((await customer('/health/ready')).status,200,'Replica set readiness');
  const passwordHash=await bcrypt.hash('password123',4);
  let vendorId;
  for(const email of ['customer','vendor','vendor2','rider']) {
    const role=email.startsWith('vendor') ? 'vendor' : email==='rider' ? 'rider' : 'customer';
    const fixture=await UserModel.create({name:email,email:`${email}@ehatid.com`,passwordHash,emailVerified:true,roles:role==='customer'?['customer']:['customer',role],role,activeRole:role,roleStatus:{customer:'approved',[role]:'approved'}});
    if(email==='vendor') vendorId=String(fixture._id);
  }
  await StallModel.create({name:'Concurrency fixture',vendorId,minOrder:100,menu:[{id:'test-item',name:'Fixture meal',price:100}]});
  for (const [request,email] of [[customer,'customer'],[vendor,'vendor'],[other,'vendor2'],[rider,'rider']]) {
    assert.equal((await request('/auth/login','POST',{email:`${email}@ehatid.com`,password:'password123'})).status,200);
  }
  const stall=(await vendor('/stalls/mine')).data[0];
  const item=stall.menu.find(x=>x.available !== false && !(x.options??[]).some(g=>g.required));
  const payload={stallId:stall._id,items:[{menuItemId:String(item.id),quantity:Math.max(1,Math.ceil(stall.minOrder/item.price))}],deliveryAddress:'Local concurrency test',paymentMethod:'cod'};
  const create=(key,extra={})=>customer('/orders','POST',{...payload,...extra},{'x-idempotency-key':key});
  const sameKey=`${prefix}-same`;
  const replays=await Promise.all(Array.from({length:3},()=>create(sameKey)));
  assert.ok(replays.every(x=>[200,201].includes(x.status)),JSON.stringify(replays));
  assert.equal(new Set(replays.map(x=>x.data._id)).size,1);
  assert.equal(await OrderModel.countDocuments({idempotencyKey:sameKey}),1);
  const order=replays[0].data;
  assert.equal(await NotificationModel.countDocuments({orderId:order._id,vendorId:stall.vendorId}),1);
  assert.equal((await other(`/orders/${order._id}`)).status,403);
  console.log('PASS: concurrent retries create one order and one durable vendor notification; foreign access denied');

  const globalPromo=await promo();
  const globalResults=await Promise.all(Array.from({length:3},(_,i)=>create(`${prefix}-global-${i}`,{promoCode:globalPromo.code})));
  assert.equal(globalResults.filter(x=>x.status===201).length,2,JSON.stringify(globalResults));
  assert.equal((await PromoModel.findById(globalPromo._id)).usedCount,2);
  assert.equal(await OrderModel.countDocuments({promoCode:globalPromo.code}),2);
  const userPromo=await promo({usageLimit:10,perUserLimit:1});
  const userResults=await Promise.all([0,1].map(i=>create(`${prefix}-user-${i}`,{promoCode:userPromo.code})));
  assert.equal(userResults.filter(x=>x.status===201).length,1,JSON.stringify(userResults));
  assert.equal((await PromoModel.findById(userPromo._id)).usedCount,1);
  console.log('PASS: concurrent global and per-user promo limits agree with committed orders');

  const rollbackPromo=await promo({perUserLimit:1});
  await assert.rejects(mongoose.connection.transaction(async session=>{
    await reservePromoUse(rollbackPromo.toObject(),order.userId,session);
    await NotificationModel.create([{userId:order.userId,message:prefix,orderId:prefix}],{session});
    throw new Error('Injected failure before order commit');
  }),/Injected failure/);
  assert.equal((await PromoModel.findById(rollbackPromo._id)).usedCount,0);
  assert.equal(await PromoRedemptionModel.countDocuments({promoId:String(rollbackPromo._id)}),0);
  assert.equal(await NotificationModel.countDocuments({orderId:prefix}),0);
  console.log('PASS: injected transaction failure rolls back promo counters and notification');

  for (const status of ['accepted','preparing','ready']) assert.equal((await vendor(`/orders/${order._id}/status`,'PUT',{status})).status,200);
  const previous=(await rider('/users/me')).data.available === true;
  await UserModel.create({email:temporaryEmail,name:'Temporary rider',passwordHash:await bcrypt.hash('test-only-password',4),emailVerified:true,roles:['customer','rider'],role:'rider',activeRole:'rider',roleStatus:{customer:'approved',rider:'approved'},available:true});
  assert.equal((await secondRider('/auth/login','POST',{email:temporaryEmail,password:'test-only-password'})).status,200);
  try {
    await rider('/users/me/availability','PUT',{available:true});
    const claims=await Promise.all([rider,secondRider].map(request=>request(`/orders/${order._id}/status`,'PUT',{status:'delivering'})));
    assert.equal(claims.filter(x=>x.status===200).length,1,JSON.stringify(claims));
    assert.equal(await NotificationModel.countDocuments({orderId:order._id,message:/on the way/}),1);
  } finally { await rider('/users/me/availability','PUT',{available:previous}); }
  console.log('PASS: concurrent delivery claims commit once with one customer notification');
  const expiring=await create(`${prefix}-expiry`);
  assert.equal(expiring.status,201);
  await OrderModel.collection.updateOne({_id:new mongoose.Types.ObjectId(expiring.data._id)},{$set:{createdAt:new Date(0)}});
  await Promise.all([sweepExpiredPendingOrders(),sweepExpiredPendingOrders()]);
  assert.equal((await OrderModel.findById(expiring.data._id)).status,'cancelled');
  assert.equal(await NotificationModel.countDocuments({orderId:expiring.data._id,message:/auto-cancelled/}),1);
  console.log('PASS: concurrent lifecycle sweeps cancel once and persist one notification');
} finally {
  await new Promise(resolve=>server.close(resolve));
  assert.equal(mongoose.connection.name,scratchDatabase);
  await mongoose.connection.dropDatabase();
  await disconnectFromDatabase();
}
