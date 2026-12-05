import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { JwtUserPayload } from '@rideflow/shared';

const JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ?? 'change_me_access_secret_min_32_chars_rideflow_2026';

export interface AuthenticatedRequest extends Request {
  user?: JwtUserPayload;
}

export function verifyToken(token: string): JwtUserPayload {
  return jwt.verify(token, JWT_ACCESS_SECRET) as JwtUserPayload;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    req.user = verifyToken(header.slice(7).trim());
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired access token' });
  }
}
