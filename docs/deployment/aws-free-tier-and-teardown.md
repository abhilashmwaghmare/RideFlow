# RIDEFLOW — AWS Free Tier Deployment & Zero-Bill Teardown Guide

This guide deploys the entire 10-microservice + 3-frontend + PostGIS + Redis stack onto a single **AWS Free Tier `t3.micro` / `t2.micro` EC2 host (1 GiB RAM + 4 GiB swap)** at **\$0/month** within AWS Free Tier limits.

## 1. Provision EC2 with Terraform (`$0` Free-Tier Defaults)
```bash
cd infrastructure/terraform
cp terraform.tfvars.example terraform.tfvars
# Edit terraform.tfvars: set ssh_key_name and allowed_ssh_cidr="YOUR_IP/32"
# Keep enable_s3_artifacts, enable_ecr, enable_cloudwatch, enable_rds, enable_eks = false!

terraform init
terraform plan
terraform apply
```
Note the `ec2_public_ip` output. Terraform `user_data` automatically configures:
- **4 GiB `/swapfile`** (`vm.swappiness=20`)
- **Docker Engine + Docker Compose v2 + git + jq**
- **Docker JSON log rotation** (`10m x 3` files)

*(Alternatively, on a manually created Ubuntu/AL2023 EC2 instance, run `sudo ./scripts/ec2-bootstrap.sh`.)*

## 2. Deploy RIDEFLOW (`light` Profile — 912m Total `mem_limit`)
SSH into the EC2 host:
```bash
ssh -i ~/.ssh/your-key.pem ubuntu@<EC2_PUBLIC_IP>

# Confirm 4 GiB swap is active BEFORE building Docker images
free -h

# Clone and configure production secrets
sudo mkdir -p /opt/rideflow && sudo chown ubuntu:ubuntu /opt/rideflow
git clone <YOUR_REPO_URL> /opt/rideflow
cd /opt/rideflow
cp .env.example .env
```
Edit `.env`:
- Set `APP_MODE=AWS_MODE`
- Set `EVENT_BUS=redis`
- Replace `POSTGRES_PASSWORD`, `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` with strong random values (`openssl rand -hex 32`)
- Set `CORS_ORIGIN=http://<EC2_PUBLIC_IP>`

Launch the stack:
```bash
docker compose --profile light up -d --build
```

## 3. Verify Memory Budget & End-to-End Ride Flow
```bash
# Inspect live container memory vs limits
docker stats --no-stream --format "table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}"

# Run full 10-step E2E API verification
./scripts/smoke-test.sh http://127.0.0.1
```

Open in your browser:
- Customer App: `http://<EC2_PUBLIC_IP>/`
- Driver App: `http://<EC2_PUBLIC_IP>/driver/`
- Admin Dashboard: `http://<EC2_PUBLIC_IP>/admin/`

> [!WARNING]
> **AWS Cost Guardrails:** Never leave `enable_eks = true` running overnight (EKS control plane costs ~\$0.10/hr = ~\$73/mo). Keep `root_volume_size_gb <= 30` and run only `--profile light` on `t3.micro`/`t2.micro`.

## 4. Complete Zero-Bill Teardown Checklist
When your demo or environment is no longer needed, destroy **every** cloud resource:
```bash
cd infrastructure/terraform
terraform destroy -auto-approve
```
Then confirm in the **AWS Billing & EC2 Console**:
1. **EC2 -> Instances:** 0 running instances (`rideflow-dev-ec2` terminated).
2. **EC2 -> Volumes & Elastic IPs:** 0 unattached EBS volumes or Elastic IPs.
3. **RDS / EKS / ECR / S3:** Confirm 0 leftover resources if optional flags were enabled.
4. **AWS Budgets:** Ensure a \$1–\$5 zero-surprise email alert budget is active on your account.
