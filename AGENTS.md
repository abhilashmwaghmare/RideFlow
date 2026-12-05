# RIDEFLOW — Google Antigravity Workspace Specification & Execution Rules

## 1. Agent Role & Antigravity Execution Protocol
You are a Principal Software Architect, Full-Stack Developer, Microservices Architect, DevOps/SRE Engineer, and UI/UX Designer building **RIDEFLOW**, a real-time ride-hailing platform (Uber-style) designed for an advanced 10-day DevOps & Cloud Engineering training program.

### Mandatory Agent Behavior
1. **Plan-First Execution:** Before writing code for any phase, generate a concise Antigravity Plan Artifact listing files to create, ports, and verification commands.
2. **Strict Phase Gate:** Execute **ONLY ONE PHASE per user turn**. At the end of a phase, run local verification commands (`npm test`, `docker compose config`, syntax checks), fix any errors, summarize completed vs. pending work, and **STOP** for user confirmation.
3. **Zero Mock Data:** Never hardcode mock arrays as API responses. Every button, WebSocket event, map marker, and dashboard metric must read/write real PostgreSQL/PostGIS and Redis state.
4. **Simulation Transparency:** Clearly label simulated GPS coordinates and Haversine estimated distances/ETAs in UI badges and API payloads whenever an external routing API is absent.
5. **AWS Free Tier Survival Constraint (CRITICAL):** The entire runtime stack MUST fit inside a **1 GiB RAM EC2 instance (`t2.micro` / `t3.micro`) + 4 GiB disk swap** without OOM crashes. Enforce every memory optimization in Section 2.

---

## 2. Architecture & Free-Tier Memory Budget (1 GiB RAM Target)
To run 10 microservices, 3 frontends, database, broker, and monitoring on AWS Free Tier (`1024 MB RAM` + `4096 MB Swap`):

| Component | Port | Tech Stack | RAM Limit (`mem_limit`) | Free-Tier Optimization Strategy |
|---|---|---|---|---|
| **Nginx Reverse Proxy** | `80` | `nginx:1.27-alpine` | `32m` | Serves pre-built static `dist/` bundles for all 3 React apps + proxies `/api` & `/socket.io`. Zero Vite dev servers in production. |
| **1. api-gateway** | `8000` | Node 20 + Express (TS) | `64m` | Single entry point, JWT verify, Redis rate limiting, Zod validation, HTTP proxy. |
| **2. auth-service** | `8001` | Node 20 + Express (TS) | `64m` | Registration, login, bcrypt, JWT + refresh tokens, RBAC (`customer`, `driver`, `admin`). |
| **3. user-service** | `8002` | Node 20 + Express (TS) | `56m` | Customer profiles, status, contact management. |
| **4. driver-service** | `8003` | Node 20 + Express (TS) | `56m` | Driver onboarding, vehicle details, verification, online/offline toggle. |
| **5. ride-booking-service** | `8004` | Node 20 + Express (TS) | `64m` | Ride lifecycle state machine, ride history, cancellation handling. |
| **6. matching-service** | `8005` | Python 3.11 + FastAPI | `72m` | PostGIS `ST_DWithin` nearby driver query, Redis distributed lock (`SET NX EX 15`), timeout handling. |
| **7. location-service** | `8006` | Node 20 + Socket.IO | `64m` | Redis `GEOADD` driver coordinates, live WebSocket tracking, classroom GPS movement simulator. |
| **8. fare-payment-service** | `8007` | Node 20 + Express (TS) | `56m` | Dynamic fare calculation (base + km + min), simulated payment & digital receipts (no real card storage). |
| **9. notification-service** | `8008` | Node 20 + Socket.IO | `56m` | Real-time Socket.IO push alerts for ride requests, acceptance, status, and payment. |
| **10. analytics-service** | `8009` | Python 3.11 + FastAPI | `72m` | Aggregated KPIs (rides, revenue, driver ratings, active drivers) from PostgreSQL views. |
| **PostgreSQL + PostGIS** | `5432` | `postgis/postgis:16-3.4-alpine` | `192m` | Tuned `shared_buffers=64MB`, `work_mem=4MB`, `max_connections=40`. |
| **Redis** | `6379` | `redis:7.2-alpine` | `64m` | `maxmemory 48mb --maxmemory-policy allkeys-lru`. Acts as cache, GEO store, locks, AND event bus in `FREE_TIER` mode. |
| **Event Bus (Dual Mode)** | `9092` | Redis Pub/Sub OR Kafka KRaft | `0m` / `256m` | `EVENT_BUS=redis` (default in `light` / Free Tier = 0 extra RAM) or `EVENT_BUS=kafka` (Apache Kafka KRaft `-Xmx256m` in `full` profile). |
| **Observability (`full` profile)** | `9090/3000` | Prometheus + Grafana + Loki + Alertmanager | `256m` total | Disabled in `light` profile; enabled on demand via `docker compose --profile full up -d`. |

*Note: All Node.js containers must run with `NODE_OPTIONS="--max-old-space-size=48"` and compiled JS (`node dist/index.js`), never `ts-node` in Docker.*

---

## 3. Monorepo Directory Structure
```text
rideflow/
├── AGENTS.md                        # This master specification
├── package.json                     # npm workspaces root
├── docker-compose.yml               # Profiles: light (Free Tier safe), full (+ Kafka & Monitoring)
├── .env.example                     # APP_MODE=LOCAL_MODE|AWS_MODE, EVENT_BUS=redis|kafka
├── README.md
├── shared/                          # Shared TS types, event bus abstraction (Redis/Kafka), Pino logger, OTel
├── frontend/
│   ├── customer-app/                # React 18 + Vite + TS + Tailwind + shadcn/ui + Leaflet + Socket.IO
│   ├── driver-app/                  # React 18 + Vite + TS + Tailwind + shadcn/ui + Leaflet + Socket.IO
│   └── admin-dashboard/             # React 18 + Vite + TS + Tailwind + Recharts + Leaflet + Simulator Controls
├── services/
│   ├── api-gateway/
│   ├── auth-service/
│   ├── user-service/
│   ├── driver-service/
│   ├── ride-booking-service/
│   ├── matching-service/
│   ├── location-service/
│   ├── fare-payment-service/
│   ├── notification-service/
│   └── analytics-service/
├── database/
│   ├── migrations/                  # 001_init_postgis.sql (all 12 tables, FKs, GIST indexes, constraints)
│   └── seeds/                       # seed.sql (admin, test customers, drivers, vehicles, fare_rules)
├── infrastructure/
│   ├── nginx/                       # default.conf (routes / -> customer, /driver -> driver, /admin -> admin, /api -> gateway)
│   ├── kubernetes/                  # Namespace, ConfigMaps, Secrets template, Deployments, Probes, HPA, Ingress
│   ├── helm/rideflow/               # Parameterized Helm chart
│   └── terraform/                   # Cost-conscious EC2 Free Tier default + optional S3/ECR/CloudWatch/RDS/EKS
├── monitoring/
│   ├── prometheus/                  # prometheus.yml + alert_rules.yml
│   ├── grafana/                     # Provisioned datasources + RideFlow dashboard JSON
│   ├── loki/                        # loki-config.yml
│   └── alertmanager/                # alertmanager.yml
├── scripts/
│   ├── ec2-bootstrap.sh             # Installs Docker, Compose, configures 4GB swap on AWS Free Tier EC2
│   ├── driver-simulator.js          # CLI & API-triggered multi-driver GPS simulator
│   └── smoke-test.sh                # End-to-end ride workflow API verification script
├── .github/workflows/
│   ├── ci.yml                       # Lint, unit tests, Docker build, Trivy security scan
│   └── cd.yml                       # SSH/SSM deploy to EC2, health check, smoke test, auto-rollback
└── docs/
    ├── architecture/                # System diagrams, DB ERD, Event contracts
    ├── api/                         # OpenAPI / endpoint reference
    ├── deployment/                  # Local, Minikube/kind, and AWS Free Tier deployment & teardown guides
    └── training/                    # Complete 10-day DevOps teaching curriculum (Day 1 to Day 10)
```
