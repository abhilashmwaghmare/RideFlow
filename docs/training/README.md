# RIDEFLOW — 10-Day DevOps & Cloud Engineering Curriculum

This hands-on, industry-grade training program guides engineers through building, containerizing, securing, orchestrating, observing, and deploying a 10-microservice real-time ride-hailing platform (**RIDEFLOW**) onto an **AWS Free Tier 1 GiB RAM host** without OOM crashes.

| Day | Module | Core Artifacts Used | Hands-On Capstone Checkpoint |
|---|---|---|---|
| **[Day 1](day-01.md)** | Monorepo Architecture, Linux Internals & Memory Budgeting | `AGENTS.md`, `package.json`, `scripts/ec2-bootstrap.sh` | Calculate container RAM caps + configure 4 GiB swap |
| **[Day 2](day-02.md)** | Multi-Stage Dockerfiles & Runtime Optimization | `services/*/Dockerfile`, `infrastructure/nginx/Dockerfile` | Build slim non-root Alpine images with 48 MiB V8 heap cap |
| **[Day 3](day-03.md)** | Multi-Service Orchestration (`light` vs `full` Profiles) | `docker-compose.yml`, `.env.example` | Boot 13-container `light` stack and verify `/api/health` |
| **[Day 4](day-04.md)** | PostGIS Spatial Queries, Redis GEO & Distributed Locks | `database/migrations/001_init_postgis.sql`, `matching-service` | Execute `ST_DWithin` match + test `SET NX EX 15` lock race |
| **[Day 5](day-05.md)** | Dual-Mode Event Bus (Redis vs Kafka KRaft) & Socket.IO | `shared/src/events/eventBus.ts`, `location-service`, `notification-service` | Live GPS simulation + switch `EVENT_BUS=redis` to `kafka` |
| **[Day 6](day-06.md)** | Edge Networking, Nginx Static Bundles & API Gateway Security | `infrastructure/nginx/default.conf`, `api-gateway`, `auth-service` | Test JWT revocation, RBAC, and Redis 429 rate limiting |
| **[Day 7](day-07.md)** | CI/CD Pipelines, Trivy Scanning & Automated Rollback | `.github/workflows/ci.yml`, `cd.yml`, `scripts/smoke-test.sh` | Run full CI test/scan + simulate failed deploy auto-rollback |
| **[Day 8](day-08.md)** | Kubernetes Production Patterns (Probes, Secrets, HPA, Ingress) | `infrastructure/kubernetes/*.yaml` | Deploy RideFlow to kind/Minikube + trigger HPA scaling |
| **[Day 9](day-09.md)** | Helm Packaging & AWS Free-Tier Terraform IaC | `infrastructure/helm/rideflow/`, `infrastructure/terraform/` | Provision Free-Tier `t3.micro` with Terraform & deploy stack |
| **[Day 10](day-10.md)** | SRE Observability (Prometheus, Grafana, Loki, Alerts) & Teardown | `monitoring/**`, `docs/deployment/aws-free-tier-and-teardown.md` | Trigger `RideFlowServiceDown` alert + execute `$0` teardown |
