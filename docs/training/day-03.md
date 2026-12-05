# Day 3 — Multi-Service Orchestration with Docker Compose Profiles & Healthchecks

## Learning Objectives
- Design Compose profiles (`light` vs `full`), YAML anchors (`x-node-common-env`), dependency health gates (`condition: service_healthy`), and hard memory limits (`mem_limit` / `memswap_limit`).
- Boot the complete 13-container RideFlow `light` stack and verify live inter-service health.

## Hands-On Lab
```bash
# 1. Prepare environment file and validate both profiles
cp .env.example .env
docker compose --profile light config --services
docker compose --profile full config --services

# 2. Boot the Free-Tier light stack
docker compose --profile light up -d --build

# 3. Monitor startup healthchecks and real-time RAM usage
docker compose --profile light ps
docker stats --no-stream --format "table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}"

# 4. Query aggregated API Gateway health across all 9 backend services
curl -s http://localhost/api/health | jq
```

## Troubleshooting Drill
- Stop `redis` (`docker compose stop redis`) and inspect how `GET /api/health` and `auth-service /health` report degraded state, then recover (`docker compose start redis`).

## Checkpoint
- All 13 containers in `--profile light` show `(healthy)` and total steady-state RSS fits comfortably inside 1 GiB RAM.
