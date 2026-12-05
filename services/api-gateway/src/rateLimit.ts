import type { NextFunction, Request, Response } from 'express';
import type Redis from 'ioredis';

export interface RateLimitOptions {
  keyPrefix: string;
  maxRequests: number;
  windowSeconds: number;
}

export function createRedisRateLimiter(redis: Redis, opts: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const forwarded = req.headers['x-forwarded-for'];
      const clientIp =
        (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim()) ||
        req.ip ||
        'unknown';

      const windowBucket = Math.floor(Date.now() / 1000 / opts.windowSeconds);
      const redisKey = `rideflow:rl:${opts.keyPrefix}:${clientIp}:${windowBucket}`;

      const count = await redis.incr(redisKey);
      if (count === 1) {
        await redis.expire(redisKey, opts.windowSeconds + 1);
      }

      const remaining = Math.max(0, opts.maxRequests - count);
      res.setHeader('X-RateLimit-Limit', String(opts.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(remaining));

      if (count > opts.maxRequests) {
        res.setHeader('Retry-After', String(opts.windowSeconds));
        res.status(429).json({
          error: 'Too many requests',
          retryAfterSeconds: opts.windowSeconds,
        });
        return;
      }

      next();
    } catch {
      // Fail open on transient Redis blips to avoid total gateway outage
      next();
    }
  };
}
