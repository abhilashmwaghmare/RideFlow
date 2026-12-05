import { Pool } from 'pg';
import Redis from 'ioredis';

export const FARE_RULES_CACHE_KEY = 'rideflow:cache:fare_rules';

export const db = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    'postgresql://rideflow:rideflow_dev_password_change_me@postgres:5432/rideflow',
  max: 4,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

export const redis = new Redis(process.env.REDIS_URL ?? 'redis://redis:6379', {
  lazyConnect: true,
  maxRetriesPerRequest: 2,
});
