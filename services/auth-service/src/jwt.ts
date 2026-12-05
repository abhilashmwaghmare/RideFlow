import crypto from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import type { JwtUserPayload, UserRole } from '@rideflow/shared';
import { config } from './config';

export interface AuthTokenPair {
  accessToken: string;
  refreshToken: string;
  refreshTokenHash: string;
  refreshExpiresAt: Date;
  jti: string;
}

export interface AccessTokenClaims extends JwtUserPayload {
  jti: string;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function parseDurationToMs(spec: string): number {
  const match = /^(\d+)([smhd])$/.exec(spec.trim());
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const value = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return value * (multipliers[unit] ?? 1000);
}

export function issueTokenPair(user: {
  id: string;
  email: string;
  role: UserRole;
  full_name: string;
}): AuthTokenPair {
  const jti = crypto.randomUUID();
  const payload: AccessTokenClaims = {
    sub: user.id,
    email: user.email,
    role: user.role,
    fullName: user.full_name,
    jti,
  };

  const accessToken = jwt.sign(payload, config.jwtAccessSecret, {
    expiresIn: config.jwtAccessExpiresIn as SignOptions['expiresIn'],
  });

  const refreshToken = jwt.sign(
    { sub: user.id, jti: crypto.randomUUID(), type: 'refresh' },
    config.jwtRefreshSecret,
    { expiresIn: config.jwtRefreshExpiresIn as SignOptions['expiresIn'] }
  );

  const refreshExpiresAt = new Date(Date.now() + parseDurationToMs(config.jwtRefreshExpiresIn));

  return {
    accessToken,
    refreshToken,
    refreshTokenHash: hashToken(refreshToken),
    refreshExpiresAt,
    jti,
  };
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  return jwt.verify(token, config.jwtAccessSecret) as AccessTokenClaims;
}

export function verifyRefreshToken(token: string): { sub: string; jti: string; type: string } {
  const decoded = jwt.verify(token, config.jwtRefreshSecret) as {
    sub: string;
    jti: string;
    type: string;
  };
  if (decoded.type !== 'refresh') {
    throw new Error('Invalid token type');
  }
  return decoded;
}
