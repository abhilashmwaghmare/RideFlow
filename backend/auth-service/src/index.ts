import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { createLogger, createServiceMetrics } from '@rideflow/shared';
import { config } from './config';
import { db, redis } from './db';
import { createAuthRouter } from './routes';

const logger = createLogger(config.serviceName);
const metrics = createServiceMetrics(config.serviceName);

const app = express();
app.use(helmet());
app.use(express.json({ limit: '64kb' }));

app.use((req: Request, res: Response, next: NextFunction) => {
  const end = metrics.httpRequestDurationSeconds.startTimer();
  res.on('finish', () => {
    const route = req.route?.path ?? req.path;
    const labels = {
      method: req.method,
      route: String(route),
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
      service: config.serviceName,
      db: 'connected',
      redis: pong === 'PONG' ? 'connected' : 'degraded',
    });
  } catch (err) {
    logger.error({ err }, 'Health check failed');
    res.status(503).json({ status: 'unhealthy', service: config.serviceName });
  }
});

app.get('/metrics', async (_req: Request, res: Response) => {
  res.setHeader('Content-Type', metrics.contentType);
  res.send(await metrics.getMetricsText());
});

app.use('/auth', createAuthRouter());

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err }, 'Unhandled error in auth-service');
  res.status(500).json({ error: 'Internal server error' });
});

async function start(): Promise<void> {
  await redis.connect();
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, 'auth-service listening');
  });

  const shutdown = async () => {
    logger.info('Shutting down auth-service');
    server.close();
    await Promise.allSettled([db.end(), redis.quit()]);
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start auth-service');
  process.exit(1);
});
