# RIDEFLOW — Project Structure & Full-Stack Integration Guide (Frontend ↔ Backend ↔ Database)

This guide explains the exact **Frontend**, **Backend**, and **Database** repository structure and shows **which exact files to edit** when integrating or changing connections between:
1. **Database ↔ Backend** (PostgreSQL/PostGIS, Redis, AWS RDS, new migrations)
2. **Backend ↔ Frontend** (REST `/api/*`, Nginx proxy, API Gateway, Socket.IO WebSockets, CORS)

---

## 1. Full-Stack Project Structure (`Frontend`, `Backend`, `Database`)

```text
RideFlow/
├── frontend/                              # FRONTEND LAYER (3 React 18 + Vite + TS + Tailwind apps)
│   ├── customer-app/                      #   Mounted at /          (Ride booking, Leaflet map, receipts)
│   ├── driver-app/                        #   Mounted at /driver/   (Online toggle, offers, trip controls)
│   └── admin-dashboard/                   #   Mounted at /admin/    (KPIs, Recharts, fleet map, simulator)
│
├── services/                              # BACKEND LAYER (10 Microservices: 8 Node 20 TS + 2 Python FastAPI)
│   ├── api-gateway/           (:8000)     #   Single entry point, JWT verify, Redis rate limit, Zod, HTTP proxy
│   ├── auth-service/          (:8001)     #   Register, login, bcrypt, JWT + refresh token rotation
│   ├── user-service/          (:8002)     #   Customer profiles, emergency contacts, account status
│   ├── driver-service/        (:8003)     #   Driver onboarding, vehicles, admin verification, online toggle
│   ├── ride-booking-service/  (:8004)     #   Ride lifecycle state machine, cancellation, ratings
│   ├── matching-service/      (:8005)     #   Python FastAPI — PostGIS ST_DWithin + Redis SET NX EX 15 lock
│   ├── location-service/      (:8006)     #   Socket.IO + Redis GEO + classroom GPS simulator
│   ├── fare-payment-service/  (:8007)     #   Dynamic fare rules (Redis cached) + simulated payment receipts
│   ├── notification-service/  (:8008)     #   Socket.IO push alerts + persistent PostgreSQL notifications
│   └── analytics-service/     (:8009)     #   Python FastAPI — KPI views, driver leaderboard, pickup heatmap
│
├── shared/                                # SHARED BACKEND CORE (@rideflow/shared)
│   └── src/                               #   Types, dual-mode EventBus (Redis/Kafka), Pino logger, metrics, Haversine
│
├── database/                              # DATABASE LAYER (PostgreSQL 16 + PostGIS 3.4)
│   ├── migrations/001_init_postgis.sql    #   12 normalized tables, GIST spatial indexes, triggers, 3 KPI views
│   └── seeds/seed.sql                     #   Idempotent demo admin, customers, drivers, vehicles, fare_rules
│
├── infrastructure/                        # EDGE & CLOUD INFRASTRUCTURE
│   ├── nginx/                             #   default.conf + multi-stage static dist/ Dockerfile
│   ├── kubernetes/                        #   K8s manifests (Namespace, ConfigMap, Secrets, HPA, Ingress)
│   ├── helm/rideflow/                     #   Parameterized Helm chart
│   └── terraform/                         #   AWS Free-Tier EC2 + optional S3/ECR/CloudWatch/RDS/EKS
│
├── monitoring/                            # OBSERVABILITY (`--profile full`: Prometheus, Grafana, Loki, Alertmanager)
├── scripts/                               # Operational scripts (ec2-bootstrap.sh, migrate.sh, smoke-test.sh, driver-simulator.js)
├── docker-compose.yml                     # Master orchestration (`light` Free-Tier & `full` profiles)
└── .env.example                           # Central environment template
```

---

## 2. Database ↔ Backend Integration (Exact Files to Change)

### How Backend Services Connect to PostgreSQL/PostGIS & Redis
Every backend microservice reads its database and cache connection strings from environment variables (`DATABASE_URL` and `REDIS_URL`), injected centrally via `.env` and `docker-compose.yml` (or Kubernetes `rideflow-secrets` / `rideflow-config`).

| Layer / Service | Database Connection File | Connection Pool Cap | Uses PostgreSQL | Uses Redis |
|---|---|---:|---|---|
| **Central Env** | `.env` (copied from `.env.example`) | — | `DATABASE_URL`, `POSTGRES_*` | `REDIS_URL`, `REDIS_*` |
| **Compose Wiring** | `docker-compose.yml` (`x-node-common-env`, `x-python-common-env`) | — | Passes `DATABASE_URL` | Passes `REDIS_URL` |
| `api-gateway` | `services/api-gateway/src/config.ts` & `src/index.ts` | — | No | Yes (rate limits, JWT revocation) |
| `auth-service` | `services/auth-service/src/config.ts` & `src/db.ts` | `max: 4` | Yes (`users`, `refresh_tokens`) | Yes (`jti` revocation) |
| `user-service` | `services/user-service/src/db.ts` | `max: 4` | Yes (`users`, `customer_profiles`) | No |
| `driver-service` | `services/driver-service/src/db.ts` | `max: 4` | Yes (`drivers`, `vehicles`) | Yes (GEO sync) |
| `ride-booking-service` | `services/ride-booking-service/src/db.ts` | `max: 4` | Yes (`rides`, `ride_status_history`, `ratings`, `fare_rules`) | Via EventBus |
| `matching-service` (Py) | `services/matching-service/app/config.py` & `app/db.py` | `maxconn=4` | Yes (`drivers`, `vehicles`, `rides`, `ride_offers`) | Yes (`SET NX EX 15` lock, Pub/Sub) |
| `location-service` | `services/location-service/src/db.ts` | `max: 4` | Yes (`drivers`, `rides`) | Yes (`GEOADD`, `GEOSEARCH`) |
| `fare-payment-service` | `services/fare-payment-service/src/db.ts` | `max: 4` | Yes (`fare_rules`, `payments`, `rides`) | Yes (fare rule 60s cache) |
| `notification-service` | `services/notification-service/src/db.ts` | `max: 4` | Yes (`notifications`) | Via EventBus |
| `analytics-service` (Py) | `services/analytics-service/app/config.py` & `app/db.py` | `maxconn=4` | Yes (`v_daily_ride_kpis`, `v_driver_performance`, `v_active_fleet_summary`) | No |

---

### Scenario A: Switch from Docker PostgreSQL to External DB (e.g., AWS RDS PostgreSQL)
You **do not** need to edit any TypeScript or Python code — only configuration files!

1. **Edit `.env` on your server:**
   ```dotenv
   POSTGRES_HOST=rideflow-dev-db.xxxxxxxxxx.ap-south-1.rds.amazonaws.com
   POSTGRES_PORT=5432
   POSTGRES_DB=rideflow
   POSTGRES_USER=rideflow
   POSTGRES_PASSWORD=<YOUR_RDS_PASSWORD>
   DATABASE_URL=postgresql://rideflow:<YOUR_RDS_PASSWORD>@rideflow-dev-db.xxxxxxxxxx.ap-south-1.rds.amazonaws.com:5432/rideflow?sslmode=require
   ```
2. **If using SSL-enforced RDS with Node.js `pg`:**
   Update the `new Pool({ ... })` options in `services/<service>/src/db.ts` (for all 7 Postgres-connected Node services) to add:
   ```ts
   ssl: process.env.DATABASE_URL?.includes('rds.amazonaws.com')
     ? { rejectUnauthorized: false }
     : undefined,
   ```
3. **Run schema migrations & seed data against RDS:**
   ```bash
   DATABASE_URL="postgresql://rideflow:<PASSWORD>@<RDS_ENDPOINT>:5432/rideflow?sslmode=require" \
     ./scripts/migrate.sh --seed
   ```
4. **In Kubernetes / Helm:**
   Update `DATABASE_URL` in `infrastructure/kubernetes/02-secrets.template.yaml` (your live Secret) or pass `--set secrets.postgresPassword=...` in Helm.

---

### Scenario B: Add a New Table or Column (Database → Backend)
Follow this exact order (never edit `001_init_postgis.sql` in place once deployed):
1. **Create sequential migration file:** `database/migrations/002_add_promo_codes.sql` (use `CREATE TABLE IF NOT EXISTS ...` or `ALTER TABLE ... ADD COLUMN IF NOT EXISTS ...`).
2. **Apply safely with the migration runner:**
   ```bash
   ./scripts/migrate.sh
   ```
3. **Update shared TypeScript types (if shared across services):** `shared/src/types/domain.ts` and `shared/src/types/events.ts`.
4. **Write parameterized SQL in the owning service:** e.g., `services/fare-payment-service/src/routes.ts` (always `$1, $2` in Node `pg` or `%s` in Python `psycopg2` — never string interpolation!).
5. **Update unit tests:** `services/<service>/src/__tests__/*.test.ts` and run `npm test`.

---

## 3. Backend ↔ Frontend Integration (Exact Files to Change)

### End-to-End Request & WebSocket Routing Flow
```text
Browser (Customer / Driver / Admin)
   │
   ├── REST API:   /api/*                    ──► Nginx (infrastructure/nginx/default.conf)
   │                                              └──► api-gateway:8000 (services/api-gateway/src/index.ts)
   │                                                    └──► target microservice (8001–8009)
   │
   ├── WebSocket:  /socket.io/location/      ──► Nginx Upgrade ──► location-service:8006
   └── WebSocket:  /socket.io/notifications/ ──► Nginx Upgrade ──► notification-service:8008
```

### Exact Files Controlling Frontend ↔ Backend Integration

| Integration Point | Exact File(s) to Edit | What It Controls |
|---|---|---|
| **Frontend REST Base URL & Auto-JWT Refresh** | `frontend/customer-app/src/lib/api.ts`<br>`frontend/driver-app/src/lib/api.ts`<br>`frontend/admin-dashboard/src/lib/api.ts` | `const API_BASE = '/api';` + `Authorization: Bearer <token>` + auto `/auth/refresh` on `401` |
| **Frontend Socket.IO Paths** | Same 3 `src/lib/api.ts` files | `connectLocationSocket()` (`path: '/socket.io/location/'`) & `connectNotificationSocket()` (`path: '/socket.io/notifications/'`) |
| **Frontend Mount Subpaths (Production Build)** | `frontend/customer-app/vite.config.ts` (`base: '/'`)<br>`frontend/driver-app/vite.config.ts` (`base: '/driver/'`)<br>`frontend/admin-dashboard/vite.config.ts` (`base: '/admin/'`) | Controls asset paths in built `dist/` AND local `vite dev` proxy targets (`8000`, `8006`, `8008`) |
| **Nginx Edge Routing** | `infrastructure/nginx/default.conf` | Routes `/`, `/driver/`, `/admin/`, `/api/`, `/socket.io/location/`, `/socket.io/notifications/` |
| **API Gateway Proxy Map** | `services/api-gateway/src/config.ts`<br>`services/api-gateway/src/index.ts` | Maps `/api/<prefix>` → internal service URL (`AUTH_SERVICE_URL`..`ANALYTICS_SERVICE_URL`), JWT check, RBAC, Zod validation, rate limits |
| **CORS Allowed Origins** | `.env` (`CORS_ORIGIN`)<br>`services/api-gateway/src/config.ts`<br>`services/location-service/src/index.ts`<br>`services/notification-service/src/index.ts` | Must include your exact public domain (`https://yourdomain.com`) so browser API & Socket.IO requests aren't blocked by CORS |

---

### Scenario C: Hosting Frontend and Backend on Separate Domains (Split Deployment)
*(By default, Nginx serves both Frontend & `/api/*` on the **same domain**, which avoids CORS issues completely. Only change these files if you split them, e.g., frontend on `https://app.yourdomain.com` and backend on `https://api.yourdomain.com`.)*

1. **In all 3 `frontend/*/src/lib/api.ts` files:**
   Replace `const API_BASE = '/api';` with:
   ```ts
   const API_BASE = import.meta.env.VITE_API_URL ?? '/api';
   const WS_BASE = import.meta.env.VITE_WS_URL ?? undefined;
   ```
   And pass `WS_BASE` as the first argument to `io(WS_BASE, { path: '/socket.io/location/', ... })`.
2. **Pass build-time env vars when running Vite build:**
   ```bash
   VITE_API_URL=https://api.yourdomain.com/api VITE_WS_URL=https://api.yourdomain.com npm run build
   ```
3. **Allow the frontend origin in backend `.env`:**
   ```dotenv
   CORS_ORIGIN=https://app.yourdomain.com
   ```
4. **Restart `api-gateway`, `location-service`, and `notification-service`:**
   ```bash
   docker compose --profile light up -d api-gateway location-service notification-service
   ```

---

### Scenario D: Adding a Brand-New Feature End-to-End (DB → Backend → Gateway → Frontend)
Example: Adding a **Promo Code** endpoint `POST /api/fares/apply-promo`:
1. **Database:** Add `database/migrations/002_promo_codes.sql` and run `./scripts/migrate.sh`.
2. **Backend Service:** Add `router.post('/apply-promo', ...)` inside `services/fare-payment-service/src/routes.ts` using Zod validation + parameterized SQL.
3. **API Gateway:** Already forwards everything under `/api/fares/*` via `app.use('/api/fares', authMiddleware, createServiceProxy(config.services.farePayment, '/fares'))` in `services/api-gateway/src/index.ts` — no gateway edit needed unless adding a brand-new microservice!
4. **Frontend UI:** Call `apiRequest('/fares/apply-promo', { method: 'POST', body: JSON.stringify({ code }) }, token)` inside `frontend/customer-app/src/App.tsx`.
5. **Rebuild & Verify:**
   ```bash
   DOCKER_BUILDKIT=1 docker compose --profile light up -d --build fare-payment-service nginx
   ./scripts/smoke-test.sh http://localhost
   ```
