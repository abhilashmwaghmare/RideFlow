import { Pool } from 'pg';

export const db = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    'postgresql://rideflow:rideflow_dev_password_change_me@postgres:5432/rideflow',
  max: 4,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});
