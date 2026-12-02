terraform {
  required_version = ">= 1.17"

  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.7" }
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = var.name } }
}

data "aws_caller_identity" "current" {}
