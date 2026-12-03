import { HttpError } from '../middlewares/errorHandler.js';
import { parsePsgcSelection, type PsgcSelection } from './psgcSelection.js';

export const ADDRESS_KEYS = ['houseNo', 'building', 'street', 'barangay', 'city', 'province', 'zipCode', 'landmark'] as const;
export type AddressFields = Record<typeof ADDRESS_KEYS[number], string> & { psgc?: PsgcSelection | null };

export function parseAddressFields(value: unknown): AddressFields | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Invalid address fields');
  const input = value as Record<string, unknown>;
  const result = {} as AddressFields;
  if ('psgc' in input) result.psgc = parsePsgcSelection(input.psgc);
  for (const key of ADDRESS_KEYS) {
    if (typeof input[key] !== 'string' || input[key].length > 200) throw new HttpError(400, `Invalid address field: ${key}`);
    result[key] = input[key].trim();
  }
  for (const key of ['houseNo', 'street', 'barangay', 'city', 'province'] as const) {
    if (!result[key]) throw new HttpError(400, `Address requires ${key}`);
  }
  if (result.zipCode && !/^\d{4}$/.test(result.zipCode)) throw new HttpError(400, 'Postal code must contain four digits');
  return result;
}

export function formatAddress(fields: AddressFields): string {
  return ADDRESS_KEYS.filter(key => key !== 'landmark').map(key => fields[key]).filter(Boolean).join(', ');
}
