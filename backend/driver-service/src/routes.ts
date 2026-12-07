import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { db, redis } from './db';
import { requireAuth, requireRole, type AuthenticatedRequest } from './authMiddleware';

const DRIVERS_GEO_KEY = 'rideflow:drivers:geo';

const asyncHandler =
  (fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };

export const vehicleInputSchema = z.object({
  make: z.string().trim().min(1).max(64),
  model: z.string().trim().min(1).max(64),
  year: z.number().int().min(1995).max(2100),
  color: z.string().trim().min(1).max(32),
  plateNumber: z.string().trim().min(3).max(32),
  vehicleClass: z.enum(['ECONOMY', 'COMFORT', 'XL']),
  capacity: z.number().int().min(1).max(8).default(4),
});

export const onboardDriverSchema = z.object({
  licenseNumber: z.string().trim().min(4).max(64),
  licenseExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD'),
  vehicle: vehicleInputSchema,
});

export const driverStatusSchema = z.object({
  isOnline: z.boolean(),
  isAvailable: z.boolean().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  isSimulatedLocation: z.boolean().default(true),
});

export const verifyDriverSchema = z.object({
  verificationStatus: z.enum(['verified', 'rejected', 'suspended', 'pending']),
});

async function fetchDriverDetail(driverId: string) {
  const driverResult = await db.query(
    `SELECT
       d.user_id,
       u.email,
       u.full_name,
       u.phone,
       u.status AS user_status,
       d.license_number,
       d.license_expiry,
       d.verification_status,
       d.verified_at,
       d.is_online,
       d.is_available,
       ST_Y(d.current_location::geometry) AS lat,
       ST_X(d.current_location::geometry) AS lng,
       d.heading_deg,
       d.speed_kmh,
       d.location_updated_at,
       d.is_simulated_location,
       d.average_rating,
       d.total_completed_rides,
       d.created_at
     FROM drivers d
     JOIN users u ON u.id = d.user_id
     WHERE d.user_id = $1
     LIMIT 1`,
    [driverId]
  );

  const row = driverResult.rows[0];
  if (!row) return null;

  const vehiclesResult = await db.query(
    `SELECT id, make, model, year, color, plate_number, vehicle_class, capacity, is_active, created_at
     FROM vehicles
     WHERE driver_id = $1
     ORDER BY is_active DESC, created_at DESC`,
    [driverId]
  );

  return {
    driverId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    userStatus: row.user_status,
    licenseNumber: row.license_number,
    licenseExpiry: row.license_expiry,
    verificationStatus: row.verification_status,
    verifiedAt: row.verified_at,
    isOnline: row.is_online,
    isAvailable: row.is_available,
    currentLocation:
      row.lat !== null && row.lng !== null
        ? {
            lat: Number(row.lat),
            lng: Number(row.lng),
            headingDeg: row.heading_deg !== null ? Number(row.heading_deg) : null,
            speedKmh: row.speed_kmh !== null ? Number(row.speed_kmh) : null,
            updatedAt: row.location_updated_at,
            isSimulatedLocation: Boolean(row.is_simulated_location),
          }
        : null,
    averageRating: Number(row.average_rating),
    totalCompletedRides: row.total_completed_rides,
    vehicles: vehiclesResult.rows.map((v) => ({
      id: v.id,
      make: v.make,
      model: v.model,
      year: v.year,
      color: v.color,
      plateNumber: v.plate_number,
      vehicleClass: v.vehicle_class,
      capacity: v.capacity,
      isActive: v.is_active,
    })),
    createdAt: row.created_at,
  };
}

export function createDriverRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.post(
    '/onboard',
    requireRole('driver'),
    asyncHandler(async (req, res) => {
      const parsed = onboardDriverSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const driverId = req.user!.sub;
      const { licenseNumber, licenseExpiry, vehicle } = parsed.data;
      const client = await db.connect();

      try {
        await client.query('BEGIN');

        await client.query(
          `INSERT INTO drivers (user_id, license_number, license_expiry, verification_status)
           VALUES ($1, $2, $3, 'pending')
           ON CONFLICT (user_id) DO UPDATE
             SET license_number = EXCLUDED.license_number,
                 license_expiry = EXCLUDED.license_expiry`,
          [driverId, licenseNumber, licenseExpiry]
        );

        await client.query(`UPDATE vehicles SET is_active = FALSE WHERE driver_id = $1`, [driverId]);

        await client.query(
          `INSERT INTO vehicles (driver_id, make, model, year, color, plate_number, vehicle_class, capacity, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)`,
          [
            driverId,
            vehicle.make,
            vehicle.model,
            vehicle.year,
            vehicle.color,
            vehicle.plateNumber.toUpperCase(),
            vehicle.vehicleClass,
            vehicle.capacity,
          ]
        );

        await client.query('COMMIT');
      } catch (err: unknown) {
        await client.query('ROLLBACK');
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
          res.status(409).json({ error: 'License number or plate number already exists' });
          return;
        }
        throw err;
      } finally {
        client.release();
      }

      const detail = await fetchDriverDetail(driverId);
      res.status(201).json({ driver: detail });
    })
  );

  router.get(
    '/me',
    requireRole('driver'),
    asyncHandler(async (req, res) => {
      const detail = await fetchDriverDetail(req.user!.sub);
      if (!detail) {
        res.status(404).json({ error: 'Driver profile not onboarded yet' });
        return;
      }
      res.status(200).json({ driver: detail });
    })
  );

  router.post(
    '/me/vehicles',
    requireRole('driver'),
    asyncHandler(async (req, res) => {
      const parsed = vehicleInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const driverId = req.user!.sub;
      const v = parsed.data;
      const client = await db.connect();

      try {
        await client.query('BEGIN');
        await client.query(`UPDATE vehicles SET is_active = FALSE WHERE driver_id = $1`, [driverId]);
        const inserted = await client.query(
          `INSERT INTO vehicles (driver_id, make, model, year, color, plate_number, vehicle_class, capacity, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
           RETURNING id, make, model, year, color, plate_number, vehicle_class, capacity, is_active`,
          [driverId, v.make, v.model, v.year, v.color, v.plateNumber.toUpperCase(), v.vehicleClass, v.capacity]
        );
        await client.query('COMMIT');
        res.status(201).json({ vehicle: inserted.rows[0] });
      } catch (err: unknown) {
        await client.query('ROLLBACK');
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
          res.status(409).json({ error: 'Vehicle plate number already registered' });
          return;
        }
        throw err;
      } finally {
        client.release();
      }
    })
  );

  router.patch(
    '/me/status',
    requireRole('driver'),
    asyncHandler(async (req, res) => {
      const parsed = driverStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const driverId = req.user!.sub;
      const { isOnline, lat, lng, isSimulatedLocation } = parsed.data;
      const isAvailable = isOnline ? (parsed.data.isAvailable ?? true) : false;

      const existing = await db.query(
        `SELECT verification_status,
                ST_Y(current_location::geometry) AS lat,
                ST_X(current_location::geometry) AS lng
         FROM drivers WHERE user_id = $1 LIMIT 1`,
        [driverId]
      );

      if (existing.rowCount === 0) {
        res.status(404).json({ error: 'Driver profile not found. Complete onboarding first.' });
        return;
      }

      const current = existing.rows[0];
      if (isOnline && current.verification_status !== 'verified') {
        res.status(403).json({
          error: `Driver cannot go online while verification status is "${current.verification_status}"`,
        });
        return;
      }

      const hasNewCoords = lat !== undefined && lng !== undefined;
      await db.query(
        `UPDATE drivers
         SET is_online = $2,
             is_available = $3,
             current_location = CASE
               WHEN $4::boolean THEN ST_SetSRID(ST_MakePoint($6::double precision, $5::double precision), 4326)::geography
               ELSE current_location
             END,
             location_updated_at = CASE WHEN $4::boolean THEN NOW() ELSE location_updated_at END,
             is_simulated_location = CASE WHEN $4::boolean THEN $7 ELSE is_simulated_location END
         WHERE user_id = $1`,
        [driverId, isOnline, isAvailable, hasNewCoords, lat ?? null, lng ?? null, isSimulatedLocation]
      );

      const effectiveLat = hasNewCoords ? lat : current.lat !== null ? Number(current.lat) : null;
      const effectiveLng = hasNewCoords ? lng : current.lng !== null ? Number(current.lng) : null;

      if (isOnline && isAvailable && effectiveLat !== null && effectiveLng !== null) {
        await redis.geoadd(DRIVERS_GEO_KEY, effectiveLng, effectiveLat, driverId);
      } else {
        await redis.zrem(DRIVERS_GEO_KEY, driverId);
      }

      const updated = await fetchDriverDetail(driverId);
      res.status(200).json({ driver: updated });
    })
  );

  router.get(
    '/',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const statusFilter =
        typeof req.query.verificationStatus === 'string' ? req.query.verificationStatus : null;

      const result = await db.query(
        `SELECT
           d.user_id AS driver_id,
           u.full_name,
           u.email,
           u.phone,
           d.license_number,
           d.license_expiry,
           d.verification_status,
           d.is_online,
           d.is_available,
           d.average_rating,
           d.total_completed_rides,
           ST_Y(d.current_location::geometry) AS lat,
           ST_X(d.current_location::geometry) AS lng,
           d.is_simulated_location,
           d.location_updated_at,
           v.make,
           v.model,
           v.plate_number,
           v.vehicle_class
         FROM drivers d
         JOIN users u ON u.id = d.user_id
         LEFT JOIN vehicles v ON v.driver_id = d.user_id AND v.is_active = TRUE
         WHERE ($1::varchar IS NULL OR d.verification_status = $1)
         ORDER BY d.created_at DESC`,
        [statusFilter]
      );

      res.status(200).json({
        drivers: result.rows.map((r) => ({
          driverId: r.driver_id,
          fullName: r.full_name,
          email: r.email,
          phone: r.phone,
          licenseNumber: r.license_number,
          licenseExpiry: r.license_expiry,
          verificationStatus: r.verification_status,
          isOnline: r.is_online,
          isAvailable: r.is_available,
          averageRating: Number(r.average_rating),
          totalCompletedRides: r.total_completed_rides,
          currentLocation:
            r.lat !== null && r.lng !== null
              ? {
                  lat: Number(r.lat),
                  lng: Number(r.lng),
                  isSimulatedLocation: Boolean(r.is_simulated_location),
                  updatedAt: r.location_updated_at,
                }
              : null,
          activeVehicle: r.plate_number
            ? {
                make: r.make,
                model: r.model,
                plateNumber: r.plate_number,
                vehicleClass: r.vehicle_class,
              }
            : null,
        })),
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

      const detail = await fetchDriverDetail(targetId);
      if (!detail) {
        res.status(404).json({ error: 'Driver not found' });
        return;
      }
      res.status(200).json({ driver: detail });
    })
  );

  router.patch(
    '/:id/verify',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = verifyDriverSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const driverId = String(req.params.id);
      const nextStatus = parsed.data.verificationStatus;
      const forceOffline = nextStatus !== 'verified';

      const result = await db.query(
        `UPDATE drivers
         SET verification_status = $2,
             verified_at = CASE WHEN $2 = 'verified' THEN NOW() ELSE verified_at END,
             verified_by = $3,
             is_online = CASE WHEN $4::boolean THEN FALSE ELSE is_online END,
             is_available = CASE WHEN $4::boolean THEN FALSE ELSE is_available END
         WHERE user_id = $1
         RETURNING user_id`,
        [driverId, nextStatus, req.user!.sub, forceOffline]
      );

      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Driver not found' });
        return;
      }

      if (forceOffline) {
        await redis.zrem(DRIVERS_GEO_KEY, driverId);
      }

      const updated = await fetchDriverDetail(driverId);
      res.status(200).json({ driver: updated });
    })
  );

  return router;
}
