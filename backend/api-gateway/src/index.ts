import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import Redis from 'ioredis';
import { z, type ZodSchema } from 'zod';
import { createLogger, createServiceMetrics } from '@rideflow/shared';
import { config } from './config';
import { createJwtAuthMiddleware, requireGatewayRole, type GatewayRequest } from './auth';
import { createRedisRateLimiter } from './rateLimit';
import { createServiceProxy } from './proxy';

const logger = createLogger(config.serviceName);
const metrics = createServiceMetrics(config.serviceName);
const redis = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 3 });

const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(
  cors({
    origin: config.corsOrigins,
    credentials: true,
  })
);
app.use(express.json({ limit: '128kb' }));

// Request correlation ID & Prometheus metrics
app.use((req: GatewayRequest, res: Response, next: NextFunction) => {
  const requestId = (req.headers['x-request-id'] as string | undefined) || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const end = metrics.httpRequestDurationSeconds.startTimer();
  res.on('finish', () => {
    const labels = {
      method: req.method,
      route: req.baseUrl || req.path,
      status_code: String(res.statusCode),
    };
    metrics.httpRequestsTotal.inc(labels);
    end(labels);
  });
  next();
});

function validateBody(schema: ZodSchema) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Gateway validation failed', details: parsed.error.flatten() });
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export const gatewayRideRequestSchema = z.object({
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

const authMiddleware = createJwtAuthMiddleware(redis);
const generalLimiter = createRedisRateLimiter(redis, {
  keyPrefix: 'api',
  maxRequests: 120,
  windowSeconds: 60,
});
const authLimiter = createRedisRateLimiter(redis, {
  keyPrefix: 'auth',
  maxRequests: 25,
  windowSeconds: 60,
});

app.get('/health', async (_req: Request, res: Response) => {
  try {
    const pong = await redis.ping();
    res.status(200).json({
      status: 'ok',
      service: config.serviceName,
      redis: pong === 'PONG' ? 'connected' : 'degraded',
    });
  } catch (err) {
    logger.error({ err }, 'Gateway health check failed');
    res.status(503).json({ status: 'unhealthy', service: config.serviceName });
  }
});

app.get('/api/health', async (_req: Request, res: Response) => {
  const entries = Object.entries(config.services);
  const checks = await Promise.all(
    entries.map(async ([name, url]) => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        const r = await fetch(`${url}/health`, { signal: controller.signal });
        clearTimeout(timer);
        return [name, r.ok ? 'ok' : `http_${r.status}`];
      } catch {
        return [name, 'unreachable'];
      }
    })
  );

  const downstream = Object.fromEntries(checks);
  res.status(200).json({
    status: 'ok',
    service: config.serviceName,
    downstream,
  });
});

app.get('/metrics', async (_req: Request, res: Response) => {
  res.setHeader('Content-Type', metrics.contentType);
  res.send(await metrics.getMetricsText());
});

// Apply Redis rate limiting across /api
app.use('/api', generalLimiter);

// 1. Auth Service (public register/login/refresh with stricter rate limit)
const authProxy = createServiceProxy(config.services.auth, '/auth');
app.post('/api/auth/register', authLimiter, (req, res) => {
  req.url = '/register';
  void authProxy(req, res);
});
app.post('/api/auth/login', authLimiter, (req, res) => {
  req.url = '/login';
  void authProxy(req, res);
});
app.post('/api/auth/refresh', authLimiter, (req, res) => {
  req.url = '/refresh';
  void authProxy(req, res);
});
app.use('/api/auth', authMiddleware, authProxy);

// 2. User Service
app.use('/api/users', authMiddleware, createServiceProxy(config.services.user, '/users'));

// 3. Driver Service
app.use('/api/drivers', authMiddleware, createServiceProxy(config.services.driver, '/drivers'));

// 4. Ride Booking Service (with edge Zod validation on ride creation)
const rideProxy = createServiceProxy(config.services.rideBooking, '/rides');
app.post('/api/rides', authMiddleware, validateBody(gatewayRideRequestSchema), (req, res) => {
  req.url = '/';
  void rideProxy(req, res);
});
app.use('/api/rides', authMiddleware, rideProxy);

// 5. Matching Service
app.use('/api/matching', authMiddleware, createServiceProxy(config.services.matching, '/matching'));

// 6. Location Service
app.use('/api/locations', authMiddleware, createServiceProxy(config.services.location, '/locations'));

// 7. Fare & Payment Service
app.use('/api/fares', authMiddleware, createServiceProxy(config.services.farePayment, '/fares'));
app.use('/api/payments', authMiddleware, createServiceProxy(config.services.farePayment, '/payments'));

// 8. Notification Service
app.use(
  '/api/notifications',
  authMiddleware,
  createServiceProxy(config.services.notification, '/notifications')
);

// 9. Analytics Service (Admin RBAC enforced at Gateway)
app.use(
  '/api/analytics',
  authMiddleware,
  requireGatewayRole('admin'),
  createServiceProxy(config.services.analytics, '/analytics')
);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Route not found on api-gateway' });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err }, 'Unhandled error in api-gateway');
  res.status(500).json({ error: 'Internal gateway error' });
});

async function start(): Promise<void> {
  await redis.connect();
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, 'api-gateway listening');
  });

  const shutdown = async () => {
    logger.info('Shutting down api-gateway');
    server.close();
    await redis.quit();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start api-gateway');
  process.exit(1);
});
