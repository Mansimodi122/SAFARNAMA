output "load_balancer_hostname" {
  description = "Create an HTTPS DNS record for your app hostname pointing to this ALB."
  value       = aws_lb.app.dns_name
}

output "ecr_repository_url" {
  description = "Push the Docker image to this immutable ECR repository."
  value       = aws_ecr_repository.app.repository_url
}

output "ec2_instance_id" {
  description = "Use this instance ID for Systems Manager administration and release updates."
  value       = aws_instance.app.id
}

output "sqlite_ebs_volume_id" {
  description = "Encrypted persistent EBS volume mounted at /mnt/safarnama/data."
  value       = aws_ebs_volume.database.id
}
