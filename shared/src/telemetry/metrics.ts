import client, { Counter, Histogram, Registry } from 'prom-client';

export interface ServiceMetrics {
  registry: Registry;
  httpRequestsTotal: Counter<string>;
  httpRequestDurationSeconds: Histogram<string>;
  getMetricsText: () => Promise<string>;
  contentType: string;
}

/**
 * Lightweight Prometheus metrics bundle (compatible with OpenTelemetry / Prometheus scraping).
 * Keeps memory minimal for 48MB V8 heap Free-Tier containers.
 */
export function createServiceMetrics(serviceName: string): ServiceMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service: serviceName });

  client.collectDefaultMetrics({
    register: registry,
    prefix: 'rideflow_',
  });

  const httpRequestsTotal = new Counter({
    name: 'rideflow_http_requests_total',
    help: 'Total number of HTTP requests handled by the service',
    labelNames: ['method', 'route', 'status_code'] as const,
    registers: [registry],
  });

  const httpRequestDurationSeconds = new Histogram({
    name: 'rideflow_http_request_duration_seconds',
    help: 'HTTP request latency in seconds',
    labelNames: ['method', 'route', 'status_code'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });

  return {
    registry,
    httpRequestsTotal,
    httpRequestDurationSeconds,
    getMetricsText: () => registry.metrics(),
    contentType: registry.contentType,
  };
}
