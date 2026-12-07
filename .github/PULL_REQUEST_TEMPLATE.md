## Summary
<!-- Describe what this PR changes and why -->

## Affected Areas
- [ ] Frontend (`customer-app`, `driver-app`, `admin-dashboard`)
- [ ] Backend Microservices (`services/*`)
- [ ] Shared Contracts (`shared/`)
- [ ] Database Schema / Migrations (`database/`)
- [ ] Infrastructure / CI-CD / Monitoring (`infrastructure/`, `monitoring/`, `.github/`)
- [ ] Documentation / Training Curriculum (`docs/`)

## Engineering & Free-Tier Compliance Checklist
- [ ] Zero hardcoded mock API data; reads/writes real PostgreSQL/PostGIS & Redis state
- [ ] Any simulated GPS or Haversine estimate is explicitly labeled (`isSimulated: true`)
- [ ] Preserves AWS Free-Tier 1 GiB RAM budget (`--max-old-space-size=48`, single-worker Python, static Nginx bundles)
- [ ] Parameterized SQL queries only (no string interpolation)
- [ ] No secrets or `.env` files committed
- [ ] Unit tests & `scripts/smoke-test.sh` verified

## Verification Evidence
<!-- Paste test output, curl verification, or screenshots -->
