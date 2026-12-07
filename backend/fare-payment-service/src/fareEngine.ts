import crypto from 'node:crypto';

export interface FareRuleRow {
  vehicle_class: string;
  currency: string;
  base_fare: string | number;
  per_km_rate: string | number;
  per_minute_rate: string | number;
  minimum_fare: string | number;
  cancellation_fee: string | number;
  surge_multiplier: string | number;
}

export interface FareBreakdown {
  vehicleClass: string;
  currency: string;
  distanceKm: number;
  durationMin: number;
  baseFare: number;
  distanceCharge: number;
  timeCharge: number;
  subtotalBeforeSurge: number;
  surgeMultiplier: number;
  minimumFareApplied: boolean;
  totalFare: number;
  isSimulatedRoute: true;
  routingSource: 'haversine-simulated';
}

export function calculateDetailedFare(
  rule: FareRuleRow,
  distanceKm: number,
  durationMin: number
): FareBreakdown {
  const baseFare = Number(rule.base_fare);
  const perKmRate = Number(rule.per_km_rate);
  const perMinRate = Number(rule.per_minute_rate);
  const minimumFare = Number(rule.minimum_fare);
  const surgeMultiplier = Number(rule.surge_multiplier);

  const distanceCharge = Number((distanceKm * perKmRate).toFixed(2));
  const timeCharge = Number((durationMin * perMinRate).toFixed(2));
  const subtotalBeforeSurge = Number((baseFare + distanceCharge + timeCharge).toFixed(2));
  const surged = Number((subtotalBeforeSurge * surgeMultiplier).toFixed(2));
  const minimumFareApplied = surged < minimumFare;
  const totalFare = Number(Math.max(minimumFare, surged).toFixed(2));

  return {
    vehicleClass: rule.vehicle_class,
    currency: rule.currency,
    distanceKm,
    durationMin,
    baseFare,
    distanceCharge,
    timeCharge,
    subtotalBeforeSurge,
    surgeMultiplier,
    minimumFareApplied,
    totalFare,
    isSimulatedRoute: true,
    routingSource: 'haversine-simulated',
  };
}

export function generateReceiptNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RF-RCPT-${datePart}-${randomPart}`;
}
