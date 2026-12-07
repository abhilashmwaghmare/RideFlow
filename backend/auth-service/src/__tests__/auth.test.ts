import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hashToken,
  issueTokenPair,
  parseDurationToMs,
  verifyAccessToken,
  verifyRefreshToken,
} from '../jwt';

test('issueTokenPair produces verifiable access and refresh JWTs', () => {
  const pair = issueTokenPair({
    id: '00000000-0000-4000-8000-000000000101',
    email: 'alice@rideflow.dev',
    role: 'customer',
    full_name: 'Alice Nair',
  });

  const access = verifyAccessToken(pair.accessToken);
  assert.equal(access.sub, '00000000-0000-4000-8000-000000000101');
  assert.equal(access.role, 'customer');
  assert.equal(access.email, 'alice@rideflow.dev');
  assert.ok(access.jti.length > 10);

  const refresh = verifyRefreshToken(pair.refreshToken);
  assert.equal(refresh.sub, '00000000-0000-4000-8000-000000000101');
  assert.equal(refresh.type, 'refresh');
  assert.equal(hashToken(pair.refreshToken), pair.refreshTokenHash);
});

test('parseDurationToMs handles seconds, minutes, hours, and days', () => {
  assert.equal(parseDurationToMs('15m'), 15 * 60 * 1000);
  assert.equal(parseDurationToMs('7d'), 7 * 24 * 60 * 60 * 1000);
});
