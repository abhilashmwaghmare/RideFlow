# Day 6 — Edge Networking, Nginx Reverse Proxy & API Gateway Security

## Learning Objectives
- Configure Nginx path-based routing for 3 SPAs (`/`, `/driver/`, `/admin/`), REST proxying (`/api/`), and WebSocket protocol upgrades (`/socket.io/location/`, `/socket.io/notifications/`).
- Enforce defense-in-depth at `api-gateway`: JWT verification, Redis token revocation (`jti`), RBAC (`customer` / `driver` / `admin`), Zod schema validation, and Redis rate limiting (`429 Too Many Requests`).

## Hands-On Lab
```bash
# 1. Inspect Nginx edge routes & WebSocket Upgrade headers
cat infrastructure/nginx/default.conf

# 2. Test RBAC enforcement (customer token rejected on admin analytics endpoint)
CUST_TOKEN=$(curl -s -X POST http://localhost/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@rideflow.dev","password":"RideFlow123!"}' | jq -r '.accessToken')

curl -i -H "Authorization: Bearer $CUST_TOKEN" http://localhost/api/analytics/overview
# Expected: HTTP 403 Forbidden

# 3. Test JWT logout revocation in Redis
curl -s -X POST -H "Authorization: Bearer $CUST_TOKEN" -H "Content-Type: application/json" -d '{}' http://localhost/api/auth/logout
curl -i -H "Authorization: Bearer $CUST_TOKEN" http://localhost/api/users/me
# Expected: HTTP 401 Unauthorized (Access token has been revoked)

# 4. Observe Redis rate-limiting headers (X-RateLimit-Limit / X-RateLimit-Remaining)
curl -i http://localhost/api/health
```

## Checkpoint
- Verify all 3 apps load cleanly over port `80`, unauthorized admin requests return `403`, and revoked JWTs immediately return `401`.
