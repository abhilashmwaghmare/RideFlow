export type UserRole = 'customer' | 'driver' | 'admin';

export type AccountStatus = 'active' | 'suspended' | 'deleted';

export type DriverVerificationStatus = 'pending' | 'verified' | 'rejected' | 'suspended';

export type VehicleClass = 'ECONOMY' | 'COMFORT' | 'XL';

export type PaymentMethod = 'SIMULATED_WALLET' | 'SIMULATED_CARD' | 'CASH';

export type PaymentStatus = 'PENDING' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'REFUNDED';

export type RideStatus =
  | 'REQUESTED'
  | 'MATCHING'
  | 'ACCEPTED'
  | 'DRIVER_ARRIVED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';

export type RideOfferStatus = 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface SimulationMetadata {
  isSimulated: boolean;
  routingSource: 'haversine-simulated' | 'external-routing-api';
  note: string;
}

export interface JwtUserPayload {
  sub: string;
  email: string;
  role: UserRole;
  fullName: string;
  iat?: number;
  exp?: number;
}

export interface RideEstimate {
  vehicleClass: VehicleClass;
  distanceKm: number;
  estimatedDurationMin: number;
  estimatedFare: number;
  surgeMultiplier: number;
  currency: string;
  simulation: SimulationMetadata;
}

export const RIDE_STATE_TRANSITIONS: Record<RideStatus, readonly RideStatus[]> = {
  REQUESTED: ['MATCHING', 'CANCELLED'],
  MATCHING: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['DRIVER_ARRIVED', 'CANCELLED'],
  DRIVER_ARRIVED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransitionRideStatus(from: RideStatus, to: RideStatus): boolean {
  return RIDE_STATE_TRANSITIONS[from].includes(to);
}
