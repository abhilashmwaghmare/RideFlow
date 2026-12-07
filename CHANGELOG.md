# Changelog

All notable changes to **RIDEFLOW** follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.1.0] - 2026-12-07
### Added
- Automatic JWT token refresh (`POST /api/auth/refresh`) on `401` across all 3 React frontends.
- Live Customer Profile drawer (`GET/PATCH /api/users/me`) and "Mark All Read" notifications (`PATCH /api/notifications/read-all`) in `customer-app`.
- Driver Performance Leaderboard (`GET /api/analytics/drivers`) and PostGIS Pickup Demand Heatmap toggle (`GET /api/analytics/pickup-heatmap`) in `admin-dashboard`.
- Idempotent PostgreSQL migration runner (`scripts/migrate.sh`) using `schema_migrations`.
- Declarative `Jenkinsfile` CI/CD pipeline and 7-way step-by-step deployment playbook (`docs/deployment/complete-deployment-guide.md`).
- Enterprise repository standards: `Makefile`, `.editorconfig`, `.prettierrc.json`, `eslint.config.mjs`, `pyproject.toml`, `.github/CODEOWNERS`, PR/Issue templates, `CONTRIBUTING.md`, `SECURITY.md`, and `LICENSE`.

## [1.0.0] - 2026-12-05
### Added
- Complete 10-microservice RIDEFLOW platform (8 Node 20 TS + 2 Python 3.11 FastAPI) engineered for AWS Free Tier (1 GiB RAM + 4 GiB swap).
- 3 production React 18 frontends (`customer-app`, `driver-app`, `admin-dashboard`) served as static Nginx `dist/` bundles.
- 12-table PostgreSQL 16 + PostGIS 3.4 schema, GIST spatial indexes, 3 KPI views, and idempotent seeds.
- Dual-mode Event Bus (`EVENT_BUS=redis` Pub/Sub vs `EVENT_BUS=kafka` KRaft).
- Full observability stack (`--profile full`), Kubernetes manifests, Helm chart, AWS Free-Tier Terraform, GitHub Actions CI/CD, and complete architecture/deployment docs.
