# Day 10 — SRE Observability (Prometheus, Grafana, Loki, Alerts), Chaos Drills & Teardown

## Learning Objectives
- Monitor the Four Golden Signals (Latency, Traffic, Errors, Saturation) across all 10 microservices using Prometheus, Grafana, Loki, and Alertmanager (`--profile full`).
- Practice incident response via controlled chaos drills, then execute a verified **\$0 zero-bill cloud teardown**.

## Hands-On Lab
```bash
# 1. Start the full observability stack locally (4 GiB+ RAM recommended)
docker compose --profile full up -d --build

# 2. Open SRE Dashboards
#    - Prometheus Targets: http://localhost:9090/targets (all 10 microservices UP)
#    - Grafana Dashboard:  http://localhost:3000 -> RideFlow -> Golden Signals & Free-Tier Health
#    - Alertmanager UI:    http://localhost:9093

# 3. Generate realistic traffic & observe live metrics
./scripts/smoke-test.sh http://localhost
node scripts/driver-simulator.js &
SIM_PID=$!

# 4. Chaos Drill: Simulate a service outage and observe RideFlowServiceDown alert firing
docker compose stop matching-service
# Wait 75 seconds -> verify critical alert fires in Prometheus (:9090/alerts) & Alertmanager (:9093)
docker compose start matching-service
kill $SIM_PID || true
```

## Final Graduation & Zero-Bill AWS Teardown
Follow [docs/deployment/aws-free-tier-and-teardown.md](../deployment/aws-free-tier-and-teardown.md):
```bash
cd infrastructure/terraform
terraform destroy -auto-approve
```
Verify in the AWS Console that **0 EC2 instances, 0 unattached EBS volumes, 0 Elastic IPs, and 0 optional RDS/EKS resources** remain.
