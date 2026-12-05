import assert from 'node:assert/strict';
import test from 'node:test';
import { canTransitionRideStatus } from '../types/domain';
import { estimateHaversineRoute } from './haversine';

test('estimateHaversineRoute calculates distance, ETA, and simulation transparency metadata', () => {
  // MG Road -> Koramangala (Bengaluru), ~4.8 km straight line
  const result = estimateHaversineRoute(
    { lat: 12.9756, lng: 77.6066 },
    { lat: 12.9352, lng: 77.6245 },
    28
  );

  assert.ok(result.straightLineKm > 4.0 && result.straightLineKm < 5.5);
  assert.ok(result.distanceKm > result.straightLineKm);
  assert.ok(result.estimatedDurationMin >= 1);
  assert.equal(result.simulation.isSimulated, true);
  assert.equal(result.simulation.routingSource, 'haversine-simulated');
});

test('canTransitionRideStatus enforces valid ride lifecycle transitions', () => {
  assert.equal(canTransitionRideStatus('REQUESTED', 'MATCHING'), true);
  assert.equal(canTransitionRideStatus('MATCHING', 'ACCEPTED'), true);
  assert.equal(canTransitionRideStatus('ACCEPTED', 'DRIVER_ARRIVED'), true);
  assert.equal(canTransitionRideStatus('DRIVER_ARRIVED', 'IN_PROGRESS'), true);
  assert.equal(canTransitionRideStatus('IN_PROGRESS', 'COMPLETED'), true);
  assert.equal(canTransitionRideStatus('COMPLETED', 'CANCELLED'), false);
  assert.equal(canTransitionRideStatus('REQUESTED', 'COMPLETED'), false);
});
