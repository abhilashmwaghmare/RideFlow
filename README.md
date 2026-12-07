# RIDEFLOW — Real-Time Ride-Hailing Platform

**RIDEFLOW** is a production-styled, real-time microservices ride-hailing platform engineered to survive on an **AWS Free Tier `t2.micro` / `t3.micro` instance (1 GiB RAM + 4 GiB disk swap)**.

## Key Architectural Highlights
- **10 Microservices** (8 Node.js 20 TypeScript + 2 Python 3.11 FastAPI) behind a single **API Gateway (`:8000`)** and **Nginx Reverse Proxy (`:80`)**.
- **3 React 18 Frontends** (`customer-app` at `/`, `driver-app` at `/driver`, `admin-dashboard` at `/admin`) served as pre-built static `dist/` bundles by Nginx (zero Vite dev servers in production).
- **Real Persistence, Zero Mock APIs:** PostgreSQL 16 + PostGIS 3.4 (12 normalized tables, GIST spatial indexes, KPI views) + Redis 7.2 (cache, GEO store, distributed locks, and Free-Tier Pub/Sub event bus).
- **Dual-Mode Event Bus (`EVENT_BUS=redis|kafka`):** Runs at `0m` extra RAM via Redis Pub/Sub in `light` (Free Tier) profile, or switches seamlessly to Apache Kafka KRaft (`-Xmx256m`) in `full` profile.
- **Simulation Transparency:** Haversine distance/ETA calculations and classroom GPS driver movement are explicitly tagged (`isSimulated: true`, `routingSource: "haversine-simulated"`) in both API payloads and UI badges.

## Live Application Screenshots

### Customer App (`/`)
![RideFlow Customer App](docs/screenshots/customer-app.jpg)

### Driver Partner App (`/driver/`)
![RideFlow Driver Partner App](docs/screenshots/driver-app.jpg)

### Admin Operations Dashboard (`/admin/`)
![RideFlow Admin Operations Dashboard](docs/screenshots/admin-dashboard.jpg)

## Quick Start (Docker Compose)

1. Copy the example environment file:
   ```bash
   cp .env.example .env
   ```
2. Start **Free-Tier `light` profile** (1 GiB RAM + 4 GiB swap safe, `EVENT_BUS=redis`):
   ```bash
   docker compose --profile light up -d --build
   ```
3. Or start **`full` profile** (includes Kafka KRaft, Prometheus, Grafana, Loki, Alertmanager):
   ```bash
   EVENT_BUS=kafka docker compose --profile full up -d --build
   ```

## Step-by-Step Deployment, Integration & Domain Guides
- **Master 7-Way Deployment Playbook:** [docs/deployment/complete-deployment-guide.md](docs/deployment/complete-deployment-guide.md) — Local Docker Compose, Manual AWS EC2 Free Tier, Terraform IaC, **Jenkins CI/CD (`Jenkinsfile`)**, GitHub Actions CI/CD, Kubernetes (`kubectl`), Helm Charts, and Zero-Bill AWS Teardown.
- **Full-Stack Integration (DB ↔ Backend ↔ Frontend):** [docs/architecture/frontend-backend-database-integration.md](docs/architecture/frontend-backend-database-integration.md) — Exact files to change for PostgreSQL/RDS, Redis, API Gateway, REST `/api/*`, and Socket.IO WebSockets.
- **Custom Domain & Free HTTPS/SSL Setup:** [docs/deployment/domain-and-ssl-integration.md](docs/deployment/domain-and-ssl-integration.md) — DNS `A` records, Cloudflare SSL, Let's Encrypt Certbot on EC2, and Kubernetes `cert-manager` TLS.

## Service Ports & Free-Tier Memory Budget

| Component | Port | Tech Stack | `mem_limit` | Profile |
|---|---:|---|---|---|
| Nginx Reverse Proxy | `80` | `nginx:1.27-alpine` | `32m` | `light`, `full` |
| `api-gateway` | `8000` | Node 20 + Express (TS) | `64m` | `light`, `full` |
| `auth-service` | `8001` | Node 20 + Express (TS) | `64m` | `light`, `full` |
| `user-service` | `8002` | Node 20 + Express (TS) | `56m` | `light`, `full` |
| `driver-service` | `8003` | Node 20 + Express (TS) | `56m` | `light`, `full` |
| `ride-booking-service` | `8004` | Node 20 + Express (TS) | `64m` | `light`, `full` |
| `matching-service` | `8005` | Python 3.11 + FastAPI | `72m` | `light`, `full` |
| `location-service` | `8006` | Node 20 + Socket.IO | `64m` | `light`, `full` |
| `fare-payment-service` | `8007` | Node 20 + Express (TS) | `56m` | `light`, `full` |
| `notification-service` | `8008` | Node 20 + Socket.IO | `56m` | `light`, `full` |
| `analytics-service` | `8009` | Python 3.11 + FastAPI | `72m` | `light`, `full` |
| `postgres` (PostGIS) | `5432` | `postgis/postgis:16-3.4-alpine` | `192m` | `light`, `full` |
| `redis` | `6379` | `redis:7.2-alpine` | `64m` | `light`, `full` |
| `kafka` (KRaft) | `9092` | `apache/kafka:3.8.0` | `256m` | `full` |
| Observability Stack | `9090/3000/3100/9093` | Prometheus + Grafana + Loki + Alertmanager | `256m` total | `full` |
