import type { Coordinates, SimulationMetadata } from '../types/domain';

const EARTH_RADIUS_KM = 6371.0088;
const DEFAULT_URBAN_SPEED_KMH = Number(process.env.AVG_CITY_SPEED_KMH ?? 28);
const ROAD_TORTUOSITY_FACTOR = 1.25;

export interface HaversineEstimate {
  straightLineKm: number;
  distanceKm: number;
  estimatedDurationMin: number;
  simulation: SimulationMetadata;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Computes great-circle distance and road-adjusted ETA using Haversine.
 * Explicitly tags results as simulated whenever an external routing API is absent.
 */
export function estimateHaversineRoute(
  origin: Coordinates,
  destination: Coordinates,
  avgSpeedKmh: number = DEFAULT_URBAN_SPEED_KMH
): HaversineEstimate {
  const safeSpeedKmh = avgSpeedKmh > 0 ? avgSpeedKmh : 28;
  const dLat = toRadians(destination.lat - origin.lat);
  const dLng = toRadians(destination.lng - origin.lng);
  const lat1 = toRadians(origin.lat);
  const lat2 = toRadians(destination.lat);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const straightLineKm = EARTH_RADIUS_KM * c;
  const distanceKm = Number((straightLineKm * ROAD_TORTUOSITY_FACTOR).toFixed(3));
  const estimatedDurationMin = Number(
    Math.max(1, (distanceKm / safeSpeedKmh) * 60).toFixed(2)
  );

  return {
    straightLineKm: Number(straightLineKm.toFixed(3)),
    distanceKm,
    estimatedDurationMin,
    simulation: {
      isSimulated: true,
      routingSource: 'haversine-simulated',
      note: 'Estimated via Haversine great-circle math with urban road factor (1.25x); no external routing API.',
    },
  };
}
