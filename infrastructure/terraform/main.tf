data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

data "aws_ami" "ubuntu_2204" {
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd/ubuntu-jammy-22.04-amd64-server-*"]
  }

  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

resource "aws_security_group" "rideflow_ec2" {
  name        = "rideflow-${var.environment}-sg"
  description = "RideFlow Free-Tier EC2 security group (HTTP, HTTPS, SSH)"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "SSH"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.allowed_ssh_cidr]
  }

  ingress {
    description = "HTTP (Nginx reverse proxy)"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_instance" "rideflow" {
  ami                         = data.aws_ami.ubuntu_2204.id
  instance_type               = var.instance_type
  subnet_id                   = data.aws_subnets.default.ids[0]
  vpc_security_group_ids      = [aws_security_group.rideflow_ec2.id]
  key_name                    = var.ssh_key_name
  associate_public_ip_address = true

  root_block_device {
    volume_size           = var.root_volume_size_gb
    volume_type           = "gp3"
    encrypted             = true
    delete_on_termination = true
  }

  # Bootstrap 4 GiB swap + Docker Engine + Compose v2 so 1 GiB RAM survives cleanly
  user_data = <<-EOF
    #!/usr/bin/env bash
    set -euxo pipefail

    # 1. Configure 4 GiB swapfile (CRITICAL for 1 GiB RAM t2.micro/t3.micro survival)
    if [ ! -f /swapfile ]; then
      fallocate -l 4G /swapfile
      chmod 600 /swapfile
      mkswap /swapfile
      swapon /swapfile
      echo '/swapfile none swap sw 0 0' >> /etc/fstab
      sysctl -w vm.swappiness=20
      echo 'vm.swappiness=20' >> /etc/sysctl.conf
    fi

    # 2. Install Docker & Compose v2 plugin
    apt-get update -y
    apt-get install -y ca-certificates curl git jq
    curl -fsSL https://get.docker.com | sh
    usermod -aG docker ubuntu

    # 3. Cap Docker JSON log sizes to protect 20 GiB EBS disk
    mkdir -p /etc/docker
    cat <<'JSON' > /etc/docker/daemon.json
    {
      "log-driver": "json-file",
      "log-opts": {
        "max-size": "10m",
        "max-file": "3"
      }
    }
    JSON
    systemctl restart docker
  EOF

  tags = {
    Name = "rideflow-${var.environment}-ec2"
  }
}

# ------------------------------------------------------------------------------
# Optional S3 Artifacts & Backups Bucket
# ------------------------------------------------------------------------------
data "aws_caller_identity" "current" {}

resource "aws_s3_bucket" "artifacts" {
  count         = var.enable_s3_artifacts ? 1 : 0
  bucket        = "rideflow-${var.environment}-${data.aws_caller_identity.current.account_id}"
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "artifacts" {
  count                   = var.enable_s3_artifacts ? 1 : 0
  bucket                  = aws_s3_bucket.artifacts[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ------------------------------------------------------------------------------
# Optional ECR Repositories (all 10 microservices + nginx)
# ------------------------------------------------------------------------------
locals {
  ecr_services = var.enable_ecr ? toset([
    "api-gateway",
    "auth-service",
    "user-service",
    "driver-service",
    "ride-booking-service",
    "matching-service",
    "location-service",
    "fare-payment-service",
    "notification-service",
    "analytics-service",
    "nginx"
  ]) : toset([])
}

resource "aws_ecr_repository" "services" {
  for_each             = local.ecr_services
  name                 = "rideflow/${each.key}"
  image_tag_mutability = "MUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = true
  }
}

# ------------------------------------------------------------------------------
# Optional CloudWatch Log Group (7-day retention)
# ------------------------------------------------------------------------------
resource "aws_cloudwatch_log_group" "rideflow" {
  count             = var.enable_cloudwatch ? 1 : 0
  name              = "/rideflow/${var.environment}"
  retention_in_days = 7
}

# ------------------------------------------------------------------------------
# Optional RDS PostgreSQL (Free-Tier db.t3.micro)
# ------------------------------------------------------------------------------
resource "aws_db_instance" "postgres" {
  count                  = var.enable_rds ? 1 : 0
  identifier             = "rideflow-${var.environment}-db"
  engine                 = "postgres"
  engine_version         = "16.3"
  instance_class         = "db.t3.micro"
  allocated_storage      = 20
  storage_type           = "gp3"
  db_name                = "rideflow"
  username               = "rideflow"
  password               = var.rds_master_password
  publicly_accessible    = false
  skip_final_snapshot    = true
  vpc_security_group_ids = [aws_security_group.rideflow_ec2.id]
}

# ------------------------------------------------------------------------------
# Optional EKS Cluster (PAID — disabled by default!)
# ------------------------------------------------------------------------------
resource "aws_iam_role" "eks_cluster" {
  count = var.enable_eks ? 1 : 0
  name  = "rideflow-${var.environment}-eks-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "eks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "eks_cluster_policy" {
  count      = var.enable_eks ? 1 : 0
  role       = aws_iam_role.eks_cluster[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSClusterPolicy"
}

resource "aws_eks_cluster" "rideflow" {
  count    = var.enable_eks ? 1 : 0
  name     = "rideflow-${var.environment}-eks"
  role_arn = aws_iam_role.eks_cluster[0].arn

  vpc_config {
    subnet_ids = slice(data.aws_subnets.default.ids, 0, min(2, length(data.aws_subnets.default.ids)))
  }

  depends_on = [aws_iam_role_policy_attachment.eks_cluster_policy]
}
