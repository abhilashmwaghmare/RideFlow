import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTargetUrl } from '../proxy';

test('buildTargetUrl joins upstream base, prefix, and query strings cleanly', () => {
  assert.equal(
    buildTargetUrl('http://user-service:8002', '/users', '/me'),
    'http://user-service:8002/users/me'
  );
  assert.equal(
    buildTargetUrl('http://driver-service:8003/', '/drivers/', '/?verificationStatus=pending'),
    'http://driver-service:8003/drivers/?verificationStatus=pending'
  );
  assert.equal(
    buildTargetUrl('http://ride-booking-service:8004', '/rides', '/'),
    'http://ride-booking-service:8004/rides'
  );
});
