import assert from 'node:assert/strict';
import test from 'node:test';
import { computeFareFromRule, createRideSchema } from '../routes';

test('computeFareFromRule enforces minimum fare and surge multiplier', () => {
  const rule = {
    base_fare: 2.5,
    per_km_rate: 1.15,
    per_minute_rate: 0.25,
    minimum_fare: 4.5,
    surge_multiplier: 1.5,
  };

  // Very short ride should clamp to minimum_fare
  assert.equal(computeFareFromRule({ ...rule, surge_multiplier: 1.0 }, 0.5, 2), 4.5);
  // 10 km, 20 min at 1.5x surge: (2.5 + 11.5 + 5.0) * 1.5 = 28.5
  assert.equal(computeFareFromRule(rule, 10, 20), 28.5);
});

test('createRideSchema validates pickup and dropoff coordinates', () => {
  const parsed = createRideSchema.safeParse({
    vehicleClass: 'ECONOMY',
    pickupAddress: 'MG Road, Bengaluru',
    pickupLocation: { lat: 12.9756, lng: 77.6066 },
    dropoffAddress: 'Koramangala, Bengaluru',
    dropoffLocation: { lat: 12.9352, lng: 77.6245 },
  });
  assert.equal(parsed.success, true);
});
