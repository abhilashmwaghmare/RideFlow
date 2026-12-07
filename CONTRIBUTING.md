# Contributing to RIDEFLOW

Welcome! Follow these company-standard engineering workflows when contributing features, bug fixes, or infrastructure improvements to **RIDEFLOW**.

## 1. Branching Strategy (Trunk-Based / Feature Branches)
- `main` is always deployable and protected by **RideFlow CI**.
- Create short-lived branches from `main` using clear prefixes:
  - `feat/<short-description>` — new microservice endpoint, UI feature, or IaC module
  - `fix/<short-description>` — bug fix or security patch
  - `docs/<short-description>` — architecture docs, API specs, or deployment guide updates
  - `chore/<short-description>` — dependency or CI maintenance

## 2. Commit Message Convention (Conventional Commits)
Format: `<type>(<scope>): <imperative summary>`
- `feat(matching): add PostGIS fallback search radius`
- `fix(api-gateway): handle upstream 504 timeout cleanly`
- `docs(deployment): update Kubernetes HPA walkthrough`
- `ci(security): tighten Trivy severity scan`

## 3. Non-Negotiable Architecture Rules
1. **Zero Mock Data:** Every endpoint, chart, and map marker must read/write real PostgreSQL/PostGIS and Redis state.
2. **Simulation Transparency:** Tag simulated GPS and Haversine routes explicitly (`isSimulated: true`, `routingSource: "haversine-simulated"`).
3. **AWS Free-Tier Budget:** Keep `light` profile within `1024m` RAM (`NODE_OPTIONS="--max-old-space-size=48"`, compiled JS, single-worker FastAPI, static Nginx bundles).
4. **Database Changes:** Never edit `001_init_postgis.sql` in place once deployed — add a new sequential file `database/migrations/002_<name>.sql` and test it with `make migrate`.
5. **Security:** Never commit `.env`, `terraform.tfvars`, SSH keys, or raw credit card fields.

## 4. Pre-PR Verification Checklist
```bash
npm run typecheck
npm test
PYTHONPATH=services/matching-service python3 -m unittest discover -s services/matching-service/tests -v
PYTHONPATH=services/analytics-service python3 -m unittest discover -s services/analytics-service/tests -v
docker compose --profile light config --quiet
```
