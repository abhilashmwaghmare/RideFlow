import type { Server as SocketIOServer } from 'socket.io';
import { EVENT_TOPICS, type EventBus, type Logger } from '@rideflow/shared';
import { db, DRIVERS_GEO_KEY, redis } from './db';

const CENTER_LAT = Number(process.env.SIMULATION_CENTER_LAT ?? 12.9716);
const CENTER_LNG = Number(process.env.SIMULATION_CENTER_LNG ?? 77.5946);

export interface LocationUpdateInput {
  driverId: string;
  lat: number;
  lng: number;
  headingDeg?: number;
  speedKmh?: number;
  isSimulatedLocation: boolean;
  rideId?: string | null;
}

/**
 * Compute next smooth step toward a target coordinate or random urban cruise.
 */
export function computeNextSimulatedStep(
  currentLat: number,
  currentLng: number,
  targetLat: number | null,
  targetLng: number | null,
  stepDegrees = 0.0012
): { lat: number; lng: number; headingDeg: number; speedKmh: number } {
  let dLat: number;
  let dLng: number;

  if (targetLat !== null && targetLng !== null) {
    const diffLat = targetLat - currentLat;
    const diffLng = targetLng - currentLng;
    const dist = Math.hypot(diffLat, diffLng);
    if (dist <= stepDegrees) {
      dLat = diffLat;
      dLng = diffLng;
    } else {
      dLat = (diffLat / dist) * stepDegrees;
      dLng = (diffLng / dist) * stepDegrees;
    }
  } else {
    // Gentle drift within ~3km of metro center
    const angle = Math.random() * Math.PI * 2;
    dLat = Math.cos(angle) * stepDegrees * 0.7;
    dLng = Math.sin(angle) * stepDegrees * 0.7;
    if (Math.hypot(currentLat + dLat - CENTER_LAT, currentLng + dLng - CENTER_LNG) > 0.04) {
      dLat = (CENTER_LAT - currentLat) * 0.1;
      dLng = (CENTER_LNG - currentLng) * 0.1;
    }
  }

  const nextLat = Number((currentLat + dLat).toFixed(6));
  const nextLng = Number((currentLng + dLng).toFixed(6));
  const headingDeg = Number((((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360).toFixed(1));
  const speedKmh = Number((18 + Math.random() * 16).toFixed(1));
  return { lat: nextLat, lng: nextLng, headingDeg, speedKmh };
}

export async function recordDriverLocation(
  input: LocationUpdateInput,
  io: SocketIOServer,
  eventBus: EventBus
): Promise<void> {
  const recordedAt = new Date().toISOString();

  await db.query(
    `UPDATE drivers
     SET current_location = ST_SetSRID(ST_MakePoint($3::double precision, $2::double precision), 4326)::geography,
         heading_deg = COALESCE($4, heading_deg),
         speed_kmh = COALESCE($5, speed_kmh),
         is_simulated_location = $6,
         location_updated_at = NOW()
     WHERE user_id = $1`,
    [
      input.driverId,
      input.lat,
      input.lng,
      input.headingDeg ?? null,
      input.speedKmh ?? null,
      input.isSimulatedLocation,
    ]
  );

  // Sync Redis GEO index for available online drivers
  const availCheck = await db.query<{ is_online: boolean; is_available: boolean }>(
    `SELECT is_online, is_available FROM drivers WHERE user_id = $1 LIMIT 1`,
    [input.driverId]
  );
  const driverState = availCheck.rows[0];
  if (driverState?.is_online && driverState?.is_available) {
    await redis.geoadd(DRIVERS_GEO_KEY, input.lng, input.lat, input.driverId);
  }

  // Look up active ride if not supplied
  let activeRideId = input.rideId ?? null;
  if (!activeRideId) {
    const rideRes = await db.query<{ id: string }>(
      `SELECT id FROM rides
       WHERE driver_id = $1 AND status IN ('ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS')
       LIMIT 1`,
      [input.driverId]
    );
    activeRideId = rideRes.rows[0]?.id ?? null;
  }

  const payload = {
    driverId: input.driverId,
    lat: input.lat,
    lng: input.lng,
    headingDeg: input.headingDeg,
    speedKmh: input.speedKmh,
    isSimulatedLocation: input.isSimulatedLocation,
    rideId: activeRideId,
    recordedAt,
  };

  io.to('fleet:admin').emit('driver:location', payload);
  io.to(`driver:${input.driverId}`).emit('driver:location', payload);
  if (activeRideId) {
    io.to(`ride:${activeRideId}`).emit('driver:location', payload);
  }

  await eventBus.publish(EVENT_TOPICS.DRIVER_LOCATION_UPDATED, payload);
}

/**
 * Classroom GPS movement simulator controlled by Admin Dashboard / API.
 * Moves all verified online drivers in real PostgreSQL + Redis + Socket.IO.
 */
export class FleetGpsSimulator {
  private timer: NodeJS.Timeout | null = null;
  private intervalMs = 3000;
  private tickCount = 0;

  constructor(
    private readonly io: SocketIOServer,
    private readonly eventBus: EventBus,
    private readonly logger: Logger
  ) {}

  getStatus() {
    return {
      running: this.timer !== null,
      intervalMs: this.intervalMs,
      tickCount: this.tickCount,
      isSimulated: true,
      note: 'Classroom GPS simulator moves verified online drivers in PostgreSQL/PostGIS, Redis GEO, and Socket.IO.',
    };
  }

  start(intervalMs = 3000) {
    if (this.timer) return this.getStatus();
    this.intervalMs = Math.max(1000, Math.min(30_000, intervalMs));
    this.timer = setInterval(() => {
      void this.tick().catch((err) => {
        this.logger.error({ err }, 'Simulator tick failed');
      });
    }, this.intervalMs);
    this.logger.info({ intervalMs: this.intervalMs }, 'Classroom GPS simulator started');
    return this.getStatus();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.logger.info('Classroom GPS simulator stopped');
    }
    return this.getStatus();
  }

  async tick(): Promise<number> {
    const result = await db.query<{
      driver_id: string;
      lat: number | null;
      lng: number | null;
      ride_id: string | null;
      ride_status: string | null;
      pickup_lat: number | null;
      pickup_lng: number | null;
      dropoff_lat: number | null;
      dropoff_lng: number | null;
    }>(
      `SELECT
         d.user_id AS driver_id,
         ST_Y(d.current_location::geometry) AS lat,
         ST_X(d.current_location::geometry) AS lng,
         r.id AS ride_id,
         r.status AS ride_status,
         ST_Y(r.pickup_location::geometry) AS pickup_lat,
         ST_X(r.pickup_location::geometry) AS pickup_lng,
         ST_Y(r.dropoff_location::geometry) AS dropoff_lat,
         ST_X(r.dropoff_location::geometry) AS dropoff_lng
       FROM drivers d
       LEFT JOIN rides r
         ON r.driver_id = d.user_id
        AND r.status IN ('ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS')
       WHERE d.verification_status = 'verified' AND d.is_online = TRUE`
    );

    for (const row of result.rows) {
      const curLat = row.lat !== null ? Number(row.lat) : CENTER_LAT;
      const curLng = row.lng !== null ? Number(row.lng) : CENTER_LNG;

      let targetLat: number | null = null;
      let targetLng: number | null = null;
      if (row.ride_status === 'ACCEPTED' && row.pickup_lat !== null && row.pickup_lng !== null) {
        targetLat = Number(row.pickup_lat);
        targetLng = Number(row.pickup_lng);
      } else if (
        row.ride_status === 'IN_PROGRESS' &&
        row.dropoff_lat !== null &&
        row.dropoff_lng !== null
      ) {
        targetLat = Number(row.dropoff_lat);
        targetLng = Number(row.dropoff_lng);
      }

      const next = computeNextSimulatedStep(curLat, curLng, targetLat, targetLng);
      await recordDriverLocation(
        {
          driverId: row.driver_id,
          lat: next.lat,
          lng: next.lng,
          headingDeg: next.headingDeg,
          speedKmh: next.speedKmh,
          isSimulatedLocation: true,
          rideId: row.ride_id,
        },
        this.io,
        this.eventBus
      );
    }

    this.tickCount += 1;
    return result.rowCount ?? 0;
  }
}
