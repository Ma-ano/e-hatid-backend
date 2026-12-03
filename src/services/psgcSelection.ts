import { Schema } from 'mongoose';
import { HttpError } from '../middlewares/errorHandler.js';
import { GeographicLocationModel } from '../models/geographicLocation.js';

const keys = ['regionCode', 'provinceCode', 'cityCode', 'districtCode', 'barangayCode'] as const;
export type PsgcSelection = Record<typeof keys[number], string>;
export const psgcSelectionSchema = new Schema({
  regionCode: String, provinceCode: String, cityCode: String, districtCode: String, barangayCode: String,
}, { _id: false });

export function parsePsgcSelection(value: unknown): PsgcSelection | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Invalid PSGC selection');
  const input = value as Record<string, unknown>;
  const result = {} as PsgcSelection;
  for (const key of keys) {
    const code = input[key];
    if (typeof code !== 'string' || !(key === 'provinceCode' || key === 'districtCode' ? /^(\d{10})?$/ : /^\d{10}$/).test(code)) {
      throw new HttpError(400, `Invalid PSGC ${key}`);
    }
    result[key] = code;
  }
  return result;
}

interface LocationIdentity { psgcCode: string; parentPsgcCode: string; geographicLevel: string; displayName: string }
export function assertPsgcHierarchy(selection: PsgcSelection, records: LocationIdentity[]): void {
  const chain = [selection.regionCode, selection.provinceCode, selection.cityCode, selection.districtCode, selection.barangayCode].filter(Boolean);
  const expected = [['region'], ['province'], ['city', 'municipality'], ['submunicipality'], ['barangay']];
  const codes = keys.map(key => selection[key]);
  codes.forEach((code, index) => {
    if (!code) return;
    const record = records.find(item => item.psgcCode === code);
    const position = chain.indexOf(code);
    if (!record || !expected[index]!.includes(record.geographicLevel) ||
      (position > 0 && record.parentPsgcCode !== chain[position - 1])) {
      throw new HttpError(400, 'The selected PSGC locations do not form a valid address');
    }
  });
}

export async function validatePsgcSelection(value: unknown): Promise<PsgcSelection | null> {
  const selection = parsePsgcSelection(value);
  if (!selection) return null;
  const records = await GeographicLocationModel.find({ psgcCode: { $in: Object.values(selection).filter(Boolean) }, isActive: true })
    .select('psgcCode parentPsgcCode geographicLevel displayName').lean();
  assertPsgcHierarchy(selection, records);
  return selection;
}
