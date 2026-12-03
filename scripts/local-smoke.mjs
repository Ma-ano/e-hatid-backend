import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { env } from '../dist/config/env.js';

// This runner intentionally accepts no remote URL or production credentials.
assert.equal(env.nodeEnv, 'development');
assert.equal(env.mongodbDatabase, 'rider_app_local');
const base = `http://127.0.0.1:${env.port}/api`;
function client() {
  const cookies = new Map();
  let csrf = '';
  return async (path, method = 'GET', body, expected = 200, extra = {}) => {
    const response = await fetch(base + path, {
      method, signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', cookie: [...cookies].map(([k,v]) => `${k}=${v}`).join('; '), 'x-csrf-token': csrf, ...extra },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      const index = pair.indexOf('=');
      cookies.set(pair.slice(0,index), pair.slice(index+1));
    }
    const result = await response.json();
    assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
    if (result.csrfToken) csrf = result.csrfToken;
    return result.data;
  };
}
const customer = client(), vendor = client(), otherVendor = client(), rider = client();
for (const [request, email] of [[customer,'customer'],[vendor,'vendor'],[otherVendor,'vendor2'],[rider,'rider']]) {
  await request('/auth/login','POST',{ email: `${email}@ehatid.com`, password:'password123' });
}
console.log('PASS: four demo accounts authenticate');
const city = (await customer('/locations/search?q=Quezon&level=city')).find(x => x.displayName === 'Quezon City');
assert.ok(city);
const barangay = (await customer(`/locations/code/${city.psgcCode}/children`))[0];
const fields = { houseNo:'$Unit 4, Block 2', building:'', street:'Test Street', barangay:barangay.displayName, city:city.displayName, province:'Metro Manila', zipCode:'1100', landmark:'Blue gate', psgc: { regionCode:city.regionPsgcCode, provinceCode:city.provincePsgcCode, cityCode:city.psgcCode, districtCode:'', barangayCode:barangay.psgcCode } };
let address;
try {
  const preciseCoordinates = [121.0232345,14.5561234];
  address = await customer('/users/me/addresses','POST',{ fields, location:{type:'Point',coordinates:preciseCoordinates}, deliveryInstructions:'Call on arrival' },201);
  const saved = (await customer('/users/me/addresses')).find(x=>x.id === address.id);
  assert.deepEqual(saved.fields, fields);
  assert.deepEqual(saved.location.coordinates,preciseCoordinates);
  assert.equal(saved.deliveryInstructions,'Call on arrival');
  await customer('/users/me/addresses','POST',{fields:{...fields,psgc:{...fields.psgc,regionCode:'0100000000'}}},400);
  await otherVendor(`/users/me/addresses/${address.id}`,'PUT',{fields},404);
  await customer(`/users/me/addresses/${address.id}`,'PUT',{fields:{...fields,street:'Changed Street'}});
  assert.equal((await customer('/users/me/addresses')).find(x=>x.id===address.id).location,null);
  const manualFields = {...fields,psgc:null,city:'Makati City',barangay:'San Lorenzo'};
  await customer(`/users/me/addresses/${address.id}`,'PUT',{fields:manualFields,location:{type:'Point',coordinates:preciseCoordinates}});
  const manual = (await customer('/users/me/addresses')).find(x=>x.id===address.id);
  assert.deepEqual(manual.fields,manualFields);
  assert.deepEqual(manual.location.coordinates,preciseCoordinates);
  console.log('PASS: structured fields and PSGC roundtrip; invalid hierarchy and foreign ownership rejected; changed address clears pin');
} finally {
  if (address) await customer(`/users/me/addresses/${address.id}`,'DELETE');
}
const stalls = await vendor('/stalls/mine');
const stall = stalls[0];
assert.ok(stall);
await customer(`/stalls/${stall._id}`,'PUT',{name:stall.name},403);
await vendor(`/stalls/${stall._id}`,'PUT',{name:stall.name},403,{'x-csrf-token':''});
await otherVendor(`/stalls/${stall._id}`,'PUT',{name:stall.name},403);
await vendor(`/stalls/${stall._id}`,'PUT',{name:stall.name});
console.log('PASS: stall owner updates; customer and other vendor denied');
const item = stall.menu.find(x => x.available !== false && !(x.options ?? []).some(g=>g.required));
assert.ok(item);
const quantity = Math.max(1, Math.ceil(stall.minOrder / item.price));
const payload = { stallId:stall._id,items:[{menuItemId:String(item.id),quantity,price:0}],deliveryAddress:'Local smoke test',customerLatitude:14.63,customerLongitude:121.04,paymentMethod:'cod' };
const headers = {'x-idempotency-key':`smoke-${randomUUID()}`};
const order = await customer('/orders','POST',payload,201,headers);
assert.equal(order.items[0].price,item.price);
const duplicate = await customer('/orders','POST',payload,200,headers);
assert.equal(duplicate._id,order._id);
await customer('/orders','POST',{...payload,notes:'different'},409,headers);
await otherVendor(`/orders/${order._id}/status`,'PUT',{status:'accepted'},403);
for (const status of ['accepted','preparing','ready']) await vendor(`/orders/${order._id}/status`,'PUT',{status});
const riderProfile = await rider('/users/me');
try {
  await rider('/users/me/availability','PUT',{available:false});
  await rider(`/orders/${order._id}/status`,'PUT',{status:'delivering'},403);
  await rider('/users/me/availability','PUT',{available:true});
  await rider(`/orders/${order._id}/status`,'PUT',{status:'delivering'});
  await rider(`/orders/${order._id}/status`,'PUT',{status:'delivered'});
} finally {
  await rider('/users/me/availability','PUT',{available:riderProfile.available === true});
}
assert.equal((await customer(`/orders/${order._id}`)).status,'delivered');
console.log('PASS: server pricing, duplicate replay/conflict, vendor preparation, rider claim and delivery');
console.log(`Local demo order retained for inspection: ${order._id}`);
