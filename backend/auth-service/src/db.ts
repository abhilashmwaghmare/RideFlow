import { Pool } from 'pg';
import Redis from 'ioredis';
import { config } from './config';

// Free-Tier pool cap: 4 connections per service stays safely under PostgreSQL max_connections=40
export const db = new Pool({
  connectionString: config.databaseUrl,
  max: 4,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

export const redis = new Redis(config.redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 3,
});
