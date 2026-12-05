import { Router, type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { UserRole } from '@rideflow/shared';
import { config } from './config';
import { db, redis } from './db';
import { hashToken, issueTokenPair, verifyAccessToken, verifyRefreshToken } from './jwt';

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };

const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(2).max(160),
  phone: z.string().trim().min(7).max(32),
  // Public self-registration allows customer or driver; admin accounts are seeded/provisioned
  role: z.enum(['customer', 'driver']).default('customer'),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

const logoutSchema = z.object({
  refreshToken: z.string().min(10).optional(),
});

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string;
  role: UserRole;
  status: string;
  created_at: string;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

export function createAuthRouter(): Router {
  const router = Router();

  router.post(
    '/register',
    asyncHandler(async (req: Request, res: Response) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }

    const { email, password, fullName, phone, role } = parsed.data;
    const normalizedEmail = email.toLowerCase();
    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

    const client = await db.connect();
    try {
      await client.query('BEGIN');

      const existing = await client.query(
        'SELECT id FROM users WHERE email = $1 OR phone = $2 LIMIT 1',
        [normalizedEmail, phone]
      );
      if (existing.rowCount && existing.rowCount > 0) {
        await client.query('ROLLBACK');
        res.status(409).json({ error: 'Email or phone number is already registered' });
        return;
      }

      const inserted = await client.query<UserRow>(
        `INSERT INTO users (email, password_hash, full_name, phone, role, status)
         VALUES ($1, $2, $3, $4, $5, 'active')
         RETURNING id, email, password_hash, full_name, phone, role, status, created_at`,
        [normalizedEmail, passwordHash, fullName, phone, role]
      );
      const user = inserted.rows[0];

      if (role === 'customer') {
        await client.query(
          `INSERT INTO customer_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
          [user.id]
        );
      }

      const tokens = issueTokenPair(user);
      await client.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [user.id, tokens.refreshTokenHash, tokens.refreshExpiresAt]
      );

      await client.query('COMMIT');

      res.status(201).json({
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          phone: user.phone,
          role: user.role,
          status: user.status,
        },
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const result = await db.query<UserRow>(
      `SELECT id, email, password_hash, full_name, phone, role, status, created_at
       FROM users WHERE email = $1 LIMIT 1`,
      [normalizedEmail]
    );

    const user = result.rows[0];
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    if (user.status !== 'active') {
      res.status(403).json({ error: `Account is ${user.status}` });
      return;
    }

    const validPassword = await bcrypt.compare(parsed.data.password, user.password_hash);
    if (!validPassword) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const tokens = issueTokenPair(user);
    await db.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
      [user.id, tokens.refreshTokenHash, tokens.refreshExpiresAt]
    );

    res.status(200).json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        phone: user.phone,
        role: user.role,
        status: user.status,
      },
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
    })
  );

  router.post(
    '/refresh',
    asyncHandler(async (req: Request, res: Response) => {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'refreshToken is required' });
      return;
    }

    let decoded: { sub: string; jti: string; type: string };
    try {
      decoded = verifyRefreshToken(parsed.data.refreshToken);
    } catch {
      res.status(401).json({ error: 'Invalid or expired refresh token' });
      return;
    }

    const tokenHash = hashToken(parsed.data.refreshToken);
    const client = await db.connect();
    try {
      await client.query('BEGIN');

      const stored = await client.query<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM refresh_tokens
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()
         FOR UPDATE`,
        [tokenHash]
      );

      if (stored.rowCount === 0 || stored.rows[0].user_id !== decoded.sub) {
        await client.query('ROLLBACK');
        res.status(401).json({ error: 'Refresh token revoked or expired' });
        return;
      }

      const userResult = await client.query<UserRow>(
        `SELECT id, email, password_hash, full_name, phone, role, status, created_at
         FROM users WHERE id = $1 LIMIT 1`,
        [decoded.sub]
      );
      const user = userResult.rows[0];
      if (!user || user.status !== 'active') {
        await client.query('ROLLBACK');
        res.status(403).json({ error: 'Account unavailable' });
        return;
      }

      await client.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1', [
        stored.rows[0].id,
      ]);

      const nextTokens = issueTokenPair(user);
      await client.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [user.id, nextTokens.refreshTokenHash, nextTokens.refreshExpiresAt]
      );

      await client.query('COMMIT');
      res.status(200).json({
        accessToken: nextTokens.accessToken,
        refreshToken: nextTokens.refreshToken,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    })
  );

  router.post(
    '/logout',
    asyncHandler(async (req: Request, res: Response) => {
    const parsed = logoutSchema.safeParse(req.body ?? {});
    const refreshToken = parsed.success ? parsed.data.refreshToken : undefined;

    if (refreshToken) {
      await db.query(
        'UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL',
        [hashToken(refreshToken)]
      );
    }

    const bearer = extractBearerToken(req);
    if (bearer) {
      try {
        const claims = verifyAccessToken(bearer);
        if (claims.jti && claims.exp) {
          const ttlSeconds = Math.max(1, claims.exp - Math.floor(Date.now() / 1000));
          await redis.set(`rideflow:jwt:revoked:${claims.jti}`, '1', 'EX', ttlSeconds);
        }
      } catch {
        // Ignore already-expired access tokens during logout
      }
    }

    res.status(200).json({ message: 'Logged out successfully' });
    })
  );

  router.get(
    '/me',
    asyncHandler(async (req: Request, res: Response) => {
    const bearer = extractBearerToken(req);
    if (!bearer) {
      res.status(401).json({ error: 'Missing Authorization Bearer token' });
      return;
    }

    let claims;
    try {
      claims = verifyAccessToken(bearer);
    } catch {
      res.status(401).json({ error: 'Invalid or expired access token' });
      return;
    }

    if (claims.jti) {
      const revoked = await redis.get(`rideflow:jwt:revoked:${claims.jti}`);
      if (revoked) {
        res.status(401).json({ error: 'Access token has been revoked' });
        return;
      }
    }

    const result = await db.query<UserRow>(
      `SELECT id, email, full_name, phone, role, status, created_at
       FROM users WHERE id = $1 LIMIT 1`,
      [claims.sub]
    );
    const user = result.rows[0];
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.status(200).json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        phone: user.phone,
        role: user.role,
        status: user.status,
        createdAt: user.created_at,
      },
    });
    })
  );

  return router;
}
