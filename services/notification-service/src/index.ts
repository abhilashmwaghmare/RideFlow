import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { Server as SocketIOServer } from 'socket.io';
import { createEventBus, createLogger, createServiceMetrics, type JwtUserPayload } from '@rideflow/shared';
import { db } from './db';
import { verifyToken } from './authMiddleware';
import { registerEventBusSubscribers } from './eventHandlers';
import { createNotificationRouter } from './routes';

const SERVICE_NAME = 'notification-service';
const PORT = Number(process.env.PORT ?? 8008);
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
    res.status(200).json({
      status: 'ok',
      service: SERVICE_NAME,
      db: 'connected',
      eventBus: eventBus.mode,
      connectedSockets: io.engine.clientsCount,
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

app.use('/notifications', createNotificationRouter());

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err }, 'Unhandled error in notification-service');
  res.status(500).json({ error: 'Internal server error' });
});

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
    (socket.data as { user?: JwtUserPayload }).user = verifyToken(clean);
    next();
  } catch {
    next(new Error('Invalid or expired token'));
  }
});

io.on('connection', (socket) => {
  const user = (socket.data as { user: JwtUserPayload }).user;
  void socket.join(`user:${user.sub}`);
  void socket.join(`role:${user.role}`);
});

async function start(): Promise<void> {
  await eventBus.connect();
  await registerEventBusSubscribers(eventBus, io, logger);

  server.listen(PORT, () => {
    logger.info({ port: PORT, eventBus: eventBus.mode }, 'notification-service listening');
  });

  const shutdown = async () => {
    logger.info('Shutting down notification-service');
    io.close();
    server.close();
    await Promise.allSettled([db.end(), eventBus.disconnect()]);
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start notification-service');
  process.exit(1);
});
