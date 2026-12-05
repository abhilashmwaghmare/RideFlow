# Day 8 — Kubernetes Deep Dive (Probes, Secrets, Resource Limits, HPA & Ingress)

## Learning Objectives
- Translate Docker Compose services into production Kubernetes primitives: Namespaces, ConfigMaps, Secret templates, Deployments with `readinessProbe`/`livenessProbe`, Services, Ingress, and `HorizontalPodAutoscaler` v2.
- Understand why memory `requests` and `limits` protect cluster nodes from noisy-neighbor OOM evictions.

## Hands-On Lab
Follow [docs/deployment/kubernetes-minikube-kind.md](../deployment/kubernetes-minikube-kind.md):
```bash
# 1. Validate manifests client-side
kubectl apply --dry-run=client -f infrastructure/kubernetes/

# 2. Deploy into kind or Minikube and observe readiness gates
kubectl -n rideflow get pods,svc,hpa,ingress -w

# 3. Inspect HPA targets and memory caps
kubectl -n rideflow describe hpa api-gateway-hpa
kubectl -n rideflow top pods
```

## Troubleshooting Drill
- Misconfigure a ConfigMap variable, watch `readinessProbe` prevent broken traffic routing, inspect `kubectl -n rideflow logs deploy/api-gateway`, and fix cleanly.

## Checkpoint
- All 13 pods (`postgres`, `redis`, 10 microservices, `nginx`) reach `1/1 Running` and serve traffic through Ingress.
