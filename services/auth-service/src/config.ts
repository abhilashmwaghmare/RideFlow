export const config = {
  serviceName: 'auth-service',
  port: Number(process.env.PORT ?? 8001),
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgresql://rideflow:rideflow_dev_password_change_me@postgres:5432/rideflow',
  redisUrl: process.env.REDIS_URL ?? 'redis://redis:6379',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET ?? 'change_me_access_secret_min_32_chars_rideflow_2026',
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET ?? 'change_me_refresh_secret_min_32_chars_rideflow_2026',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? 10),
};
