# Day 4 — PostgreSQL + PostGIS Spatial Queries, Redis GEO & Distributed Locks

## Learning Objectives
- Apply PostGIS `GEOGRAPHY(POINT, 4326)`, `GIST` indexes, and `ST_DWithin` for real-time geospatial driver matching.
- Prevent double-assignment race conditions using Redis atomic distributed locks (`SET key value NX EX 15`).
- Understand simulation transparency for Haversine distance & ETA estimates.

## Hands-On Lab
```bash
# 1. Inspect the 12-table schema, GIST indexes, and seed data inside live PostgreSQL
docker exec -it rideflow-postgres psql -U rideflow -d rideflow -c "\dt"
docker exec -it rideflow-postgres psql -U rideflow -d rideflow -c "\dv"

# 2. Run a live PostGIS ST_DWithin query around MG Road, Bengaluru
docker exec -it rideflow-postgres psql -U rideflow -d rideflow -c "
SELECT u.full_name, d.verification_status, d.is_online,
       ROUND(ST_Distance(d.current_location, ST_SetSRID(ST_MakePoint(77.6066, 12.9756), 4326)::geography)::numeric, 1) AS meters
FROM drivers d JOIN users u ON u.id = d.user_id
WHERE ST_DWithin(d.current_location, ST_SetSRID(ST_MakePoint(77.6066, 12.9756), 4326)::geography, 5000)
ORDER BY meters ASC;"

# 3. Inspect Redis GEO index & distributed lock keys
docker exec -it rideflow-redis redis-cli ZRANGE rideflow:drivers:geo 0 -1
docker exec -it rideflow-redis redis-cli KEYS "rideflow:lock:driver:*"

# 4. Run Python matching-service unit tests
PYTHONPATH=services/matching-service python -m unittest discover -s services/matching-service/tests -v
```

## Checkpoint
- Trigger a ride booking in `http://localhost/` (Customer App) and observe the 15-second Redis lock and incoming ride offer in `http://localhost/driver/` (Driver App).
