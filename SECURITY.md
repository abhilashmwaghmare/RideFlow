# Security Policy

## Supported Versions
Only the latest commit on the `main` branch of RIDEFLOW is actively supported.

## Built-In Security Guardrails
- **Authentication & RBAC:** Short-lived JWT access tokens + SHA-256-hashed rotating refresh tokens in PostgreSQL + Redis `jti` revocation on logout + role guards (`customer`, `driver`, `admin`).
- **Rate Limiting & Edge Validation:** Redis-backed rate limiting and Zod payload validation enforced at `api-gateway` (`:8000`).
- **Zero Card Data Storage:** `fare-payment-service` strictly uses simulated payment methods (`SIMULATED_WALLET`, `SIMULATED_CARD`, `CASH`) and never accepts, logs, or persists real payment card numbers or CVVs.
- **Container Hardening:** All 10 microservices run as non-root users (`node` / `appuser`) in slim Alpine/Debian images scanned by **Trivy** in CI (`.github/workflows/ci.yml` & `Jenkinsfile`).
- **Secrets Hygiene:** `.env` and `terraform.tfvars` are `.gitignore`d; production deployments must replace all `CHANGE_ME` placeholders.

## Reporting a Vulnerability
Please **do not** open a public GitHub issue for security vulnerabilities. Report suspected vulnerabilities privately to the repository maintainer via GitHub Security Advisories (`Security -> Advisories -> New draft security advisory`).
