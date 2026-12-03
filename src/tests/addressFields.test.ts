import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAddressFields, formatAddress } from '../services/addressFields.js';
import { UserModel } from '../models/user.js';

const fixture = {
  houseNo: '12', building: '', street: 'Rizal Street, Extension', barangay: 'San Jose',
  city: 'Quezon City', province: 'Metro Manila', zipCode: '', landmark: 'Blue gate',
};

test('structured addresses retain optional blanks, embedded commas and landmarks through schema serialization', () => {
  const fields = parseAddressFields(fixture)!;
  const doc = new UserModel({ name: 'Test', email: 'test@example.invalid', addresses: [{
    id: 'test-address', fullAddress: formatAddress(fields), fields,
  }] });
  const stored = doc.toObject().addresses[0]!;
  assert.deepEqual(stored.fields, fixture);
  assert.equal(stored.fullAddress, '12, Rizal Street, Extension, San Jose, Quezon City, Metro Manila');
});

test('legacy payloads remain optional and invalid structured payloads fail validation', () => {
  assert.equal(parseAddressFields(undefined), undefined);
  for (const value of [null, [], {}, { ...fixture, city: '' }, { ...fixture, street: 12 }, { ...fixture, zipCode: 'abc' }]) {
    assert.throws(() => parseAddressFields(value));
  }
});
