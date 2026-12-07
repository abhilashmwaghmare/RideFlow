import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import {
  canTransitionRideStatus,
  estimateHaversineRoute,
  EVENT_TOPICS,
  type EventBus,
  type Logger,
  type RideStatus,
} from '@rideflow/shared';
import { db } from './db';
import { requireAuth, requireRole, type AuthenticatedRequest } from './authMiddleware';

const MATCHING_SERVICE_URL = process.env.MATCHING_SERVICE_URL ?? 'http://matching-service:8005';
const FARE_PAYMENT_SERVICE_URL =
  process.env.FARE_PAYMENT_SERVICE_URL ?? 'http://fare-payment-service:8007';

const asyncHandler =
  (fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };

export const createRideSchema = z.object({
  vehicleClass: z.enum(['ECONOMY', 'COMFORT', 'XL']).default('ECONOMY'),
  pickupAddress: z.string().trim().min(2).max(300),
  pickupLocation: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  dropoffAddress: z.string().trim().min(2).max(300),
  dropoffLocation: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
});

export const updateRideStatusSchema = z.object({
  status: z.enum(['DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED']),
  actualDistanceKm: z.number().min(0).max(1000).optional(),
  actualDurationMin: z.number().min(0).max(1440).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const cancelRideSchema = z.object({
  reason: z.string().trim().max(300).default('Cancelled by user'),
});

export const rateRideSchema = z.object({
  score: z.number().int().min(1).max(5),
  comment: z.string().trim().max(500).optional(),
});

export function computeFareFromRule(
  rule: {
    base_fare: string | number;
    per_km_rate: string | number;
    per_minute_rate: string | number;
    minimum_fare: string | number;
    surge_multiplier: string | number;
  },
  distanceKm: number,
  durationMin: number
): number {
  const base = Number(rule.base_fare);
  const perKm = Number(rule.per_km_rate);
  const perMin = Number(rule.per_minute_rate);
  const minimum = Number(rule.minimum_fare);
  const surge = Number(rule.surge_multiplier);
  const raw = (base + distanceKm * perKm + durationMin * perMin) * surge;
  return Number(Math.max(minimum, raw).toFixed(2));
}

function formatRideRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    customerId: row.customer_id,
    customerName: row.customer_name ?? undefined,
    driverId: row.driver_id,
    driverName: row.driver_name ?? undefined,
    vehicleId: row.vehicle_id,
    vehicleSummary: row.plate_number
      ? {
          make: row.make,
          model: row.model,
          color: row.color,
          plateNumber: row.plate_number,
          vehicleClass: row.vehicle_class,
        }
      : null,
    vehicleClass: row.vehicle_class,
    status: row.status,
    pickupAddress: row.pickup_address,
    pickupLocation: {
      lat: Number(row.pickup_lat),
      lng: Number(row.pickup_lng),
    },
    dropoffAddress: row.dropoff_address,
    dropoffLocation: {
      lat: Number(row.dropoff_lat),
      lng: Number(row.dropoff_lng),
    },
    estimatedDistanceKm: Number(row.estimated_distance_km),
    estimatedDurationMin: Number(row.estimated_duration_min),
    actualDistanceKm: row.actual_distance_km !== null ? Number(row.actual_distance_km) : null,
    actualDurationMin: row.actual_duration_min !== null ? Number(row.actual_duration_min) : null,
    simulation: {
      isSimulated: Boolean(row.is_simulated_route),
      routingSource: row.routing_source,
      note: 'Estimated via Haversine distance & urban road factor (no external routing API).',
    },
    estimatedFare: Number(row.estimated_fare),
    finalFare: row.final_fare !== null ? Number(row.final_fare) : null,
    surgeMultiplier: Number(row.surge_multiplier),
    currency: row.currency,
    cancelledBy: row.cancelled_by,
    cancellationReason: row.cancellation_reason,
    timestamps: {
      requestedAt: row.requested_at,
      matchedAt: row.matched_at,
      acceptedAt: row.accepted_at,
      arrivedAt: row.arrived_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      cancelledAt: row.cancelled_at,
    },
    createdAt: row.created_at,
  };
}

const RIDE_SELECT_SQL = `
  SELECT
    r.id, r.customer_id, r.driver_id, r.vehicle_id, r.vehicle_class, r.status,
    r.pickup_address,
    ST_Y(r.pickup_location::geometry) AS pickup_lat,
    ST_X(r.pickup_location::geometry) AS pickup_lng,
    r.dropoff_address,
    ST_Y(r.dropoff_location::geometry) AS dropoff_lat,
    ST_X(r.dropoff_location::geometry) AS dropoff_lng,
    r.estimated_distance_km, r.estimated_duration_min,
    r.actual_distance_km, r.actual_duration_min,
    r.is_simulated_route, r.routing_source,
    r.estimated_fare, r.final_fare, r.surge_multiplier, r.currency,
    r.cancelled_by, r.cancellation_reason,
    r.requested_at, r.matched_at, r.accepted_at, r.arrived_at,
    r.started_at, r.completed_at, r.cancelled_at, r.created_at,
    cu.full_name AS customer_name,
    du.full_name AS driver_name,
    v.make, v.model, v.color, v.plate_number
  FROM rides r
  JOIN users cu ON cu.id = r.customer_id
  LEFT JOIN users du ON du.id = r.driver_id
  LEFT JOIN vehicles v ON v.id = r.vehicle_id
`;

export function createRideRouter(eventBus: EventBus, logger: Logger): Router {
  const router = Router();
  router.use(requireAuth);

  // Create ride request (Customer)
  router.post(
    '/',
    requireRole('customer', 'admin'),
    asyncHandler(async (req, res) => {
      const parsed = createRideSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const data = parsed.data;
      const customerId = req.user!.sub;

      // Prevent duplicate active ride for the same customer
      const activeCheck = await db.query(
        `SELECT id, status FROM rides
         WHERE customer_id = $1 AND status IN ('REQUESTED', 'MATCHING', 'ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS')
         LIMIT 1`,
        [customerId]
      );
      if (activeCheck.rowCount && activeCheck.rowCount > 0) {
        res.status(409).json({
          error: 'You already have an active ride in progress',
          activeRideId: activeCheck.rows[0].id,
        });
        return;
      }

      const ruleResult = await db.query(
        `SELECT vehicle_class, currency, base_fare, per_km_rate, per_minute_rate, minimum_fare, surge_multiplier
         FROM fare_rules WHERE vehicle_class = $1 AND is_active = TRUE LIMIT 1`,
        [data.vehicleClass]
      );
      if (ruleResult.rowCount === 0) {
        res.status(400).json({ error: `No active fare rule found for ${data.vehicleClass}` });
        return;
      }

      const rule = ruleResult.rows[0];
      const route = estimateHaversineRoute(data.pickupLocation, data.dropoffLocation);
      const estimatedFare = computeFareFromRule(rule, route.distanceKm, route.estimatedDurationMin);

      const client = await db.connect();
      let rideId = '';
      try {
        await client.query('BEGIN');

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO rides (
             customer_id, vehicle_class, status,
             pickup_address, pickup_location,
             dropoff_address, dropoff_location,
             estimated_distance_km, estimated_duration_min,
             is_simulated_route, routing_source,
             estimated_fare, surge_multiplier, currency
           ) VALUES (
             $1, $2, 'REQUESTED',
             $3, ST_SetSRID(ST_MakePoint($5::double precision, $4::double precision), 4326)::geography,
             $6, ST_SetSRID(ST_MakePoint($8::double precision, $7::double precision), 4326)::geography,
             $9, $10,
             TRUE, $11,
             $12, $13, $14
           ) RETURNING id`,
          [
            customerId,
            data.vehicleClass,
            data.pickupAddress,
            data.pickupLocation.lat,
            data.pickupLocation.lng,
            data.dropoffAddress,
            data.dropoffLocation.lat,
            data.dropoffLocation.lng,
            route.distanceKm,
            route.estimatedDurationMin,
            route.simulation.routingSource,
            estimatedFare,
            Number(rule.surge_multiplier),
            rule.currency,
          ]
        );
        rideId = inserted.rows[0].id;

        await client.query(
          `INSERT INTO ride_status_history (ride_id, from_status, to_status, changed_by, reason)
           VALUES ($1, NULL, 'REQUESTED', $2, 'Customer requested ride')`,
          [rideId, customerId]
        );

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      // Publish ride.requested event
      await eventBus.publish(EVENT_TOPICS.RIDE_REQUESTED, {
        rideId,
        customerId,
        vehicleClass: data.vehicleClass,
        pickup: { ...data.pickupLocation, address: data.pickupAddress },
        dropoff: { ...data.dropoffLocation, address: data.dropoffAddress },
        estimatedDistanceKm: route.distanceKm,
        estimatedDurationMin: route.estimatedDurationMin,
        estimatedFare,
        isSimulatedRoute: true,
        routingSource: 'haversine-simulated',
      });

      // Trigger geospatial matching immediately (best-effort synchronous handoff)
      let matchResult: Record<string, unknown> | null = null;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const resp = await fetch(`${MATCHING_SERVICE_URL}/matching/dispatch`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: req.headers.authorization ?? '',
          },
          body: JSON.stringify({ ride_id: rideId }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (resp.ok) {
          matchResult = (await resp.json()) as Record<string, unknown>;
        }
      } catch (err) {
        logger.warn({ err, rideId }, 'Matching dispatch call deferred/unavailable');
      }

      const fresh = await db.query(`${RIDE_SELECT_SQL} WHERE r.id = $1`, [rideId]);
      res.status(201).json({
        ride: formatRideRow(fresh.rows[0]),
        matching: matchResult,
      });
    })
  );

  // List rides (scoped by role)
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const status = typeof req.query.status === 'string' ? req.query.status : null;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30)));
      const role = req.user!.role;
      const userId = req.user!.sub;

      let sql = RIDE_SELECT_SQL;
      const params: unknown[] = [];

      if (role === 'customer') {
        params.push(userId, status, limit);
        sql += ` WHERE r.customer_id = $1 AND ($2::varchar IS NULL OR r.status = $2) ORDER BY r.created_at DESC LIMIT $3`;
      } else if (role === 'driver') {
        params.push(userId, status, limit);
        sql += ` WHERE r.driver_id = $1 AND ($2::varchar IS NULL OR r.status = $2) ORDER BY r.created_at DESC LIMIT $3`;
      } else {
        params.push(status, limit);
        sql += ` WHERE ($1::varchar IS NULL OR r.status = $1) ORDER BY r.created_at DESC LIMIT $2`;
      }

      const result = await db.query(sql, params);
      res.status(200).json({ rides: result.rows.map(formatRideRow) });
    })
  );

  // Get single ride detail + status history
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const result = await db.query(`${RIDE_SELECT_SQL} WHERE r.id = $1 LIMIT 1`, [String(req.params.id)]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Ride not found' });
        return;
      }

      const row = result.rows[0];
      const isParticipant =
        row.customer_id === req.user!.sub || row.driver_id === req.user!.sub;
      if (req.user!.role !== 'admin' && !isParticipant) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      const history = await db.query(
        `SELECT id, from_status, to_status, changed_by, reason, metadata, created_at
         FROM ride_status_history WHERE ride_id = $1 ORDER BY created_at ASC`,
        [String(req.params.id)]
      );

      res.status(200).json({
        ride: formatRideRow(row),
        statusHistory: history.rows.map((h) => ({
          id: h.id,
          fromStatus: h.from_status,
          toStatus: h.to_status,
          changedBy: h.changed_by,
          reason: h.reason,
          metadata: h.metadata,
          createdAt: h.created_at,
        })),
      });
    })
  );

  // Driver/Admin advances ride lifecycle (DRIVER_ARRIVED -> IN_PROGRESS -> COMPLETED)
  router.patch(
    '/:id/status',
    requireRole('driver', 'admin'),
    asyncHandler(async (req, res) => {
      const parsed = updateRideStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const rideId = String(req.params.id);
      const nextStatus = parsed.data.status as RideStatus;
      const actorId = req.user!.sub;
      const client = await db.connect();

      let previousStatus: RideStatus = 'ACCEPTED';
      let customerId = '';
      let driverId: string | null = null;
      let finalFareValue: number | null = null;

      try {
        await client.query('BEGIN');

        const rideRes = await client.query(
          `SELECT id, customer_id, driver_id, vehicle_class, status,
                  estimated_distance_km, estimated_duration_min, estimated_fare, started_at
           FROM rides WHERE id = $1 FOR UPDATE`,
          [rideId]
        );
        if (rideRes.rowCount === 0) {
          await client.query('ROLLBACK');
          res.status(404).json({ error: 'Ride not found' });
          return;
        }

        const ride = rideRes.rows[0];
        if (req.user!.role === 'driver' && ride.driver_id !== actorId) {
          await client.query('ROLLBACK');
          res.status(403).json({ error: 'Only the assigned driver can update this ride' });
          return;
        }

        previousStatus = ride.status as RideStatus;
        customerId = ride.customer_id;
        driverId = ride.driver_id;

        if (!canTransitionRideStatus(previousStatus, nextStatus)) {
          await client.query('ROLLBACK');
          res.status(409).json({
            error: `Invalid state transition from ${previousStatus} to ${nextStatus}`,
          });
          return;
        }

        if (nextStatus === 'DRIVER_ARRIVED') {
          await client.query(
            `UPDATE rides SET status = 'DRIVER_ARRIVED', arrived_at = NOW() WHERE id = $1`,
            [rideId]
          );
        } else if (nextStatus === 'IN_PROGRESS') {
          await client.query(
            `UPDATE rides SET status = 'IN_PROGRESS', started_at = NOW() WHERE id = $1`,
            [rideId]
          );
        } else if (nextStatus === 'COMPLETED') {
          const actualDistanceKm =
            parsed.data.actualDistanceKm ?? Number(ride.estimated_distance_km);
          let actualDurationMin = parsed.data.actualDurationMin;
          if (actualDurationMin === undefined) {
            if (ride.started_at) {
              const elapsedMin = (Date.now() - new Date(ride.started_at).getTime()) / 60_000;
              actualDurationMin = Number(
                Math.max(1, Math.max(elapsedMin, Number(ride.estimated_duration_min) * 0.5)).toFixed(2)
              );
            } else {
              actualDurationMin = Number(ride.estimated_duration_min);
            }
          }

          const ruleRes = await client.query(
            `SELECT base_fare, per_km_rate, per_minute_rate, minimum_fare, surge_multiplier
             FROM fare_rules WHERE vehicle_class = $1 LIMIT 1`,
            [ride.vehicle_class]
          );
          finalFareValue =
            ruleRes.rowCount && ruleRes.rowCount > 0
              ? computeFareFromRule(ruleRes.rows[0], actualDistanceKm, actualDurationMin)
              : Number(ride.estimated_fare);

          await client.query(
            `UPDATE rides
             SET status = 'COMPLETED',
                 completed_at = NOW(),
                 actual_distance_km = $2,
                 actual_duration_min = $3,
                 final_fare = $4
             WHERE id = $1`,
            [rideId, actualDistanceKm, actualDurationMin, finalFareValue]
          );

          if (driverId) {
            await client.query(
              `UPDATE drivers
               SET is_available = TRUE, total_completed_rides = total_completed_rides + 1
               WHERE user_id = $1`,
              [driverId]
            );
          }

          await client.query(
            `UPDATE customer_profiles SET total_rides = total_rides + 1 WHERE user_id = $1`,
            [customerId]
          );
        }

        await client.query(
          `INSERT INTO ride_status_history (ride_id, from_status, to_status, changed_by, reason)
           VALUES ($1, $2, $3, $4, $5)`,
          [rideId, previousStatus, nextStatus, actorId, parsed.data.reason ?? `Transition to ${nextStatus}`]
        );

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      await eventBus.publish(EVENT_TOPICS.RIDE_STATUS_CHANGED, {
        rideId,
        customerId,
        driverId,
        fromStatus: previousStatus,
        toStatus: nextStatus,
        changedBy: actorId,
        reason: parsed.data.reason,
      });

      // Trigger simulated payment capture on ride completion
      let paymentResult: Record<string, unknown> | null = null;
      if (nextStatus === 'COMPLETED') {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const resp = await fetch(`${FARE_PAYMENT_SERVICE_URL}/payments/process`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: req.headers.authorization ?? '',
            },
            body: JSON.stringify({ rideId }),
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (resp.ok) {
            paymentResult = (await resp.json()) as Record<string, unknown>;
          }
        } catch (err) {
          logger.warn({ err, rideId, finalFareValue }, 'Payment trigger deferred/unavailable');
        }
      }

      const fresh = await db.query(`${RIDE_SELECT_SQL} WHERE r.id = $1`, [rideId]);
      res.status(200).json({
        ride: formatRideRow(fresh.rows[0]),
        payment: paymentResult,
      });
    })
  );

  // Cancel ride
  router.post(
    '/:id/cancel',
    asyncHandler(async (req, res) => {
      const parsed = cancelRideSchema.safeParse(req.body ?? {});
      const reason = parsed.success ? parsed.data.reason : 'Cancelled by user';
      const rideId = String(req.params.id);
      const actorId = req.user!.sub;
      const actorRole = req.user!.role;

      const client = await db.connect();
      let previousStatus: RideStatus = 'REQUESTED';
      let customerId = '';
      let driverId: string | null = null;

      try {
        await client.query('BEGIN');
        const rideRes = await client.query(
          `SELECT id, customer_id, driver_id, status FROM rides WHERE id = $1 FOR UPDATE`,
          [rideId]
        );
        if (rideRes.rowCount === 0) {
          await client.query('ROLLBACK');
          res.status(404).json({ error: 'Ride not found' });
          return;
        }

        const ride = rideRes.rows[0];
        const canCancel =
          actorRole === 'admin' || ride.customer_id === actorId || ride.driver_id === actorId;
        if (!canCancel) {
          await client.query('ROLLBACK');
          res.status(403).json({ error: 'Forbidden' });
          return;
        }

        previousStatus = ride.status as RideStatus;
        customerId = ride.customer_id;
        driverId = ride.driver_id;

        if (!canTransitionRideStatus(previousStatus, 'CANCELLED')) {
          await client.query('ROLLBACK');
          res.status(409).json({ error: `Cannot cancel ride in status ${previousStatus}` });
          return;
        }

        await client.query(
          `UPDATE rides
           SET status = 'CANCELLED',
               cancelled_by = $2,
               cancellation_reason = $3,
               cancelled_at = NOW()
           WHERE id = $1`,
          [rideId, actorRole, reason]
        );

        await client.query(
          `UPDATE ride_offers SET status = 'EXPIRED', responded_at = NOW()
           WHERE ride_id = $1 AND status = 'OFFERED'`,
          [rideId]
        );

        if (driverId) {
          await client.query(`UPDATE drivers SET is_available = TRUE WHERE user_id = $1`, [driverId]);
        }

        await client.query(
          `INSERT INTO ride_status_history (ride_id, from_status, to_status, changed_by, reason)
           VALUES ($1, $2, 'CANCELLED', $3, $4)`,
          [rideId, previousStatus, actorId, reason]
        );

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      await eventBus.publish(EVENT_TOPICS.RIDE_CANCELLED, {
        rideId,
        customerId,
        driverId,
        cancelledBy: actorRole,
        reason,
      });

      await eventBus.publish(EVENT_TOPICS.RIDE_STATUS_CHANGED, {
        rideId,
        customerId,
        driverId,
        fromStatus: previousStatus,
        toStatus: 'CANCELLED',
        changedBy: actorId,
        reason,
      });

      const fresh = await db.query(`${RIDE_SELECT_SQL} WHERE r.id = $1`, [rideId]);
      res.status(200).json({ ride: formatRideRow(fresh.rows[0]) });
    })
  );

  // Rate completed ride (updates real average_rating in PostgreSQL)
  router.post(
    '/:id/rate',
    requireRole('customer', 'driver'),
    asyncHandler(async (req, res) => {
      const parsed = rateRideSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const rideId = String(req.params.id);
      const raterId = req.user!.sub;
      const raterRole = req.user!.role as 'customer' | 'driver';

      const rideRes = await db.query(
        `SELECT id, customer_id, driver_id, status FROM rides WHERE id = $1 LIMIT 1`,
        [rideId]
      );
      if (rideRes.rowCount === 0) {
        res.status(404).json({ error: 'Ride not found' });
        return;
      }

      const ride = rideRes.rows[0];
      if (ride.status !== 'COMPLETED') {
        res.status(409).json({ error: 'Only completed rides can be rated' });
        return;
      }

      const rateeId = raterRole === 'customer' ? ride.driver_id : ride.customer_id;
      if (
        !rateeId ||
        (raterRole === 'customer' && ride.customer_id !== raterId) ||
        (raterRole === 'driver' && ride.driver_id !== raterId)
      ) {
        res.status(403).json({ error: 'Only ride participants can submit ratings' });
        return;
      }

      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO ratings (ride_id, rater_id, ratee_id, rater_role, score, comment)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [rideId, raterId, rateeId, raterRole, parsed.data.score, parsed.data.comment ?? null]
        );

        const avgRes = await client.query<{ avg_score: string }>(
          `SELECT ROUND(AVG(score)::numeric, 2) AS avg_score FROM ratings WHERE ratee_id = $1`,
          [rateeId]
        );
        const avgScore = Number(avgRes.rows[0]?.avg_score ?? 5.0);

        if (raterRole === 'customer') {
          await client.query(`UPDATE drivers SET average_rating = $2 WHERE user_id = $1`, [
            rateeId,
            avgScore,
          ]);
        } else {
          await client.query(`UPDATE customer_profiles SET average_rating = $2 WHERE user_id = $1`, [
            rateeId,
            avgScore,
          ]);
        }

        await client.query('COMMIT');
        res.status(201).json({
          rideId,
          rateeId,
          score: parsed.data.score,
          updatedAverageRating: avgScore,
        });
      } catch (err: unknown) {
        await client.query('ROLLBACK');
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
          res.status(409).json({ error: 'You have already rated this ride' });
          return;
        }
        throw err;
      } finally {
        client.release();
      }
    })
  );

  return router;
}
