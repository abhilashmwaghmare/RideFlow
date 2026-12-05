# Day 7 — CI/CD Pipelines, Automated Testing, Trivy Security Scanning & Auto-Rollback

## Learning Objectives
- Build automated CI quality gates (`.github/workflows/ci.yml`) running Node 20 tests, Python 3.11 tests, Docker Compose validation, image builds, and Trivy vulnerability scans.
- Implement safe CD deployment (`.github/workflows/cd.yml`) with live health checks, end-to-end smoke testing (`scripts/smoke-test.sh`), and automated rollback to the previous Git SHA on failure.

## Hands-On Lab
```bash
# 1. Execute the full 10-step E2E smoke test locally
chmod +x scripts/smoke-test.sh
./scripts/smoke-test.sh http://localhost

# 2. Inspect CI security scanning and CD rollback logic
cat .github/workflows/ci.yml
cat .github/workflows/cd.yml

# 3. Run local Trivy scan (via Docker) against the repository
docker run --rm -v "$(pwd):/workspace" aquasec/trivy:latest fs --severity CRITICAL,HIGH /workspace
```

## Failure Injection Exercise
- Intentionally break `/health` on a branch, trace how `cd.yml` catches the failed health/smoke check, executes `rollback()`, checks out `${PREVIOUS_SHA}`, and restores service automatically.

## Checkpoint
- `./scripts/smoke-test.sh http://localhost` outputs `ALL RIDEFLOW E2E SMOKE TESTS PASSED!` and GitHub Actions CI passes on pull request.
