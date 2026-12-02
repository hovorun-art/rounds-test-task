output "url" {
  value = "https://${aws_cloudfront_distribution.site.domain_name}"
}

output "instance_id" {
  value = aws_instance.host.id
}

output "registry" {
  value = "${data.aws_caller_identity.current.account_id}.dkr.ecr.${var.region}.amazonaws.com/${var.name}"
}

output "password_parameter" {
  value = aws_ssm_parameter.postgres_password.name
}

output "region" {
  value = var.region
}
