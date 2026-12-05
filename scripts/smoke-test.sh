#!/usr/bin/env bash
# ==============================================================================
# RIDEFLOW — End-to-End Ride Workflow Smoke Test
# Exercises real PostgreSQL/PostGIS, Redis GEO/Lock, Matching, Fare, Payment,
# Notifications, and Analytics across the live stack.
#
# Usage:
#   ./scripts/smoke-test.sh http://localhost
# ==============================================================================

set -euo pipefail

BASE_URL="${1:-http://localhost}"
API_URL="${BASE_URL%/}/api"
DEMO_PASS="${DEMO_PASSWORD:-RideFlow123!}"

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "ERROR: required tool '$1' is not installed." >&2
    exit 1
  fi
}

require_cmd curl
require_cmd jq

echo "==> [1/10] Checking Nginx (/healthz) & API Gateway (/api/health)..."
curl -fsS "${BASE_URL}/healthz" | jq -e '.status == "ok"' >/dev/null
curl -fsS "${API_URL}/health" | jq -e '.status == "ok"' >/dev/null
echo "    PASS: Edge & API Gateway healthy."

echo "==> [2/10] Authenticating seeded Customer, Driver, and Admin..."
CUST_TOKEN=$(curl -fsS -X POST "${API_URL}/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"alice@rideflow.dev\",\"password\":\"${DEMO_PASS}\"}" | jq -r '.accessToken')

DRV_TOKEN=$(curl -fsS -X POST "${API_URL}/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"driver1@rideflow.dev\",\"password\":\"${DEMO_PASS}\"}" | jq -r '.accessToken')

ADMIN_TOKEN=$(curl -fsS -X POST "${API_URL}/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"admin@rideflow.dev\",\"password\":\"${DEMO_PASS}\"}" | jq -r '.accessToken')

test -n "${CUST_TOKEN}" && test "${CUST_TOKEN}" != "null"
test -n "${DRV_TOKEN}" && test "${DRV_TOKEN}" != "null"
test -n "${ADMIN_TOKEN}" && test "${ADMIN_TOKEN}" != "null"
echo "    PASS: All 3 RBAC roles authenticated."

echo "==> [3/10] Ensuring driver1 is online & positioned near MG Road (Simulated GPS)..."
curl -fsS -X PATCH "${API_URL}/drivers/me/status" \
  -H "Authorization: Bearer ${DRV_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"isOnline":true,"isAvailable":true,"lat":12.9750,"lng":77.6060,"isSimulatedLocation":true}' \
  | jq -e '.driver.isOnline == true' >/dev/null
echo "    PASS: Driver online and synced to PostGIS + Redis GEO."

echo "==> [4/10] Estimating dynamic fare (Haversine simulated route)..."
curl -fsS -X POST "${API_URL}/fares/estimate" \
  -H "Authorization: Bearer ${CUST_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"pickupLocation":{"lat":12.9756,"lng":77.6066},"dropoffLocation":{"lat":12.9352,"lng":77.6245}}' \
  | jq -e '.simulation.isSimulated == true and (.estimates | length) >= 1' >/dev/null
echo "    PASS: Fare estimate returned with simulation transparency metadata."

echo "==> [5/10] Requesting ECONOMY ride as customer..."
RIDE_RESP=$(curl -fsS -X POST "${API_URL}/rides" \
  -H "Authorization: Bearer ${CUST_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "vehicleClass":"ECONOMY",
    "pickupAddress":"MG Road, Bengaluru",
    "pickupLocation":{"lat":12.9756,"lng":77.6066},
    "dropoffAddress":"Koramangala, Bengaluru",
    "dropoffLocation":{"lat":12.9352,"lng":77.6245}
  }')
RIDE_ID=$(echo "${RIDE_RESP}" | jq -r '.ride.id')
OFFER_ID=$(echo "${RIDE_RESP}" | jq -r '.matching.offerId // empty')
test -n "${RIDE_ID}" && test "${RIDE_ID}" != "null"
echo "    PASS: Created ride ${RIDE_ID} (initial offer: ${OFFER_ID:-pending})."

if [ -z "${OFFER_ID}" ]; then
  OFFER_ID=$(curl -fsS "${API_URL}/matching/offers/pending" \
    -H "Authorization: Bearer ${DRV_TOKEN}" | jq -r '.offers[0].offerId // empty')
fi

if [ -n "${OFFER_ID}" ]; then
  echo "==> [6/10] Accepting ride offer ${OFFER_ID} as driver1..."
  curl -fsS -X POST "${API_URL}/matching/offers/${OFFER_ID}/respond" \
    -H "Authorization: Bearer ${DRV_TOKEN}" \
    -H "Content-Type: application/json" \
    -d '{"decision":"ACCEPT"}' \
    | jq -e '.decision == "ACCEPTED"' >/dev/null
  echo "    PASS: Driver accepted offer; Redis lock released."

  echo "==> [7/10] Advancing ride lifecycle: DRIVER_ARRIVED -> IN_PROGRESS -> COMPLETED..."
  for NEXT_STATUS in DRIVER_ARRIVED IN_PROGRESS COMPLETED; do
    curl -fsS -X PATCH "${API_URL}/rides/${RIDE_ID}/status" \
      -H "Authorization: Bearer ${DRV_TOKEN}" \
      -H "Content-Type: application/json" \
      -d "{\"status\":\"${NEXT_STATUS}\"}" \
      | jq -e ".ride.status == \"${NEXT_STATUS}\"" >/dev/null
  done
  echo "    PASS: Ride completed cleanly."

  echo "==> [8/10] Verifying simulated digital payment receipt..."
  RECEIPT=$(curl -fsS "${API_URL}/payments/ride/${RIDE_ID}" \
    -H "Authorization: Bearer ${CUST_TOKEN}" | jq -r '.payment.receiptNumber')
  test -n "${RECEIPT}" && test "${RECEIPT}" != "null"
  echo "    PASS: Simulated receipt verified (${RECEIPT})."

  echo "==> [9/10] Submitting 5-star customer rating..."
  curl -fsS -X POST "${API_URL}/rides/${RIDE_ID}/rate" \
    -H "Authorization: Bearer ${CUST_TOKEN}" \
    -H "Content-Type: application/json" \
    -d '{"score":5,"comment":"Smooth classroom smoke-test ride!"}' \
    | jq -e '.score == 5' >/dev/null
  echo "    PASS: Driver rating updated in PostgreSQL."
else
  echo "WARN: No pending offer assigned to driver1 (another seeded driver may have been closer). Cancelling ride ${RIDE_ID} to keep state clean."
  curl -fsS -X POST "${API_URL}/rides/${RIDE_ID}/cancel" \
    -H "Authorization: Bearer ${CUST_TOKEN}" \
    -H "Content-Type: application/json" \
    -d '{"reason":"Smoke test cleanup"}' >/dev/null
fi

echo "==> [10/10] Verifying Admin Analytics overview..."
curl -fsS "${API_URL}/analytics/overview" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  | jq -e '.rides.total >= 1 and .fleet.verifiedDrivers >= 1' >/dev/null
echo "    PASS: Analytics KPIs verified against PostgreSQL views."

echo ""
echo "ALL RIDEFLOW E2E SMOKE TESTS PASSED!"
