variable "aws_region" {
  description = "AWS region for deployment"
  type        = string
  default     = "ap-south-1"
}

variable "environment" {
  description = "Environment label (dev, staging, prod)"
  type        = string
  default     = "training"
}

variable "instance_type" {
  description = "EC2 instance type (Free Tier default: t3.micro or t2.micro with 1 GiB RAM + 4 GiB swap)"
  type        = string
  default     = "t3.micro"
}

variable "ssh_key_name" {
  description = "Existing AWS EC2 KeyPair name for SSH access (optional if using SSM Session Manager)"
  type        = string
  default     = null
}

variable "allowed_ssh_cidr" {
  description = "CIDR block allowed for SSH port 22 (restrict to YOUR_IP/32 in production)"
  type        = string
  default     = "0.0.0.0/0"
}

variable "root_volume_size_gb" {
  description = "Root EBS volume size in GiB (<= 30 GiB fits AWS Free Tier)"
  type        = number
  default     = 20
}

# ------------------------------------------------------------------------------
# Optional Paid / Extended AWS Services (ALL disabled by default for $0 Free Tier)
# ------------------------------------------------------------------------------
variable "enable_s3_artifacts" {
  description = "Create an S3 bucket for DB backups & build artifacts"
  type        = bool
  default     = false
}

variable "enable_ecr" {
  description = "Create AWS ECR repositories for RideFlow container images"
  type        = bool
  default     = false
}

variable "enable_cloudwatch" {
  description = "Create a CloudWatch Log Group with 7-day retention"
  type        = bool
  default     = false
}

variable "enable_rds" {
  description = "Provision an optional db.t3.micro RDS PostgreSQL instance"
  type        = bool
  default     = false
}

variable "rds_master_password" {
  description = "Master password for optional RDS PostgreSQL instance"
  type        = string
  sensitive   = true
  default     = "CHANGE_ME_RDS_PASSWORD_123"
}

variable "enable_eks" {
  description = "WARNING: Paid service (~$73/mo control plane). Enable only when teaching Day 9 EKS labs."
  type        = bool
  default     = false
}
