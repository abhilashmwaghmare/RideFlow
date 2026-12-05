# RIDEFLOW — Event Bus Contracts (Dual-Mode Redis Pub/Sub & Kafka KRaft)

All asynchronous domain events share a uniform JSON `EventEnvelope<T>` defined in [events.ts](file:///c:/Users/Greamio/OneDrive/Desktop/RideFlow/shared/src/types/events.ts) and transported via [eventBus.ts](file:///c:/Users/Greamio/OneDrive/Desktop/RideFlow/shared/src/events/eventBus.ts).

Switching `EVENT_BUS=redis` (`light` profile) ↔ `EVENT_BUS=kafka` (`full` profile) requires **zero application code changes**.

## Envelope Schema

```json
{
  "eventId": "uuid-v4",
  "topic": "ride.requested",
  "occurredAt": "2026-12-05T10:15:00.000Z",
  "producer": "ride-booking-service",
  "correlationId": "optional-request-id",
  "payload": {}
}
```

## Topic Catalog

| Topic | Producer | Consumers | Purpose |
|---|---|---|---|
| `ride.requested` | `ride-booking-service` | `notification-service` | New ride booked with Haversine simulated route & fare estimate |
| `ride.matched` | `matching-service` | `notification-service` | Nearby verified driver locked (`SET NX EX 15`) and offered ride |
| `ride.accepted` | `matching-service` | `notification-service` | Driver accepted offer; ride transitions `MATCHING` → `ACCEPTED` |
| `ride.status_changed` | `ride-booking-service`, `matching-service` | `notification-service` | Any lifecycle transition (`DRIVER_ARRIVED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`) |
| `ride.cancelled` | `ride-booking-service` | `notification-service` | Ride cancelled by customer, driver, admin, or system |
| `payment.completed` | `fare-payment-service` | `notification-service` | Simulated payment captured & digital receipt issued (`RF-RCPT-...`) |
| `driver.location_updated` | `location-service` | Optional stream consumers | Real-time GPS coordinate update (`isSimulatedLocation` tagged) |
| `notification.send` | Any service | `notification-service` | Direct user alert persisted to `notifications` and pushed over Socket.IO |

## Sample Payloads

### `ride.requested`
```json
{
  "rideId": "uuid",
  "customerId": "uuid",
  "vehicleClass": "ECONOMY",
  "pickup": { "lat": 12.9756, "lng": 77.6066, "address": "MG Road, Bengaluru" },
  "dropoff": { "lat": 12.9352, "lng": 77.6245, "address": "Koramangala, Bengaluru" },
  "estimatedDistanceKm": 6.102,
  "estimatedDurationMin": 13.08,
  "estimatedFare": 12.79,
  "isSimulatedRoute": true,
  "routingSource": "haversine-simulated"
}
```

### `ride.matched`
```json
{
  "rideId": "uuid",
  "offerId": "uuid",
  "driverId": "uuid",
  "customerId": "uuid",
  "distanceToPickupKm": 1.42,
  "estimatedEtaMin": 3.04,
  "isSimulatedEta": true,
  "expiresAt": "2026-12-05T10:15:15.000Z"
}
```

### `payment.completed`
```json
{
  "paymentId": "uuid",
  "rideId": "uuid",
  "customerId": "uuid",
  "driverId": "uuid",
  "amount": 12.79,
  "currency": "USD",
  "receiptNumber": "RF-RCPT-20261205-A1B2C3",
  "isSimulatedPayment": true
}
```
