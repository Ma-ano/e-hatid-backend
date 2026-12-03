import assert from 'node:assert/strict';
import test from 'node:test';
import { assertPsgcHierarchy, parsePsgcSelection } from '../services/psgcSelection.js';

const selection = { regionCode: '1300000000', provinceCode: '', cityCode: '1380600000', districtCode: '1380601000', barangayCode: '1380601001' };
const records = [
  { psgcCode: selection.regionCode, parentPsgcCode: '', geographicLevel: 'region', displayName: 'NCR' },
  { psgcCode: selection.cityCode, parentPsgcCode: selection.regionCode, geographicLevel: 'city', displayName: 'Manila' },
  { psgcCode: selection.districtCode, parentPsgcCode: selection.cityCode, geographicLevel: 'submunicipality', displayName: 'District' },
  { psgcCode: selection.barangayCode, parentPsgcCode: selection.districtCode, geographicLevel: 'barangay', displayName: 'Barangay' },
];
test('PSGC identity retains district hierarchy without a province', () => {
  assert.deepEqual(parsePsgcSelection(selection), selection);
  assert.doesNotThrow(() => assertPsgcHierarchy(selection, records));
});
test('PSGC rejects wrong parent, omitted district, missing records and invalid codes', () => {
  assert.throws(() => assertPsgcHierarchy({ ...selection, districtCode: '' }, records));
  assert.throws(() => assertPsgcHierarchy(selection, records.slice(0, 3)));
  assert.throws(() => assertPsgcHierarchy(selection, records.map(item => item.geographicLevel === 'barangay' ? { ...item, parentPsgcCode: '9999999999' } : item)));
  assert.throws(() => parsePsgcSelection({ ...selection, cityCode: 'invalid' }));
});
