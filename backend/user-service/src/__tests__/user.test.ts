import assert from 'node:assert/strict';
import test from 'node:test';
import { updateProfileSchema } from '../routes';

test('updateProfileSchema validates valid homeLocation coordinates and payment method', () => {
  const parsed = updateProfileSchema.safeParse({
    fullName: 'Alice Nair',
    defaultPaymentMethod: 'SIMULATED_WALLET',
    homeLocation: { lat: 12.9756, lng: 77.6066 },
  });
  assert.equal(parsed.success, true);
});

test('updateProfileSchema rejects out-of-range coordinates', () => {
  const parsed = updateProfileSchema.safeParse({
    homeLocation: { lat: 95, lng: 200 },
  });
  assert.equal(parsed.success, false);
});
