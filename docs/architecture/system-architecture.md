# RIDEFLOW — System Architecture

## 1. High-Level Microservices Topology

```mermaid
flowchart TD
    subgraph Clients["Browser Clients & CLI"]
        Cust["Customer App (/)"]
        Drv["Driver App (/driver/)"]
        Adm["Admin Dashboard (/admin/)"]
        Sim["CLI Simulator (driver-simulator.js)"]
    end

    Nginx["Nginx Reverse Proxy (:80, 32m)<br/>Static dist/ Bundles + WS Proxy"]

    Cust --> Nginx
    Drv --> Nginx
    Adm --> Nginx
    Sim --> Nginx

    Nginx -->|"/api/*"| GW["1. api-gateway (:8000, 64m)<br/>JWT + Redis Rate Limit + Zod"]
    Nginx -->|"/socket.io/location/"| Loc["7. location-service (:8006, 64m)<br/>Socket.IO + Redis GEO + Simulator"]
    Nginx -->|"/socket.io/notifications/"| Notif["9. notification-service (:8008, 56m)<br/>Socket.IO Push Alerts"]

    GW --> Auth["2. auth-service (:8001, 64m)"]
    GW --> User["3. user-service (:8002, 56m)"]
    GW --> Driver["4. driver-service (:8003, 56m)"]
    GW --> Ride["5. ride-booking-service (:8004, 64m)"]
    GW --> Match["6. matching-service (:8005, 72m)<br/>Python FastAPI + PostGIS ST_DWithin"]
    GW --> Loc
    GW --> Fare["8. fare-payment-service (:8007, 56m)"]
    GW --> Notif
    GW --> Anal["10. analytics-service (:8009, 72m)<br/>Python FastAPI + SQL KPI Views"]

    Ride -->|"POST /matching/dispatch"| Match
    Ride -->|"POST /payments/process"| Fare

    subgraph Data["Data & Dual-Mode Event Bus"]
        PG["PostgreSQL 16 + PostGIS 3.4 (:5432, 192m)<br/>12 Tables + GIST Indexes + 3 KPI Views"]
        Redis["Redis 7.2 (:6379, 64m / 48MB LRU)<br/>GEO + Distributed Locks + Free-Tier Event Bus"]
        Kafka["Apache Kafka KRaft (:9092, 256m)<br/>Optional --profile full"]
    end

    Auth --> PG
    User --> PG
    Driver --> PG
    Ride --> PG
    Match --> PG
    Loc --> PG
    Fare --> PG
    Notif --> PG
    Anal --> PG

    GW --> Redis
    Auth --> Redis
    Driver --> Redis
    Match --> Redis
    Loc --> Redis
    Ride -.->|"EVENT_BUS=redis|kafka"| Redis
    Fare -.->|"EVENT_BUS=redis|kafka"| Redis
    Notif -.->|"EVENT_BUS=redis|kafka"| Redis
    Ride -.->|"--profile full"| Kafka
    Notif -.->|"--profile full"| Kafka
```

## 2. AWS Free Tier (1 GiB RAM + 4 GiB Swap) Survival Engineering

Running 10 microservices, 3 React apps, PostgreSQL/PostGIS, Redis, and Nginx on a single `t3.micro` / `t2.micro` (`1024 MiB RAM`) requires disciplined engineering at every layer:

1. **Zero Vite Dev Servers in Production:** `infrastructure/nginx/Dockerfile` builds all 3 React apps once in a `node:20-alpine` stage and serves static `dist/` bundles from `nginx:1.27-alpine` (`32m`).
2. **Compiled JS + Strict V8 Heap Cap:** Every Node 20 service builds with `tsc`, prunes devDependencies, runs `node services/<name>/dist/index.js` (never `ts-node`), and sets `NODE_OPTIONS="--max-old-space-size=48"`.
3. **Single-Worker FastAPI:** Both Python services (`matching-service`, `analytics-service`) run `uvicorn --workers 1 --limit-concurrency 64` inside `72m` caps.
4. **PostgreSQL Pool & Buffer Discipline:** PostgreSQL runs with `shared_buffers=64MB`, `work_mem=4MB`, `max_connections=40`, and every service caps its connection pool at `max=4`.
5. **Dual-Mode Event Bus (`EVENT_BUS=redis|kafka`):** In `light` mode, Redis (`64m` container, `48mb allkeys-lru`) serves simultaneously as cache, GEO index, distributed lock store, and Pub/Sub event bus — avoiding 256m+ JVM overhead while keeping identical event contracts (`@rideflow/shared`).
6. **4 GiB Disk Swap Guardrail:** `scripts/ec2-bootstrap.sh` and Terraform `user_data` provision `/swapfile` (4 GiB, `vm.swappiness=20`) to absorb build and cold-start memory spikes without Linux OOM kills.

## 3. Simulation Transparency Contract

Because external paid routing/GPS/payment providers are absent in classroom environments:
- **Haversine Distance & ETA:** Computed via `@rideflow/shared` (`estimateHaversineRoute`) and `matching-service` (`estimate_haversine_eta`) with a `1.25x` urban road factor. Every API payload explicitly sets `isSimulated: true` / `routingSource: "haversine-simulated"`, and UIs render amber transparency badges.
- **Simulated GPS Movement:** Controlled via `location-service` (`FleetGpsSimulator`) or `scripts/driver-simulator.js`, persisting real PostGIS coordinates and Redis GEO entries with `isSimulatedLocation: true`.
- **Simulated Payments:** `fare-payment-service` records `SIMULATED_WALLET` / `SIMULATED_CARD` / `CASH` transactions (`is_simulated_payment: true`) with itemized receipts (`RF-RCPT-YYYYMMDD-XXXXXX`) and **never accepts or stores real card numbers or CVVs**.
