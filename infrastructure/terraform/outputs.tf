output "ec2_instance_id" {
  description = "RideFlow Free-Tier EC2 instance ID"
  value       = aws_instance.rideflow.id
}

output "ec2_public_ip" {
  description = "Public IPv4 address of RideFlow EC2 host"
  value       = aws_instance.rideflow.public_ip
}

output "customer_app_url" {
  value = "http://${aws_instance.rideflow.public_ip}/"
}

output "driver_app_url" {
  value = "http://${aws_instance.rideflow.public_ip}/driver/"
}

output "admin_dashboard_url" {
  value = "http://${aws_instance.rideflow.public_ip}/admin/"
}

output "api_health_url" {
  value = "http://${aws_instance.rideflow.public_ip}/api/health"
}

output "rds_endpoint" {
  description = "Optional RDS PostgreSQL endpoint (null when enable_rds=false)"
  value       = var.enable_rds ? aws_db_instance.postgres[0].endpoint : null
}

output "s3_bucket_name" {
  description = "Optional S3 artifacts bucket (null when enable_s3_artifacts=false)"
  value       = var.enable_s3_artifacts ? aws_s3_bucket.artifacts[0].bucket : null
}
