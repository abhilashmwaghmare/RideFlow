export const config = {
  serviceName: 'api-gateway',
  port: Number(process.env.PORT ?? 8000),
  redisUrl: process.env.REDIS_URL ?? 'redis://redis:6379',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET ?? 'change_me_access_secret_min_32_chars_rideflow_2026',
  corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  services: {
    auth: process.env.AUTH_SERVICE_URL ?? 'http://auth-service:8001',
    user: process.env.USER_SERVICE_URL ?? 'http://user-service:8002',
    driver: process.env.DRIVER_SERVICE_URL ?? 'http://driver-service:8003',
    rideBooking: process.env.RIDE_BOOKING_SERVICE_URL ?? 'http://ride-booking-service:8004',
    matching: process.env.MATCHING_SERVICE_URL ?? 'http://matching-service:8005',
    location: process.env.LOCATION_SERVICE_URL ?? 'http://location-service:8006',
    farePayment: process.env.FARE_PAYMENT_SERVICE_URL ?? 'http://fare-payment-service:8007',
    notification: process.env.NOTIFICATION_SERVICE_URL ?? 'http://notification-service:8008',
    analytics: process.env.ANALYTICS_SERVICE_URL ?? 'http://analytics-service:8009',
  },
};
