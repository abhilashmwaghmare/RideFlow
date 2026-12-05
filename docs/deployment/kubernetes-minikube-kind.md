# RIDEFLOW — Kubernetes Deployment Guide (Minikube / kind)

## Prerequisites
- `kubectl`, `helm` (v3.14+), and either `minikube` or `kind` + `docker`

## 1. Create a Local Cluster with Ingress Enabled
### Using Minikube
```bash
minikube start --cpus=2 --memory=3072mb
minikube addons enable ingress
minikube addons enable metrics-server
```

### Using kind
```bash
kind create cluster --name rideflow
kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml
```

## 2. Build & Load Local Images into Cluster
```bash
docker compose --profile light build
# For kind:
for svc in api-gateway auth-service user-service driver-service ride-booking-service matching-service location-service fare-payment-service notification-service analytics-service nginx; do
  docker tag rideflow-${svc}:latest ghcr.io/rideflow/${svc}:latest
  kind load docker-image ghcr.io/rideflow/${svc}:latest --name rideflow
done
```

## 3. Deploy Option A: Raw Kubernetes Manifests
```bash
# 1. Create namespace & ConfigMap
kubectl apply -f infrastructure/kubernetes/00-namespace.yaml
kubectl apply -f infrastructure/kubernetes/01-configmap.yaml

# 2. Copy and edit real passwords before applying secrets
cp infrastructure/kubernetes/02-secrets.template.yaml /tmp/rideflow-secrets.yaml
# Edit /tmp/rideflow-secrets.yaml, then:
kubectl apply -f /tmp/rideflow-secrets.yaml
rm -f /tmp/rideflow-secrets.yaml

# 3. Deploy PostgreSQL/PostGIS, Redis, all 11 services, HPA & Ingress
kubectl apply -f infrastructure/kubernetes/03-postgres-postgis.yaml
kubectl apply -f infrastructure/kubernetes/04-redis.yaml
kubectl apply -f infrastructure/kubernetes/05-microservices.yaml
kubectl apply -f infrastructure/kubernetes/06-hpa.yaml
kubectl apply -f infrastructure/kubernetes/07-ingress.yaml
```

## 4. Deploy Option B: Parameterized Helm Chart
```bash
helm lint infrastructure/helm/rideflow

helm upgrade --install rideflow infrastructure/helm/rideflow \
  --namespace rideflow --create-namespace \
  -f infrastructure/helm/rideflow/values-free-tier.yaml \
  --set secrets.postgresPassword="STRONG_DB_PASSWORD" \
  --set secrets.jwtAccessSecret="MIN_32_CHAR_ACCESS_SECRET_HERE" \
  --set secrets.jwtRefreshSecret="MIN_32_CHAR_REFRESH_SECRET_HERE"
```

## 5. Run PostGIS Migrations & Verify Pods
```bash
kubectl -n rideflow get pods,svc,hpa,ingress
PG_POD=$(kubectl -n rideflow get pod -l app=postgres -o jsonpath='{.items[0].metadata.name}')
kubectl -n rideflow cp database/migrations/001_init_postgis.sql ${PG_POD}:/tmp/001.sql
kubectl -n rideflow cp database/seeds/seed.sql ${PG_POD}:/tmp/seed.sql
kubectl -n rideflow exec -it ${PG_POD} -- psql -U rideflow -d rideflow -f /tmp/001.sql
kubectl -n rideflow exec -it ${PG_POD} -- psql -U rideflow -d rideflow -f /tmp/seed.sql
```
