import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { Server as SocketIOServer } from 'socket.io';
import { createEventBus, createLogger, createServiceMetrics, type JwtUserPayload } from '@rideflow/shared';
import { db, DRIVERS_GEO_KEY, redis } from './db';
import { verifyToken } from './authMiddleware';
import { FleetGpsSimulator, recordDriverLocation } from './simulator';
import { createLocationRouter, locationUpdateSchema } from './routes';

const SERVICE_NAME = 'location-service';
const PORT = Number(process.env.PORT ?? 8006);
const CORS_ORIGINS = (process.env.CORS_ORIGIN ?? 'http://localhost')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const logger = createLogger(SERVICE_NAME);
const metrics = createServiceMetrics(SERVICE_NAME);
const eventBus = createEventBus({ serviceName: SERVICE_NAME, logger });

const app = express();
app.use(helmet());
app.use(express.json({ limit: '64kb' }));

const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: CORS_ORIGINS,
    credentials: true,
  },
});

const simulator = new FleetGpsSimulator(io, eventBus, logger);

app.use((req: Request, res: Response, next: NextFunction) => {
  const end = metrics.httpRequestDurationSeconds.startTimer();
  res.on('finish', () => {
    const labels = {
      method: req.method,
      route: String(req.route?.path ?? req.path),
      status_code: String(res.statusCode),
    };
    metrics.httpRequestsTotal.inc(labels);
    end(labels);
  });
  next();
});

app.get('/health', async (_req: Request, res: Response) => {
  try {
    await db.query('SELECT 1');
    const pong = await redis.ping();
    res.status(200).json({
      status: 'ok',
      service: SERVICE_NAME,
      db: 'connected',
      redis: pong === 'PONG' ? 'connected' : 'degraded',
      connectedSockets: io.engine.clientsCount,
      simulator: simulator.getStatus(),
    });
  } catch (err) {
    logger.error({ err }, 'Health check failed');
    res.status(503).json({ status: 'unhealthy', service: SERVICE_NAME });
  }
});

app.get('/metrics', async (_req: Request, res: Response) => {
  res.setHeader('Content-Type', metrics.contentType);
  res.send(await metrics.getMetricsText());
});

app.use('/locations', createLocationRouter(io, eventBus, simulator));

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err }, 'Unhandled error in location-service');
  res.status(500).json({ error: 'Internal server error' });
});

// Socket.IO JWT handshake + live room management
io.use((socket, next) => {
  const rawToken =
    (socket.handshake.auth?.token as string | undefined) ||
    (socket.handshake.query?.token as string | undefined);
  if (!rawToken) {
    next(new Error('Authentication token required'));
    return;
  }
  try {
    const clean = rawToken.startsWith('Bearer ') ? rawToken.slice(7).trim() : rawToken.trim();
    const user = verifyToken(clean);
    (socket.data as { user?: JwtUserPayload }).user = user;
    next();
  } catch {
    next(new Error('Invalid or expired token'));
  }
});

io.on('connection', (socket) => {
  const user = (socket.data as { user: JwtUserPayload }).user;
  if (user.role === 'admin') {
    void socket.join('fleet:admin');
  } else if (user.role === 'driver') {
    void socket.join(`driver:${user.sub}`);
  }

  socket.on('ride:subscribe', (rideId: string) => {
    if (typeof rideId === 'string' && rideId.length > 0) {
      void socket.join(`ride:${rideId}`);
    }
  });

  socket.on('ride:unsubscribe', (rideId: string) => {
    if (typeof rideId === 'string' && rideId.length > 0) {
      void socket.leave(`ride:${rideId}`);
    }
  });

  socket.on('driver:location:update', async (payload: unknown) => {
    if (user.role !== 'driver') return;
    const parsed = locationUpdateSchema.safeParse(payload);
    if (!parsed.success) return;
    try {
      await recordDriverLocation(
        {
          driverId: user.sub,
          ...parsed.data,
        },
        io,
        eventBus
      );
    } catch (err) {
      logger.error({ err, driverId: user.sub }, 'Failed recording WebSocket GPS update');
    }
  });
});

async function warmRedisGeoFromPostGIS(): Promise<void> {
  const rows = await db.query<{ driver_id: string; lat: number; lng: number }>(
    `SELECT user_id AS driver_id,
            ST_Y(current_location::geometry) AS lat,
            ST_X(current_location::geometry) AS lng
     FROM drivers
     WHERE verification_status = 'verified'
       AND is_online = TRUE
       AND is_available = TRUE
       AND current_location IS NOT NULL`
  );
  for (const r of rows.rows) {
    await redis.geoadd(DRIVERS_GEO_KEY, Number(r.lng), Number(r.lat), r.driver_id);
  }
  logger.info({ warmedDrivers: rows.rowCount ?? 0 }, 'Warmed Redis GEO index from PostGIS');
}

async function start(): Promise<void> {
  await redis.connect();
  await eventBus.connect();
  await warmRedisGeoFromPostGIS();

  server.listen(PORT, () => {
    logger.info({ port: PORT, eventBus: eventBus.mode }, 'location-service listening');
  });

  const shutdown = async () => {
    logger.info('Shutting down location-service');
    simulator.stop();
    io.close();
    server.close();
    await Promise.allSettled([db.end(), redis.quit(), eventBus.disconnect()]);
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start location-service');
  process.exit(1);
});
