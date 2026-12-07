import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { db } from './db';
import { requireAuth, requireRole, type AuthenticatedRequest } from './authMiddleware';

const asyncHandler =
  (fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(160).optional(),
  phone: z.string().trim().min(7).max(32).optional(),
  defaultPaymentMethod: z.enum(['SIMULATED_WALLET', 'SIMULATED_CARD', 'CASH']).optional(),
  emergencyContactName: z.string().trim().max(160).nullable().optional(),
  emergencyContactPhone: z.string().trim().max(32).nullable().optional(),
  homeAddress: z.string().trim().max(500).nullable().optional(),
  homeLocation: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    })
    .nullable()
    .optional(),
});

const updateStatusSchema = z.object({
  status: z.enum(['active', 'suspended', 'deleted']),
});

const listUsersQuerySchema = z.object({
  role: z.enum(['customer', 'driver', 'admin']).optional(),
  status: z.enum(['active', 'suspended', 'deleted']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

async function fetchUserWithProfile(userId: string) {
  const result = await db.query(
    `SELECT
       u.id,
       u.email,
       u.full_name,
       u.phone,
       u.role,
       u.status,
       u.created_at,
       cp.default_payment_method,
       cp.emergency_contact_name,
       cp.emergency_contact_phone,
       cp.home_address,
       ST_Y(cp.home_location::geometry) AS home_lat,
       ST_X(cp.home_location::geometry) AS home_lng,
       cp.average_rating,
       cp.total_rides
     FROM users u
     LEFT JOIN customer_profiles cp ON cp.user_id = u.id
     WHERE u.id = $1
     LIMIT 1`,
    [userId]
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    profile: {
      defaultPaymentMethod: row.default_payment_method ?? 'SIMULATED_WALLET',
      emergencyContactName: row.emergency_contact_name ?? null,
      emergencyContactPhone: row.emergency_contact_phone ?? null,
      homeAddress: row.home_address ?? null,
      homeLocation:
        row.home_lat !== null && row.home_lng !== null
          ? { lat: Number(row.home_lat), lng: Number(row.home_lng) }
          : null,
      averageRating: row.average_rating !== null ? Number(row.average_rating) : 5.0,
      totalRides: row.total_rides ?? 0,
    },
  };
}

export function createUserRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get(
    '/me',
    asyncHandler(async (req, res) => {
      const profile = await fetchUserWithProfile(req.user!.sub);
      if (!profile) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.status(200).json({ user: profile });
    })
  );

  router.patch(
    '/me',
    asyncHandler(async (req, res) => {
      const parsed = updateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const data = parsed.data;
      const userId = req.user!.sub;
      const client = await db.connect();

      try {
        await client.query('BEGIN');

        if (data.fullName !== undefined || data.phone !== undefined) {
          await client.query(
            `UPDATE users
             SET full_name = COALESCE($2, full_name),
                 phone = COALESCE($3, phone)
             WHERE id = $1`,
            [userId, data.fullName ?? null, data.phone ?? null]
          );
        }

        await client.query(
          `INSERT INTO customer_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
          [userId]
        );

        await client.query(
          `UPDATE customer_profiles
           SET default_payment_method  = COALESCE($2, default_payment_method),
               emergency_contact_name  = CASE WHEN $3::boolean THEN $4 ELSE emergency_contact_name END,
               emergency_contact_phone = CASE WHEN $5::boolean THEN $6 ELSE emergency_contact_phone END,
               home_address            = CASE WHEN $7::boolean THEN $8 ELSE home_address END,
               home_location           = CASE
                 WHEN $9::boolean AND $10::double precision IS NOT NULL AND $11::double precision IS NOT NULL
                   THEN ST_SetSRID(ST_MakePoint($11::double precision, $10::double precision), 4326)::geography
                 WHEN $9::boolean AND $10::double precision IS NULL
                   THEN NULL
                 ELSE home_location
               END
           WHERE user_id = $1`,
          [
            userId,
            data.defaultPaymentMethod ?? null,
            data.emergencyContactName !== undefined,
            data.emergencyContactName ?? null,
            data.emergencyContactPhone !== undefined,
            data.emergencyContactPhone ?? null,
            data.homeAddress !== undefined,
            data.homeAddress ?? null,
            data.homeLocation !== undefined,
            data.homeLocation ? data.homeLocation.lat : null,
            data.homeLocation ? data.homeLocation.lng : null,
          ]
        );

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      const updated = await fetchUserWithProfile(userId);
      res.status(200).json({ user: updated });
    })
  );

  router.get(
    '/',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = listUsersQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid query parameters', details: parsed.error.flatten() });
        return;
      }
      const { role, status, limit, offset } = parsed.data;
      const result = await db.query(
        `SELECT u.id, u.email, u.full_name, u.phone, u.role, u.status, u.created_at,
                cp.average_rating, cp.total_rides
         FROM users u
         LEFT JOIN customer_profiles cp ON cp.user_id = u.id
         WHERE ($1::varchar IS NULL OR u.role = $1)
           AND ($2::varchar IS NULL OR u.status = $2)
         ORDER BY u.created_at DESC
         LIMIT $3 OFFSET $4`,
        [role ?? null, status ?? null, limit, offset]
      );

      res.status(200).json({
        users: result.rows.map((r) => ({
          id: r.id,
          email: r.email,
          fullName: r.full_name,
          phone: r.phone,
          role: r.role,
          status: r.status,
          averageRating: r.average_rating !== null ? Number(r.average_rating) : null,
          totalRides: r.total_rides ?? 0,
          createdAt: r.created_at,
        })),
        pagination: { limit, offset, count: result.rowCount ?? 0 },
      });
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const targetId = String(req.params.id);
      if (req.user!.role !== 'admin' && req.user!.sub !== targetId) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      const profile = await fetchUserWithProfile(targetId);
      if (!profile) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.status(200).json({ user: profile });
    })
  );

  router.patch(
    '/:id/status',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = updateStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status', details: parsed.error.flatten() });
        return;
      }

      const result = await db.query(
        `UPDATE users SET status = $2 WHERE id = $1
         RETURNING id, email, full_name, role, status, updated_at`,
        [String(req.params.id), parsed.data.status]
      );

      if (result.rowCount === 0) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const u = result.rows[0];
      res.status(200).json({
        user: {
          id: u.id,
          email: u.email,
          fullName: u.full_name,
          role: u.role,
          status: u.status,
          updatedAt: u.updated_at,
        },
      });
    })
  );

  return router;
}
