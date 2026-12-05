import assert from 'node:assert/strict';
import test from 'node:test';
import { formatStatusCopy } from '../eventHandlers';

test('formatStatusCopy maps ride statuses to human-readable push alert copy', () => {
  assert.equal(formatStatusCopy('ACCEPTED').title, 'Driver Assigned');
  assert.equal(formatStatusCopy('DRIVER_ARRIVED').title, 'Driver Arrived');
  assert.equal(formatStatusCopy('IN_PROGRESS').title, 'Trip Started');
  assert.equal(formatStatusCopy('COMPLETED').title, 'Trip Completed');
  assert.equal(formatStatusCopy('CANCELLED').title, 'Ride Cancelled');
});
