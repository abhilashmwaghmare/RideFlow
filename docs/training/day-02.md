# Day 2 — Containerization Mastery (Multi-Stage Alpine Dockerfiles & Non-Root Security)

## Learning Objectives
- Author production multi-stage Dockerfiles for Node 20 TypeScript, Python 3.11 FastAPI, and static React/Nginx bundles.
- Enforce least-privilege container execution (`USER node`, `USER appuser`) and memory guardrails (`NODE_OPTIONS="--max-old-space-size=48"`, `uvicorn --workers 1`).

## Key Concepts
1. **Builder vs Runner Stages:** TypeScript compilers (`tsc`), `@types/*`, and Vite bundlers stay strictly inside Stage 1 (`AS builder`); Stage 2 (`AS runner`) ships only compiled `dist/` + pruned production dependencies.
2. **Zero Vite Dev Servers in Production:** Inspect `infrastructure/nginx/Dockerfile` — all 3 React apps (`customer-app`, `driver-app`, `admin-dashboard`) compile once and run inside a single `32m` `nginx:1.27-alpine` container.

## Hands-On Lab
```bash
# 1. Compare Node, Python, and Nginx multi-stage Dockerfiles
cat services/auth-service/Dockerfile
cat services/matching-service/Dockerfile
cat infrastructure/nginx/Dockerfile

# 2. Build individual images and compare image sizes
docker build -f services/auth-service/Dockerfile -t rideflow-auth:lab .
docker build -f services/matching-service/Dockerfile -t rideflow-matching:lab services/matching-service
docker build -f infrastructure/nginx/Dockerfile -t rideflow-nginx:lab .
docker images "rideflow-*"

# 3. Verify non-root user inside running container
docker run --rm --entrypoint id rideflow-auth:lab
```

## Checkpoint
- Confirm `id` outputs `uid=1000(node)` (never `root`) and no `ts-node` binary exists in the runtime image.
