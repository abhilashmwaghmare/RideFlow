import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { createEventBus, createLogger, createServiceMetrics } from '@rideflow/shared';
import { db } from './db';
import { createRideRouter } from './routes';

const SERVICE_NAME = 'ride-booking-service';
const PORT = Number(process.env.PORT ?? 8004);
const logger = createLogger(SERVICE_NAME);
const metrics = createServiceMetrics(SERVICE_NAME);
const eventBus = createEventBus({ serviceName: SERVICE_NAME, logger });

const app = express();
app.use(helmet());
app.use(express.json({ limit: '64kb' }));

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

app.use('/rides', createRideRouter(eventBus, logger));

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err }, 'Unhandled error in ride-booking-service');
  res.status(500).json({ error: 'Internal server error' });
});

async function start(): Promise<void> {
  await eventBus.connect();
  const server = app.listen(PORT, () => {
    logger.info({ port: PORT, eventBus: eventBus.mode }, 'ride-booking-service listening');
  });

  const shutdown = async () => {
    logger.info('Shutting down ride-booking-service');
    server.close();
    await Promise.allSettled([db.end(), eventBus.disconnect()]);
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start ride-booking-service');
  process.exit(1);
});
