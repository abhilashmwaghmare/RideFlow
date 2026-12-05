import assert from 'node:assert/strict';
import test from 'node:test';
import { computeNextSimulatedStep } from '../simulator';

test('computeNextSimulatedStep advances coordinates smoothly toward a target', () => {
  const step = computeNextSimulatedStep(12.9716, 77.5946, 12.9816, 77.6046, 0.0012);
  assert.ok(step.lat > 12.9716);
  assert.ok(step.lng > 77.5946);
  assert.ok(step.headingDeg >= 0 && step.headingDeg <= 360);
  assert.ok(step.speedKmh > 0);
});

test('computeNextSimulatedStep snaps cleanly when within one step of target', () => {
  const step = computeNextSimulatedStep(12.9716, 77.5946, 12.9718, 77.5948, 0.002);
  assert.equal(step.lat, 12.9718);
  assert.equal(step.lng, 77.5948);
});
