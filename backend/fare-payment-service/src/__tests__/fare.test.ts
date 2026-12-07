import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDetailedFare, generateReceiptNumber } from '../fareEngine';

test('calculateDetailedFare computes itemized breakdown with minimum fare and simulation metadata', () => {
  const rule = {
    vehicle_class: 'COMFORT',
    currency: 'USD',
    base_fare: 4.0,
    per_km_rate: 1.65,
    per_minute_rate: 0.35,
    minimum_fare: 6.5,
    cancellation_fee: 3.0,
    surge_multiplier: 1.2,
  };

  const breakdown = calculateDetailedFare(rule, 8, 16);
  // 4.0 + 13.2 + 5.6 = 22.8 * 1.2 = 27.36
  assert.equal(breakdown.distanceCharge, 13.2);
  assert.equal(breakdown.timeCharge, 5.6);
  assert.equal(breakdown.totalFare, 27.36);
  assert.equal(breakdown.minimumFareApplied, false);
  assert.equal(breakdown.isSimulatedRoute, true);
  assert.equal(breakdown.routingSource, 'haversine-simulated');
});

test('generateReceiptNumber follows RF-RCPT-YYYYMMDD-XXXXXX format', () => {
  const receipt = generateReceiptNumber();
  assert.match(receipt, /^RF-RCPT-\d{8}-[A-F0-9]{6}$/);
});
