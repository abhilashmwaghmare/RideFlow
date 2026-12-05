import assert from 'node:assert/strict';
import test from 'node:test';
import { driverStatusSchema, onboardDriverSchema } from '../routes';

test('onboardDriverSchema validates license and vehicle payload', () => {
  const result = onboardDriverSchema.safeParse({
    licenseNumber: 'RF-DL-2026-9999',
    licenseExpiry: '2030-01-01',
    vehicle: {
      make: 'Toyota',
      model: 'Camry',
      year: 2023,
      color: 'White',
      plateNumber: 'KA01AB1234',
      vehicleClass: 'COMFORT',
      capacity: 4,
    },
  });
  assert.equal(result.success, true);
});

test('driverStatusSchema validates simulated GPS coordinates with online toggle', () => {
  const result = driverStatusSchema.safeParse({
    isOnline: true,
    lat: 12.9716,
    lng: 77.5946,
    isSimulatedLocation: true,
  });
  assert.equal(result.success, true);
});
