# RIDEFLOW — Complete Step-by-Step Deployment Guide (7 Deployment Ways)

This master playbook provides **exact, step-by-step instructions** to deploy the full **RIDEFLOW** platform (10 microservices, 3 React frontends, Nginx reverse proxy, PostgreSQL + PostGIS, Redis, and optional Kafka + Prometheus/Grafana/Loki/Alertmanager) using **7 industry-standard deployment methods**.

---

## Quick Decision Matrix — Which Way Should You Use?

| # | Deployment Way | Best For | Target Infrastructure | Cost |
|---|---|---|---|---|
| **1** | **Docker Compose (Local)** | Local dev, classroom labs, demos | Laptop / Desktop (Windows, macOS, Linux) | `$0` |
| **2** | **Manual AWS EC2 (`light` profile)** | Learning Linux, swap, Docker on cloud | Single AWS `t3.micro` / `t2.micro` (1 GiB RAM + 4 GiB swap) | `$0` (Free Tier) |
| **3** | **Terraform IaC -> AWS** | Reproducible cloud provisioning | AWS EC2 (+ optional S3, ECR, CloudWatch, RDS, EKS) | `$0` (defaults) |
| **4** | **Jenkins CI/CD (`Jenkinsfile`)** | Enterprise CI/CD pipelines | Jenkins Server -> EC2 or Kubernetes | Self-hosted |
| **5** | **GitHub Actions (`ci.yml` + `cd.yml`)** | Automated GitOps on every push to `main` | GitHub Runners -> EC2 (+ optional GHCR) | `$0` (public/free tier) |
| **6** | **Kubernetes Manifests (`kubectl`)** | Learning K8s Deployments, Probes, HPA, Ingress | Minikube, `kind`, or Amazon EKS | `$0` local / paid EKS |
| **7** | **Helm Chart (`helm upgrade`)** | Parameterized multi-env K8s releases & rollbacks | Any Kubernetes cluster | `$0` local / cluster cost |

---

## Universal Prerequisite (Push Your Code to GitHub First)

If you haven't pushed this repository to GitHub yet:
```bash
git remote add origin https://github.com/<YOUR_USER>/<YOUR_REPO>.git
git push -u origin main
```

---

## Way 1 — Deploy Locally with Docker Compose (`light` & `full`)

### Prerequisites
- Docker Desktop (or Docker Engine + Compose v2)
- `curl` and `jq` (optional, for smoke test)

### Step-by-Step
1. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
2. **Start the `light` profile** (13 containers, `912m` total `mem_limit`, `EVENT_BUS=redis`):
   ```bash
   DOCKER_BUILDKIT=1 docker compose --profile light up -d --build
   ```
3. *(Optional)* **Start the `full` profile** (adds Apache Kafka KRaft, Prometheus, Grafana, Loki, Alertmanager — requires 4 GiB+ RAM):
   ```bash
   EVENT_BUS=kafka DOCKER_BUILDKIT=1 docker compose --profile full up -d --build
   ```
4. **Verify all containers are healthy:**
   ```bash
   docker compose --profile light ps
   curl -s http://localhost/api/health | jq
   ```
5. **Run the end-to-end ride workflow smoke test:**
   ```bash
   chmod +x scripts/smoke-test.sh
   ./scripts/smoke-test.sh http://localhost
   ```
6. **Open the live apps:**
   - Customer App: `http://localhost/` (`alice@rideflow.dev` / `RideFlow123!`)
   - Driver App: `http://localhost/driver/` (`driver1@rideflow.dev` / `RideFlow123!`)
   - Admin Dashboard: `http://localhost/admin/` (`admin@rideflow.dev` / `RideFlow123!`)
   - *(Full profile)* Grafana: `http://localhost:3000` (`admin` / `rideflow_grafana_change_me`), Prometheus: `http://localhost:9090`

---

## Way 2 — Deploy Manually to AWS Free-Tier EC2 (`t3.micro` / `t2.micro`)

### Step 1: Launch Free-Tier EC2 in AWS Console
1. Go to **AWS EC2 -> Launch Instance**.
2. Choose **Ubuntu Server 22.04 LTS (64-bit x86)** (or Amazon Linux 2023).
3. Instance type: **`t3.micro`** (or **`t2.micro`** — 1 GiB RAM, Free Tier eligible).
4. Storage: **20 GiB `gp3`** (within 30 GiB Free Tier).
5. Key pair: Select or create an `.pem` SSH key.
6. Security Group Inbound Rules:
   - **SSH (`22`)** -> `My IP` (`<YOUR_IP>/32`)
   - **HTTP (`80`)** -> `0.0.0.0/0`
   - **HTTPS (`443`)** -> `0.0.0.0/0` (optional if adding TLS)

### Step 2: Bootstrap 4 GiB Swap & Docker on EC2
SSH into your instance:
```bash
chmod 400 ~/.ssh/your-key.pem
ssh -i ~/.ssh/your-key.pem ubuntu@<EC2_PUBLIC_IP>
```
Clone the repo and run the bootstrap script (creates **4 GiB `/swapfile`**, installs Docker + Compose v2, configures log rotation):
```bash
sudo mkdir -p /opt/rideflow && sudo chown $USER:$USER /opt/rideflow
git clone https://github.com/<YOUR_USER>/<YOUR_REPO>.git /opt/rideflow
cd /opt/rideflow
chmod +x scripts/ec2-bootstrap.sh
./scripts/ec2-bootstrap.sh
newgrp docker
```
Verify swap is active (`4.0Gi`):
```bash
free -h
```

### Step 3: Configure Production Secrets & Launch `light` Profile
```bash
cp .env.example .env
nano .env
```
Update these values in `.env`:
- `APP_MODE=AWS_MODE`
- `EVENT_BUS=redis`
- `CORS_ORIGIN=http://<EC2_PUBLIC_IP>`
- `POSTGRES_PASSWORD=<strong-random-password>`
- `DATABASE_URL=postgresql://rideflow:<strong-random-password>@postgres:5432/rideflow`
- `JWT_ACCESS_SECRET=<openssl rand -hex 32>`
- `JWT_REFRESH_SECRET=<openssl rand -hex 32>`

Build and start the Free-Tier stack:
```bash
DOCKER_BUILDKIT=1 docker compose --profile light up -d --build
```

### Step 4: Verify Live Deployment & Memory Budget
```bash
docker stats --no-stream --format "table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}"
chmod +x scripts/smoke-test.sh
./scripts/smoke-test.sh http://127.0.0.1
```
Access from your browser at `http://<EC2_PUBLIC_IP>/`, `/driver/`, and `/admin/`.

---

## Way 3 — Deploy Infrastructure via Terraform (AWS Free Tier + Optional Modules)

Terraform automates the EC2 host, Security Group, 20 GiB encrypted EBS volume, **and** `user_data` (4 GiB swap + Docker Engine + Compose v2) in one command — with all paid/optional services disabled by default (`$0` Free Tier).

### Prerequisites
- [Terraform >= 1.6](https://developer.hashicorp.com/terraform/install)
- AWS CLI configured (`aws configure`) with IAM permissions for EC2/VPC

### Step-by-Step
1. **Create your variables file:**
   ```bash
   cd infrastructure/terraform
   cp terraform.tfvars.example terraform.tfvars
   ```
2. **Edit `terraform.tfvars`:**
   ```hcl
   aws_region          = "ap-south-1"
   environment         = "training"
   instance_type       = "t3.micro"
   ssh_key_name        = "your-ec2-keypair-name"
   allowed_ssh_cidr    = "YOUR.PUBLIC.IP/32"
   root_volume_size_gb = 20

   # Optional add-ons (keep false for $0 Free Tier; enable only when needed)
   enable_s3_artifacts = false
   enable_ecr          = false
   enable_cloudwatch   = false
   enable_rds          = false
   enable_eks          = false   # WARNING: ~$73/mo control plane if true!
   ```
3. **Initialize, validate, plan, and apply:**
   ```bash
   terraform init
   terraform validate
   terraform plan
   terraform apply
   ```
4. **Wait ~90 seconds for `user_data` swap + Docker install to finish, then deploy the app:**
   ```bash
   EC2_IP=$(terraform output -raw ec2_public_ip)
   ssh -i ~/.ssh/your-key.pem ubuntu@${EC2_IP} "
     free -h && docker --version &&
     sudo mkdir -p /opt/rideflow && sudo chown ubuntu:ubuntu /opt/rideflow &&
     git clone https://github.com/<YOUR_USER>/<YOUR_REPO>.git /opt/rideflow &&
     cd /opt/rideflow && cp .env.example .env &&
     sed -i 's|APP_MODE=LOCAL_MODE|APP_MODE=AWS_MODE|g' .env &&
     sed -i 's|http://localhost|http://${EC2_IP}|g' .env &&
     DOCKER_BUILDKIT=1 docker compose --profile light up -d --build &&
     ./scripts/smoke-test.sh http://127.0.0.1
   "
   ```
   *(Remember to replace the default JWT & PostgreSQL passwords in `/opt/rideflow/.env` for any non-lab deployment!)*
5. **Teardown when finished (`$0` bill):**
   ```bash
   terraform destroy -auto-approve
   ```

---

## Way 4 — Deploy via Jenkins CI/CD Pipeline (`Jenkinsfile`)

The root [Jenkinsfile](../../Jenkinsfile) provides an end-to-end declarative pipeline with **Node tests, Python tests, Trivy scan, EC2 or Kubernetes/Helm deploy, E2E smoke test, and automatic rollback**.

### Prerequisites on Jenkins Controller / Agent
- Plugins installed: **Pipeline**, **Git**, **SSH Agent / Credentials Binding**, **Docker Pipeline**
- Tools on Jenkins agent: `git`, `node` (v20), `npm`, `python3` (3.11+), `docker`, `docker compose`, `ssh`, and *(for K8s target)* `kubectl` + `helm`

### Step 1: Add Required Jenkins Credentials
Navigate to **Manage Jenkins -> Credentials -> System -> Global credentials -> Add Credentials**:
1. **`rideflow-ec2-ssh-key`** — Kind: *SSH Username with private key*, Username: `ubuntu`, Private Key: paste your EC2 `.pem` key.
2. **`rideflow-ec2-host`** — Kind: *Secret text*, Secret: `<EC2_PUBLIC_IP>`.
3. *(Optional, for Kubernetes target)* **`rideflow-kubeconfig`** — Kind: *Secret file*, upload your cluster `kubeconfig`.

### Step 2: Create the Jenkins Pipeline Job
1. Click **New Item -> Pipeline** -> Name: `rideflow-deploy`.
2. Under **Build Triggers**, optionally enable **GitHub hook trigger for GITScm polling** (or run manually).
3. Under **Pipeline**:
   - Definition: **Pipeline script from SCM**
   - SCM: **Git** -> Repository URL: `https://github.com/<YOUR_USER>/<YOUR_REPO>.git`
   - Branch Specifier: `*/main`
   - Script Path: `Jenkinsfile`
4. Click **Save**.

### Step 3: Run Deployment
1. Click **Build with Parameters**:
   - `DEPLOY_TARGET`: choose **`ec2-compose`** (AWS EC2) or **`kubernetes-helm`** (K8s cluster) or **`ci-only`**.
   - `COMPOSE_PROFILE`: **`light`** (Free Tier) or **`full`**.
   - `EC2_APP_DIR`: `/opt/rideflow` (make sure the EC2 host was bootstrapped via Way 2 or Way 3 first!).
2. Click **Build**. Jenkins will test, scan, deploy, run `./scripts/smoke-test.sh`, and **automatically roll back** to the previous Git SHA if health checks or smoke tests fail.

---

## Way 5 — Deploy via GitHub Actions CI/CD (`.github/workflows/`)

Zero Jenkins server required — pushes to `main` automatically run CI (`ci.yml`) and, **only after CI passes**, trigger CD (`cd.yml`) to deploy to EC2 with automated rollback!

### Step 1: Configure GitHub Repository Secrets & Variables
Go to **GitHub Repo -> Settings -> Secrets and variables -> Actions**:
- **Secrets (required for EC2 CD):**
  - `EC2_HOST` = `<EC2_PUBLIC_IP>`
  - `EC2_USER` = `ubuntu`
  - `EC2_SSH_KEY` = contents of your EC2 `.pem` private key
- **Variables (optional):**
  - `EC2_APP_DIR` = `/opt/rideflow` (default)
  - `ENABLE_GHCR_PUSH` = `true` *(enable only if you want CI to build & push all 11 Docker images to `ghcr.io/<your-user>/*` for Kubernetes/Helm)*

### Step 2: Bootstrap the Target EC2 Once
Run Way 2 (or Way 3 Terraform) once so `/opt/rideflow` exists with Docker + 4 GiB swap + `.env`.

### Step 3: Trigger Automated Deploy
- **Automatic:** Push any commit to `main` -> `ci.yml` runs tests/builds/Trivy -> on success, `cd.yml` SSH-deploys, runs `smoke-test.sh`, and rolls back on failure.
- **Manual:** Go to **Actions -> RideFlow CD -> Run workflow** -> choose `light` or `full` profile.

---

## Way 6 — Deploy to Kubernetes (Minikube, `kind`, or Amazon EKS)

### Step 1: Start a Cluster with Ingress + Metrics Server
- **Minikube:**
  ```bash
  minikube start --cpus=2 --memory=3072mb
  minikube addons enable ingress
  minikube addons enable metrics-server
  ```
- **kind:**
  ```bash
  kind create cluster --name rideflow
  kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml
  ```
- **Amazon EKS:** Set `enable_eks = true` in Terraform (paid service!) or use `eksctl`, then run `aws eks update-kubeconfig --name rideflow-training-eks --region ap-south-1`.

### Step 2: Build & Make Images Available to the Cluster
- **For local `kind`:**
  ```bash
  DOCKER_BUILDKIT=1 docker compose --profile light build
  for svc in api-gateway auth-service user-service driver-service ride-booking-service matching-service location-service fare-payment-service notification-service analytics-service nginx; do
    docker tag rideflow-${svc}:latest ghcr.io/rideflow/${svc}:latest
    kind load docker-image ghcr.io/rideflow/${svc}:latest --name rideflow
  done
  ```
- **For remote EKS / cloud K8s:** Set GitHub variable `ENABLE_GHCR_PUSH=true` (Way 5) and replace `ghcr.io/rideflow` with `ghcr.io/<your-lowercase-github-user>` (or your ECR URI).

### Step 3: Apply Kubernetes Manifests in Order
```bash
kubectl apply -f infrastructure/kubernetes/00-namespace.yaml
kubectl apply -f infrastructure/kubernetes/01-configmap.yaml

# Edit real secrets in a temporary copy (never commit secrets!)
cp infrastructure/kubernetes/02-secrets.template.yaml /tmp/rideflow-secrets.yaml
# Edit /tmp/rideflow-secrets.yaml with strong passwords, then:
kubectl apply -f /tmp/rideflow-secrets.yaml
rm -f /tmp/rideflow-secrets.yaml

kubectl apply -f infrastructure/kubernetes/03-postgres-postgis.yaml
kubectl apply -f infrastructure/kubernetes/04-redis.yaml
kubectl apply -f infrastructure/kubernetes/05-microservices.yaml
kubectl apply -f infrastructure/kubernetes/06-hpa.yaml
kubectl apply -f infrastructure/kubernetes/07-ingress.yaml
```

### Step 4: Initialize PostGIS Schema & Verify Pods
```bash
kubectl -n rideflow rollout status deploy/postgres
PG_POD=$(kubectl -n rideflow get pod -l app=postgres -o jsonpath='{.items[0].metadata.name}')
kubectl -n rideflow cp database/migrations/001_init_postgis.sql ${PG_POD}:/tmp/001.sql
kubectl -n rideflow cp database/seeds/seed.sql ${PG_POD}:/tmp/seed.sql
kubectl -n rideflow exec -it ${PG_POD} -- psql -U rideflow -d rideflow -f /tmp/001.sql
kubectl -n rideflow exec -it ${PG_POD} -- psql -U rideflow -d rideflow -f /tmp/seed.sql

kubectl -n rideflow get pods,svc,hpa,ingress
```
Port-forward locally for instant browser access:
```bash
kubectl -n rideflow port-forward svc/nginx 8080:80
# Open http://localhost:8080/, /driver/, /admin/
```

---

## Way 7 — Deploy to Kubernetes via Parameterized Helm Chart

Helm simplifies multi-environment deployments, atomic upgrades, and 1-command rollbacks.

### Step 1: Deploy Backing Data Services (PostgreSQL/PostGIS & Redis)
```bash
kubectl apply -f infrastructure/kubernetes/00-namespace.yaml
kubectl apply -f infrastructure/kubernetes/03-postgres-postgis.yaml
kubectl apply -f infrastructure/kubernetes/04-redis.yaml
```

### Step 2: Lint & Install the RideFlow Helm Release
```bash
helm lint infrastructure/helm/rideflow

# Free-Tier / Single-Node profile (values-free-tier.yaml):
helm upgrade --install rideflow infrastructure/helm/rideflow \
  --namespace rideflow --create-namespace \
  -f infrastructure/helm/rideflow/values-free-tier.yaml \
  --set global.imageRegistry="ghcr.io/<your-lowercase-github-user>" \
  --set global.imageTag="latest" \
  --set secrets.postgresPassword="CHANGE_ME_STRONG_DB_PASSWORD" \
  --set secrets.jwtAccessSecret="CHANGE_ME_MIN_32_CHARS_ACCESS_SECRET" \
  --set secrets.jwtRefreshSecret="CHANGE_ME_MIN_32_CHARS_REFRESH_SECRET" \
  --atomic --timeout 10m
```
*(For multi-node production clusters with HPA enabled, omit `-f infrastructure/helm/rideflow/values-free-tier.yaml` to use full `values.yaml`.)*

### Step 3: Upgrade or Roll Back in 1 Command
```bash
# View release history
helm history rideflow -n rideflow

# Instant rollback to revision 1
helm rollback rideflow 1 -n rideflow
```

---

## Bonus: Adding Free HTTPS / TLS in Production (Cloudflare or Certbot)

By default, Nginx listens on HTTP port `80` (`infrastructure/nginx/default.conf`) for zero-friction classroom & EC2 testing. For public HTTPS with a custom domain:
1. **Easiest (`$0`):** Point a domain's DNS A record to `<EC2_PUBLIC_IP>` through **Cloudflare** (Proxy ON, SSL/TLS mode: Flexible or Full with Origin Cert) — zero extra RAM on the `t3.micro` host.
2. **AWS Native:** Place an **AWS Application Load Balancer (ALB)** with an ACM TLS certificate in front of the EC2 target group on port `80` (note: ALB incurs hourly AWS charges outside Free Tier).

---

## Post-Deployment Verification & Live Classroom Demo Checklist

After deploying with **any** of the 7 ways above:
1. **Health Check:** `curl -s http://<HOST>/api/health | jq` -> all 9 downstream services report `"ok"`.
2. **End-to-End Smoke Test:** `./scripts/smoke-test.sh http://<HOST>` -> prints `ALL RIDEFLOW E2E SMOKE TESTS PASSED!`.
3. **Live GPS Simulator:**
   - Either click **Start GPS Simulator** inside `http://<HOST>/admin/`, OR run:
     ```bash
     API_URL=http://<HOST>/api node scripts/driver-simulator.js
     ```
4. **Demo Accounts (Password: `RideFlow123!`):**
   - Customer (`/`): `alice@rideflow.dev`
   - Driver (`/driver/`): `driver1@rideflow.dev`
   - Admin (`/admin/`): `admin@rideflow.dev`

## Zero-Bill AWS Teardown Checklist
Always destroy cloud infrastructure when finished:
```bash
# If provisioned with Terraform:
cd infrastructure/terraform && terraform destroy -auto-approve

# If provisioned manually in AWS Console:
# Terminate EC2 instance -> confirm 0 unattached EBS volumes -> 0 Elastic IPs -> 0 RDS/EKS clusters
```
