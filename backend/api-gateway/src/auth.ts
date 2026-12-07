import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type Redis from 'ioredis';
import type { JwtUserPayload, UserRole } from '@rideflow/shared';
import { config } from './config';

export interface GatewayRequest extends Request {
  user?: JwtUserPayload & { jti?: string };
  requestId?: string;
}

export function createJwtAuthMiddleware(redis: Redis) {
  return async (req: GatewayRequest, res: Response, next: NextFunction): Promise<void> => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Authorization Bearer token' });
      return;
    }

    const token = header.slice(7).trim();
    try {
      const claims = jwt.verify(token, config.jwtAccessSecret) as JwtUserPayload & { jti?: string };
      if (claims.jti) {
        const revoked = await redis.get(`rideflow:jwt:revoked:${claims.jti}`);
        if (revoked) {
          res.status(401).json({ error: 'Access token has been revoked' });
          return;
        }
      }
      req.user = claims;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired access token' });
    }
  };
}

export function requireGatewayRole(...roles: UserRole[]) {
  return (req: GatewayRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Forbidden: insufficient role permissions' });
      return;
    }
    next();
  };
}
