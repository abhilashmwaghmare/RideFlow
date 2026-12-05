# Day 1 — Monorepo Architecture, Linux Internals & Free-Tier Memory Budgeting

## Learning Objectives
- Understand why real-world engineering teams group shared contracts (`shared/`), microservices (`services/*`), frontends (`frontend/*`), and IaC (`infrastructure/`) in a disciplined monorepo.
- Master Linux memory accounting (RSS, V8 heap, page cache, OOM killer, and swapfile tuning).
- Audit the 1 GiB RAM + 4 GiB swap survival budget in `AGENTS.md`.

## Key Concepts
1. **Why Naive Microservices OOM on `t3.micro`:** Running `ts-node` (150–250 MiB RAM per service) or 3 Vite dev servers (400 MiB+ each) crashes a 1 GiB EC2 host instantly.
2. **Swap Strategy (`vm.swappiness=20`):** A 4 GiB `/swapfile` prevents OOM kills during `docker compose build` and cold-start spikes while keeping hot runtime pages in RAM.
3. **Database Connection Pool Math:** With PostgreSQL `max_connections=40`, capping each of the 10 services at `max=4` connections prevents connection exhaustion.

## Hands-On Lab
```bash
# 1. Inspect the workspace structure & npm workspaces
cat package.json

# 2. Review the exact Free-Tier memory table
cat AGENTS.md

# 3. Inspect how scripts/ec2-bootstrap.sh configures 4 GiB swap & log rotation
cat scripts/ec2-bootstrap.sh

# 4. Run shared unit tests (Haversine simulation math & Ride state machine)
npm install
npm test --workspace=@rideflow/shared
```

## Checkpoint
- Explain why `light` profile totals `912m` `mem_limit` across 13 containers and how `EVENT_BUS=redis` saves `256m` RAM compared to Kafka KRaft.
