resource "random_password" "postgres" {
  length  = 32
  special = false
}

resource "aws_ssm_parameter" "postgres_password" {
  name  = "/${var.name}/postgres-password"
  type  = "SecureString"
  value = random_password.postgres.result
}
