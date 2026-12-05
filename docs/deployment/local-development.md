# RIDEFLOW — Local Development Guide

## Prerequisites
- **Docker Engine + Docker Compose v2** (recommended: 2 GiB+ RAM allocated for `light`, 4 GiB+ for `full`)
- **Node.js 20 LTS** & **npm 10+** (for local unit tests / frontend hot-reload)
- **Python 3.11+** (for local FastAPI unit tests)
- `curl` and `jq` (for running `scripts/smoke-test.sh`)

## 1. Run the Complete Stack with Docker Compose

### Option A: `light` Profile (Free-Tier Equivalent, `EVENT_BUS=redis`)
```bash
cp .env.example .env
docker compose --profile light up -d --build
```
Verify all services are healthy:
```bash
docker compose --profile light ps
curl -s http://localhost/api/health | jq
```
Open in your browser:
- Customer App: `http://localhost/`
- Driver App: `http://localhost/driver/`
- Admin Dashboard: `http://localhost/admin/`

### Option B: `full` Profile (+ Apache Kafka KRaft, Prometheus, Grafana, Loki, Alertmanager)
```bash
cp .env.example .env
EVENT_BUS=kafka docker compose --profile full up -d --build
```
Additional observability UIs:
- Grafana: `http://localhost:3000` (`admin` / `rideflow_grafana_change_me`)
- Prometheus: `http://localhost:9090`
- Alertmanager: `http://localhost:9093`

## 2. Run End-to-End Smoke Test & GPS Simulator
```bash
# Verify complete booking -> matching -> trip -> simulated receipt -> analytics flow
./scripts/smoke-test.sh http://localhost

# Start classroom simulated GPS movement via CLI (or click "Start GPS Simulator" in /admin/)
node scripts/driver-simulator.js
```

## 3. Running Unit Tests Locally
```bash
# Node 20 workspaces (@rideflow/shared + all 8 Node microservices)
npm install
npm test

# Python 3.11 services
PYTHONPATH=services/matching-service python -m unittest discover -s services/matching-service/tests -v
PYTHONPATH=services/analytics-service python -m unittest discover -s services/analytics-service/tests -v
```

## 4. Clean Shutdown
```bash
docker compose --profile full down -v
```
