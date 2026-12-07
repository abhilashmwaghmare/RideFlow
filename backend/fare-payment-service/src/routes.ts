import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { estimateHaversineRoute, EVENT_TOPICS, type EventBus } from '@rideflow/shared';
import { db, FARE_RULES_CACHE_KEY, redis } from './db';
import { requireAuth, requireRole, type AuthenticatedRequest } from './authMiddleware';
import { calculateDetailedFare, generateReceiptNumber, type FareRuleRow } from './fareEngine';

const asyncHandler =
  (fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };

const estimateSchema = z.object({
  pickupLocation: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  dropoffLocation: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  vehicleClass: z.enum(['ECONOMY', 'COMFORT', 'XL']).optional(),
});

const updateRuleSchema = z.object({
  baseFare: z.number().min(0).max(500).optional(),
  perKmRate: z.number().min(0).max(100).optional(),
  perMinuteRate: z.number().min(0).max(50).optional(),
  minimumFare: z.number().min(0).max(500).optional(),
  cancellationFee: z.number().min(0).max(200).optional(),
  surgeMultiplier: z.number().min(1).max(5).optional(),
  isActive: z.boolean().optional(),
});

const processPaymentSchema = z.object({
  rideId: z.string().uuid(),
  // Strictly simulated methods — never accepts or stores raw credit card numbers
  paymentMethod: z.enum(['SIMULATED_WALLET', 'SIMULATED_CARD', 'CASH']).optional(),
});

export function createFareRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  // List all active fare rules (Redis 60s read-through cache, invalidated on PATCH)
  router.get(
    '/rules',
    asyncHandler(async (_req, res) => {
      try {
        const cached = await redis.get(FARE_RULES_CACHE_KEY);
        if (cached) {
          res.setHeader('X-Cache', 'HIT');
          res.status(200).json({ rules: JSON.parse(cached) });
          return;
        }
      } catch {
        // Fallback cleanly to PostgreSQL if Redis cache is unavailable
      }

      const result = await db.query(
        `SELECT id, vehicle_class, currency, base_fare, per_km_rate, per_minute_rate,
                minimum_fare, cancellation_fee, surge_multiplier, is_active, updated_at
         FROM fare_rules
         ORDER BY base_fare ASC`
      );
      const rules = result.rows.map((r) => ({
        id: r.id,
        vehicleClass: r.vehicle_class,
        currency: r.currency,
        baseFare: Number(r.base_fare),
        perKmRate: Number(r.per_km_rate),
        perMinuteRate: Number(r.per_minute_rate),
        minimumFare: Number(r.minimum_fare),
        cancellationFee: Number(r.cancellation_fee),
        surgeMultiplier: Number(r.surge_multiplier),
        isActive: r.is_active,
        updatedAt: r.updated_at,
      }));

      await redis.set(FARE_RULES_CACHE_KEY, JSON.stringify(rules), 'EX', 60).catch(() => {});
      res.setHeader('X-Cache', 'MISS');
      res.status(200).json({ rules });
    })
  );

  // Admin updates dynamic fare rule / surge multiplier
  router.patch(
    '/rules/:vehicleClass',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const vehicleClass = String(req.params.vehicleClass).toUpperCase();
      if (!['ECONOMY', 'COMFORT', 'XL'].includes(vehicleClass)) {
        res.status(400).json({ error: 'Invalid vehicleClass (ECONOMY, COMFORT, XL)' });
        return;
      }

      const parsed = updateRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const d = parsed.data;
      const result = await db.query(
        `UPDATE fare_rules
         SET base_fare        = COALESCE($2, base_fare),
             per_km_rate      = COALESCE($3, per_km_rate),
             per_minute_rate  = COALESCE($4, per_minute_rate),
             minimum_fare     = COALESCE($5, minimum_fare),
             cancellation_fee = COALESCE($6, cancellation_fee),
             surge_multiplier = COALESCE($7, surge_multiplier),
             is_active        = COALESCE($8, is_active),
             updated_by       = $9
         WHERE vehicle_class = $1
         RETURNING id, vehicle_class, currency, base_fare, per_km_rate, per_minute_rate,
                   minimum_fare, cancellation_fee, surge_multiplier, is_active, updated_at`,
        [
          vehicleClass,
          d.baseFare ?? null,
          d.perKmRate ?? null,
          d.perMinuteRate ?? null,
          d.minimumFare ?? null,
          d.cancellationFee ?? null,
          d.surgeMultiplier ?? null,
          d.isActive ?? null,
          req.user!.sub,
        ]
      );

      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Fare rule not found' });
        return;
      }
      await redis.del(FARE_RULES_CACHE_KEY).catch(() => {});
      const r = result.rows[0];
      res.status(200).json({
        rule: {
          id: r.id,
          vehicleClass: r.vehicle_class,
          currency: r.currency,
          baseFare: Number(r.base_fare),
          perKmRate: Number(r.per_km_rate),
          perMinuteRate: Number(r.per_minute_rate),
          minimumFare: Number(r.minimum_fare),
          cancellationFee: Number(r.cancellation_fee),
          surgeMultiplier: Number(r.surge_multiplier),
          isActive: r.is_active,
          updatedAt: r.updated_at,
        },
      });
    })
  );

  // Estimate fare across one or all vehicle classes (with explicit Haversine simulation transparency)
  router.post(
    '/estimate',
    asyncHandler(async (req, res) => {
      const parsed = estimateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const route = estimateHaversineRoute(
        parsed.data.pickupLocation,
        parsed.data.dropoffLocation
      );

      const rulesResult = await db.query<FareRuleRow>(
        `SELECT vehicle_class, currency, base_fare, per_km_rate, per_minute_rate,
                minimum_fare, cancellation_fee, surge_multiplier
         FROM fare_rules
         WHERE is_active = TRUE
           AND ($1::varchar IS NULL OR vehicle_class = $1)
         ORDER BY base_fare ASC`,
        [parsed.data.vehicleClass ?? null]
      );

      const estimates = rulesResult.rows.map((rule) =>
        calculateDetailedFare(rule, route.distanceKm, route.estimatedDurationMin)
      );

      res.status(200).json({
        distanceKm: route.distanceKm,
        straightLineKm: route.straightLineKm,
        estimatedDurationMin: route.estimatedDurationMin,
        simulation: route.simulation,
        estimates,
      });
    })
  );

  return router;
}

export function createPaymentRouter(eventBus: EventBus): Router {
  const router = Router();
  router.use(requireAuth);

  // Process simulated payment and issue digital receipt for a completed ride (idempotent)
  router.post(
    '/process',
    asyncHandler(async (req, res) => {
      const parsed = processPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }

      const { rideId } = parsed.data;

      // Return existing receipt if already captured (idempotency)
      const existing = await db.query(
        `SELECT id, ride_id, customer_id, driver_id, amount, currency, payment_method,
                status, is_simulated_payment, receipt_number, fare_breakdown, paid_at, created_at
         FROM payments WHERE ride_id = $1 LIMIT 1`,
        [rideId]
      );
      if (existing.rowCount && existing.rowCount > 0) {
        const p = existing.rows[0];
        res.status(200).json({
          payment: formatPaymentRow(p),
          idempotent: true,
        });
        return;
      }

      const rideRes = await db.query(
        `SELECT r.id, r.customer_id, r.driver_id, r.vehicle_class, r.status,
                COALESCE(r.actual_distance_km, r.estimated_distance_km) AS distance_km,
                COALESCE(r.actual_duration_min, r.estimated_duration_min) AS duration_min,
                r.final_fare, r.estimated_fare, r.currency,
                cp.default_payment_method
         FROM rides r
         LEFT JOIN customer_profiles cp ON cp.user_id = r.customer_id
         WHERE r.id = $1 LIMIT 1`,
        [rideId]
      );

      if (rideRes.rowCount === 0) {
        res.status(404).json({ error: 'Ride not found' });
        return;
      }

      const ride = rideRes.rows[0];
      const isAuthorized =
        req.user!.role === 'admin' ||
        req.user!.sub === ride.customer_id ||
        req.user!.sub === ride.driver_id;
      if (!isAuthorized) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      if (ride.status !== 'COMPLETED') {
        res.status(409).json({
          error: `Payment can only be captured for COMPLETED rides (current: ${ride.status})`,
        });
        return;
      }

      const ruleRes = await db.query<FareRuleRow>(
        `SELECT vehicle_class, currency, base_fare, per_km_rate, per_minute_rate,
                minimum_fare, cancellation_fee, surge_multiplier
         FROM fare_rules WHERE vehicle_class = $1 LIMIT 1`,
        [ride.vehicle_class]
      );

      const breakdown =
        ruleRes.rowCount && ruleRes.rowCount > 0
          ? calculateDetailedFare(
              ruleRes.rows[0],
              Number(ride.distance_km),
              Number(ride.duration_min)
            )
          : {
              vehicleClass: ride.vehicle_class,
              currency: ride.currency,
              distanceKm: Number(ride.distance_km),
              durationMin: Number(ride.duration_min),
              totalFare: Number(ride.final_fare ?? ride.estimated_fare),
              isSimulatedRoute: true,
              routingSource: 'haversine-simulated',
            };

      const amount = Number(ride.final_fare ?? breakdown.totalFare);
      const paymentMethod =
        parsed.data.paymentMethod ?? ride.default_payment_method ?? 'SIMULATED_WALLET';
      const receiptNumber = generateReceiptNumber();

      const inserted = await db.query(
        `INSERT INTO payments (
           ride_id, customer_id, driver_id, amount, currency,
           payment_method, status, is_simulated_payment, receipt_number, fare_breakdown, paid_at
         ) VALUES ($1, $2, $3, $4, $5, $6, 'CAPTURED', TRUE, $7, $8::jsonb, NOW())
         RETURNING id, ride_id, customer_id, driver_id, amount, currency, payment_method,
                   status, is_simulated_payment, receipt_number, fare_breakdown, paid_at, created_at`,
        [
          rideId,
          ride.customer_id,
          ride.driver_id,
          amount,
          ride.currency,
          paymentMethod,
          receiptNumber,
          JSON.stringify(breakdown),
        ]
      );

      const payment = formatPaymentRow(inserted.rows[0]);

      await eventBus.publish(EVENT_TOPICS.PAYMENT_COMPLETED, {
        paymentId: payment.id,
        rideId: payment.rideId,
        customerId: payment.customerId,
        driverId: payment.driverId,
        amount: payment.amount,
        currency: payment.currency,
        receiptNumber: payment.receiptNumber,
        isSimulatedPayment: true,
      });

      res.status(201).json({ payment });
    })
  );

  // Get digital receipt by rideId
  router.get(
    '/ride/:rideId',
    asyncHandler(async (req, res) => {
      const result = await db.query(
        `SELECT id, ride_id, customer_id, driver_id, amount, currency, payment_method,
                status, is_simulated_payment, receipt_number, fare_breakdown, paid_at, created_at
         FROM payments WHERE ride_id = $1 LIMIT 1`,
        [String(req.params.rideId)]
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Receipt not found for ride' });
        return;
      }

      const row = result.rows[0];
      if (
        req.user!.role !== 'admin' &&
        req.user!.sub !== row.customer_id &&
        req.user!.sub !== row.driver_id
      ) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      res.status(200).json({ payment: formatPaymentRow(row) });
    })
  );

  // Payment / earnings history scoped by role
  router.get(
    '/history',
    asyncHandler(async (req, res) => {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30)));
      const role = req.user!.role;
      const userId = req.user!.sub;

      let sql = `SELECT id, ride_id, customer_id, driver_id, amount, currency, payment_method,
                        status, is_simulated_payment, receipt_number, fare_breakdown, paid_at, created_at
                 FROM payments`;
      const params: unknown[] = [];

      if (role === 'customer') {
        params.push(userId, limit);
        sql += ` WHERE customer_id = $1 ORDER BY created_at DESC LIMIT $2`;
      } else if (role === 'driver') {
        params.push(userId, limit);
        sql += ` WHERE driver_id = $1 ORDER BY created_at DESC LIMIT $2`;
      } else {
        params.push(limit);
        sql += ` ORDER BY created_at DESC LIMIT $1`;
      }

      const result = await db.query(sql, params);
      res.status(200).json({ payments: result.rows.map(formatPaymentRow) });
    })
  );

  // Admin simulated refund
  router.post(
    '/:id/refund',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const result = await db.query(
        `UPDATE payments SET status = 'REFUNDED'
         WHERE id = $1 AND status = 'CAPTURED'
         RETURNING id, ride_id, customer_id, driver_id, amount, currency, payment_method,
                   status, is_simulated_payment, receipt_number, fare_breakdown, paid_at, created_at`,
        [String(req.params.id)]
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Captured payment not found' });
        return;
      }
      res.status(200).json({ payment: formatPaymentRow(result.rows[0]) });
    })
  );

  return router;
}

function formatPaymentRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    rideId: String(row.ride_id),
    customerId: String(row.customer_id),
    driverId: row.driver_id ? String(row.driver_id) : null,
    amount: Number(row.amount),
    currency: String(row.currency),
    paymentMethod: String(row.payment_method),
    status: String(row.status),
    isSimulatedPayment: Boolean(row.is_simulated_payment),
    receiptNumber: String(row.receipt_number),
    fareBreakdown: row.fare_breakdown,
    paidAt: row.paid_at,
    createdAt: row.created_at,
  };
}
