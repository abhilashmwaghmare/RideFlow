import { Router, type NextFunction, type Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import type { EventBus } from '@rideflow/shared';
import { db, DRIVERS_GEO_KEY, redis } from './db';
import { requireAuth, requireRole, type AuthenticatedRequest } from './authMiddleware';
import { FleetGpsSimulator, recordDriverLocation } from './simulator';

const asyncHandler =
  (fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };

export const locationUpdateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  headingDeg: z.number().min(0).max(360).optional(),
  speedKmh: z.number().min(0).max(240).optional(),
  isSimulatedLocation: z.boolean().default(true),
  rideId: z.string().uuid().nullable().optional(),
});

const simulatorStartSchema = z.object({
  intervalMs: z.number().int().min(1000).max(30_000).default(3000),
});

export function createLocationRouter(
  io: SocketIOServer,
  eventBus: EventBus,
  simulator: FleetGpsSimulator
): Router {
  const router = Router();
  router.use(requireAuth);

  // Driver pushes live GPS location -> Redis GEO + PostgreSQL PostGIS + Socket.IO broadcast
  router.post(
    '/update',
    requireRole('driver', 'admin'),
    asyncHandler(async (req, res) => {
      const parsed = locationUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const driverId =
        req.user!.role === 'admin' && typeof req.body.driverId === 'string'
          ? req.body.driverId
          : req.user!.sub;

      await recordDriverLocation(
        {
          driverId,
          ...parsed.data,
        },
        io,
        eventBus
      );

      res.status(200).json({
        status: 'recorded',
        driverId,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        isSimulatedLocation: parsed.data.isSimulatedLocation,
      });
    })
  );

  // Fast Redis GEO nearby driver lookup (with PostGIS fallback if Redis GEO cache was evicted)
  router.get(
    '/nearby',
    asyncHandler(async (req, res) => {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      const radiusKm = Math.min(50, Math.max(0.5, Number(req.query.radiusKm ?? 5)));

      if (Number.isNaN(lat) || Number.isNaN(lng)) {
        res.status(400).json({ error: 'Valid lat and lng query parameters are required' });
        return;
      }

      const raw = (await redis.geosearch(
        DRIVERS_GEO_KEY,
        'FROMLONLAT',
        lng,
        lat,
        'BYRADIUS',
        radiusKm,
        'km',
        'WITHDIST',
        'WITHCOORD',
        'ASC',
        'COUNT',
        20
      )) as Array<[string, string, [string, string]]>;

      if (raw && raw.length > 0) {
        res.status(200).json({
          source: 'redis-geo',
          isSimulatedLocation: true,
          drivers: raw.map(([driverId, distKm, [dLng, dLat]]) => ({
            driverId,
            distanceKm: Number(distKm),
            lat: Number(dLat),
            lng: Number(dLng),
            isSimulatedLocation: true,
          })),
        });
        return;
      }

      // Fallback to PostGIS if Redis GEO is empty (e.g. cold boot)
      const pgRes = await db.query(
        `SELECT
           d.user_id AS driver_id,
           ST_Y(d.current_location::geometry) AS lat,
           ST_X(d.current_location::geometry) AS lng,
           d.is_simulated_location,
           ST_Distance(
             d.current_location,
             ST_SetSRID(ST_MakePoint($2::double precision, $1::double precision), 4326)::geography
           ) / 1000.0 AS distance_km
         FROM drivers d
         WHERE d.verification_status = 'verified'
           AND d.is_online = TRUE
           AND d.is_available = TRUE
           AND d.current_location IS NOT NULL
           AND ST_DWithin(
             d.current_location,
             ST_SetSRID(ST_MakePoint($2::double precision, $1::double precision), 4326)::geography,
             $3 * 1000
           )
         ORDER BY distance_km ASC
         LIMIT 20`,
        [lat, lng, radiusKm]
      );

      res.status(200).json({
        source: 'postgis-fallback',
        drivers: pgRes.rows.map((r) => ({
          driverId: r.driver_id,
          distanceKm: Number(Number(r.distance_km).toFixed(3)),
          lat: Number(r.lat),
          lng: Number(r.lng),
          isSimulatedLocation: Boolean(r.is_simulated_location),
        })),
      });
    })
  );

  // Full live fleet positions for Admin Dashboard map
  router.get(
    '/drivers',
    requireRole('admin'),
    asyncHandler(async (_req, res) => {
      const result = await db.query(
        `SELECT
           d.user_id AS driver_id,
           u.full_name,
           d.is_online,
           d.is_available,
           d.verification_status,
           ST_Y(d.current_location::geometry) AS lat,
           ST_X(d.current_location::geometry) AS lng,
           d.heading_deg,
           d.speed_kmh,
           d.is_simulated_location,
           d.location_updated_at,
           v.plate_number,
           v.vehicle_class
         FROM drivers d
         JOIN users u ON u.id = d.user_id
         LEFT JOIN vehicles v ON v.driver_id = d.user_id AND v.is_active = TRUE
         WHERE d.current_location IS NOT NULL
         ORDER BY d.is_online DESC, d.location_updated_at DESC NULLS LAST`
      );

      res.status(200).json({
        drivers: result.rows.map((r) => ({
          driverId: r.driver_id,
          fullName: r.full_name,
          isOnline: r.is_online,
          isAvailable: r.is_available,
          verificationStatus: r.verification_status,
          lat: Number(r.lat),
          lng: Number(r.lng),
          headingDeg: r.heading_deg !== null ? Number(r.heading_deg) : 0,
          speedKmh: r.speed_kmh !== null ? Number(r.speed_kmh) : 0,
          isSimulatedLocation: Boolean(r.is_simulated_location),
          updatedAt: r.location_updated_at,
          plateNumber: r.plate_number,
          vehicleClass: r.vehicle_class,
        })),
      });
    })
  );

  // Classroom GPS simulator controls (Admin)
  router.get('/simulator/status', (_req, res) => {
    res.status(200).json(simulator.getStatus());
  });

  router.post(
    '/simulator/start',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = simulatorStartSchema.safeParse(req.body ?? {});
      const intervalMs = parsed.success ? parsed.data.intervalMs : 3000;
      const status = simulator.start(intervalMs);
      const movedDrivers = await simulator.tick();
      res.status(200).json({ ...status, movedDrivers });
    })
  );

  router.post('/simulator/stop', requireRole('admin'), (_req, res) => {
    res.status(200).json(simulator.stop());
  });

  return router;
}
