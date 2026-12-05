# RIDEFLOW — API & WebSocket Quick Reference

## Seeded Demo Credentials (Password: `RideFlow123!`)
| Role | Email | Web UI URL |
|---|---|---|
| Customer | `alice@rideflow.dev`, `bob@rideflow.dev`, `clara@rideflow.dev` | `http://localhost/` |
| Verified Driver | `driver1@rideflow.dev` .. `driver4@rideflow.dev` | `http://localhost/driver/` |
| Pending Driver | `driver5@rideflow.dev` (for Admin verification demo) | `http://localhost/driver/` |
| Admin | `admin@rideflow.dev` | `http://localhost/admin/` |

## Common `curl` Examples

### 1. Login and export JWT
```bash
TOKEN=$(curl -s -X POST http://localhost/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@rideflow.dev","password":"RideFlow123!"}' | jq -r '.accessToken')
```

### 2. Estimate Fare (Haversine Simulated Route)
```bash
curl -s -X POST http://localhost/api/fares/estimate \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"pickupLocation":{"lat":12.9756,"lng":77.6066},"dropoffLocation":{"lat":12.9352,"lng":77.6245}}' | jq
```

### 3. Book a Ride (Triggers PostGIS Matching + Redis Lock)
```bash
curl -s -X POST http://localhost/api/rides \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "vehicleClass":"ECONOMY",
    "pickupAddress":"MG Road, Bengaluru",
    "pickupLocation":{"lat":12.9756,"lng":77.6066},
    "dropoffAddress":"Koramangala, Bengaluru",
    "dropoffLocation":{"lat":12.9352,"lng":77.6245}
  }' | jq
```

### 4. Start Classroom GPS Simulator (Admin Token)
```bash
curl -s -X POST http://localhost/api/locations/simulator/start \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"intervalMs":3000}' | jq
```

## Real-Time Socket.IO Channels (via Nginx Upgrade)
- **Live Location (`/socket.io/location/` -> `location-service:8006`):**
  - Auth: `{ auth: { token: "<JWT>" } }`
  - Client emits: `ride:subscribe` (`rideId`), `ride:unsubscribe` (`rideId`), `driver:location:update`
  - Server emits: `driver:location` to `ride:{rideId}`, `driver:{driverId}`, `fleet:admin`
- **Real-Time Notifications (`/socket.io/notifications/` -> `notification-service:8008`):**
  - Auth: `{ auth: { token: "<JWT>" } }`
  - Server emits: `notification`, `ride:offer`, `ride:update`, `payment:receipt` to `user:{userId}` & `role:admin`
