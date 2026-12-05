# Day 9 — Packaging with Helm Charts & AWS Free-Tier Terraform IaC

## Learning Objectives
- Package multi-service Kubernetes workloads into a parameterized Helm chart (`infrastructure/helm/rideflow/`) with environment-specific overrides (`values-free-tier.yaml`).
- Provision an AWS Free Tier `t3.micro` EC2 host using Terraform (`infrastructure/terraform/`) with 4 GiB swap `user_data` and cost-guarded optional flags for S3, ECR, CloudWatch, RDS, and EKS.

## Hands-On Lab
```bash
# 1. Lint and render Helm templates with Free-Tier overrides
helm lint infrastructure/helm/rideflow
helm template rideflow infrastructure/helm/rideflow \
  -f infrastructure/helm/rideflow/values-free-tier.yaml | head -n 80

# 2. Initialize and inspect Terraform plan (verify $0 Free-Tier defaults)
cd infrastructure/terraform
cp terraform.tfvars.example terraform.tfvars
terraform init
terraform validate
terraform plan

# 3. Apply and deploy RideFlow to AWS EC2 (follow docs/deployment/aws-free-tier-and-teardown.md)
terraform apply
```

## Checkpoint
- Confirm `terraform plan` creates **only** the Security Group + Free-Tier `t3.micro` EC2 instance by default (zero paid RDS/EKS resources), and `http://<EC2_PUBLIC_IP>/api/health` returns `200 OK`.
