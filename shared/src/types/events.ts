import type { Coordinates, RideStatus, VehicleClass } from './domain';

export const EVENT_TOPICS = {
  RIDE_REQUESTED: 'ride.requested',
  RIDE_MATCHED: 'ride.matched',
  RIDE_ACCEPTED: 'ride.accepted',
  RIDE_STATUS_CHANGED: 'ride.status_changed',
  RIDE_CANCELLED: 'ride.cancelled',
  PAYMENT_COMPLETED: 'payment.completed',
  DRIVER_LOCATION_UPDATED: 'driver.location_updated',
  NOTIFICATION_SEND: 'notification.send',
} as const;

export type EventTopic = (typeof EVENT_TOPICS)[keyof typeof EVENT_TOPICS];

export interface EventEnvelope<T> {
  eventId: string;
  topic: EventTopic;
  occurredAt: string;
  producer: string;
  correlationId?: string;
  payload: T;
}

export interface RideRequestedPayload {
  rideId: string;
  customerId: string;
  vehicleClass: VehicleClass;
  pickup: Coordinates & { address: string };
  dropoff: Coordinates & { address: string };
  estimatedDistanceKm: number;
  estimatedDurationMin: number;
  estimatedFare: number;
  isSimulatedRoute: true;
  routingSource: 'haversine-simulated';
}

export interface RideMatchedPayload {
  rideId: string;
  offerId: string;
  driverId: string;
  customerId: string;
  distanceToPickupKm: number;
  estimatedEtaMin: number;
  isSimulatedEta: true;
  expiresAt: string;
}

export interface RideAcceptedPayload {
  rideId: string;
  driverId: string;
  customerId: string;
  vehicleId: string;
  acceptedAt: string;
}

export interface RideStatusChangedPayload {
  rideId: string;
  customerId: string;
  driverId: string | null;
  fromStatus: RideStatus;
  toStatus: RideStatus;
  changedBy: string;
  reason?: string;
}

export interface RideCancelledPayload {
  rideId: string;
  customerId: string;
  driverId: string | null;
  cancelledBy: 'customer' | 'driver' | 'admin' | 'system';
  reason?: string;
}

export interface PaymentCompletedPayload {
  paymentId: string;
  rideId: string;
  customerId: string;
  driverId: string | null;
  amount: number;
  currency: string;
  receiptNumber: string;
  isSimulatedPayment: true;
}

export interface DriverLocationUpdatedPayload {
  driverId: string;
  lat: number;
  lng: number;
  headingDeg?: number;
  speedKmh?: number;
  isSimulatedLocation: boolean;
  rideId?: string | null;
  recordedAt: string;
}

export interface NotificationSendPayload {
  userId: string;
  rideId?: string | null;
  eventType: string;
  title: string;
  body: string;
  payload?: Record<string, unknown>;
}

export interface EventPayloadMap {
  [EVENT_TOPICS.RIDE_REQUESTED]: RideRequestedPayload;
  [EVENT_TOPICS.RIDE_MATCHED]: RideMatchedPayload;
  [EVENT_TOPICS.RIDE_ACCEPTED]: RideAcceptedPayload;
  [EVENT_TOPICS.RIDE_STATUS_CHANGED]: RideStatusChangedPayload;
  [EVENT_TOPICS.RIDE_CANCELLED]: RideCancelledPayload;
  [EVENT_TOPICS.PAYMENT_COMPLETED]: PaymentCompletedPayload;
  [EVENT_TOPICS.DRIVER_LOCATION_UPDATED]: DriverLocationUpdatedPayload;
  [EVENT_TOPICS.NOTIFICATION_SEND]: NotificationSendPayload;
}
