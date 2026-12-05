import pino, { type Logger } from 'pino';

export type { Logger };

export function createLogger(serviceName: string): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? 'info',
    base: {
      service: serviceName,
      appMode: process.env.APP_MODE ?? 'LOCAL_MODE',
      eventBus: process.env.EVENT_BUS ?? 'redis',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ['req.headers.authorization', 'password', 'passwordHash', 'token', 'refreshToken'],
      censor: '[REDACTED]',
    },
  });
}
