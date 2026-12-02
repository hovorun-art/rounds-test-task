# Applies the infrastructure against a mocked AWS, so ids and ARNs are known: no login needed, nothing is created.
mock_provider "aws" {
  override_data {
    target = data.aws_ssm_parameter.al2023_arm64
    values = { value = "ami-current" }
  }
  override_data {
    target = data.aws_ec2_managed_prefix_list.cloudfront
    values = { id = "pl-cloudfront" }
  }
  override_data {
    target = data.aws_caller_identity.current
    values = { account_id = "123456789012" }
  }
}

run "host_accepts_only_cloudfront_on_port_80" {
  command = apply

  assert {
    condition     = length(aws_security_group.host.ingress) == 1
    error_message = "The host must have exactly one inbound rule."
  }
  assert {
    condition     = one(aws_security_group.host.ingress).from_port == 80 && one(aws_security_group.host.ingress).to_port == 80
    error_message = "The one inbound rule must be port 80."
  }
  assert {
    condition     = one(aws_security_group.host.ingress).protocol == "tcp"
    error_message = "The one inbound rule must be TCP."
  }
  assert {
    condition     = tolist(one(aws_security_group.host.ingress).prefix_list_ids) == tolist(["pl-cloudfront"])
    error_message = "Port 80 must be open only to the CloudFront origin-facing prefix list."
  }
  assert {
    condition     = length(coalesce(one(aws_security_group.host.ingress).cidr_blocks, [])) == 0
    error_message = "Port 80 must not be open to any CIDR."
  }
  assert {
    condition     = length(coalesce(one(aws_security_group.host.ingress).ipv6_cidr_blocks, [])) == 0
    error_message = "Port 80 must not be open to any IPv6 CIDR."
  }
  assert {
    condition     = toset(aws_instance.host.vpc_security_group_ids) == toset([aws_security_group.host.id])
    error_message = "The host must be in this security group only."
  }
}

run "viewer_http_is_redirected_to_https" {
  command = apply

  assert {
    condition     = aws_cloudfront_distribution.site.default_cache_behavior[0].viewer_protocol_policy == "redirect-to-https"
    error_message = "The default behaviour must redirect HTTP to HTTPS."
  }
  assert {
    condition     = alltrue([for behaviour in aws_cloudfront_distribution.site.ordered_cache_behavior : behaviour.viewer_protocol_policy == "redirect-to-https"])
    error_message = "Every ordered behaviour must redirect HTTP to HTTPS."
  }
}

run "api_is_never_cached" {
  command = apply

  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].path_pattern == "/api/*"
    error_message = "The first ordered behaviour must be /api/*."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].cache_policy_id == "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    error_message = "/api/* must use the caching-disabled policy."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].origin_request_policy_id == "b689b0a8-53d0-40ab-baf2-68738e2966ac"
    error_message = "/api/* must forward every query string and header except Host."
  }
}

run "host_is_reached_without_ssh" {
  command = apply

  assert {
    condition = toset([for attachment in aws_iam_role_policy_attachment.host : attachment.policy_arn]) == toset([
      "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore",
      "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly",
    ])
    error_message = "The host's role must allow SSM Session Manager and pulling from ECR."
  }
  assert {
    condition     = alltrue([for attachment in aws_iam_role_policy_attachment.host : attachment.role == aws_iam_role.host.name])
    error_message = "The policies must be attached to the host's role."
  }
  assert {
    condition     = aws_iam_instance_profile.host.role == aws_iam_role.host.name && aws_instance.host.iam_instance_profile == aws_iam_instance_profile.host.name
    error_message = "The host must run with its role."
  }
}

run "password_is_an_encrypted_parameter" {
  command = apply

  assert {
    condition     = aws_ssm_parameter.postgres_password.type == "SecureString"
    error_message = "The password must be a SecureString parameter."
  }
  assert {
    condition     = aws_ssm_parameter.postgres_password.value == random_password.postgres.result
    error_message = "The parameter must hold the generated password."
  }
  assert {
    condition = jsondecode(aws_iam_role_policy.read_password.policy).Statement == [{
      Effect   = "Allow"
      Action   = "ssm:GetParameter"
      Resource = aws_ssm_parameter.postgres_password.arn
    }]
    error_message = "The host's role may read only the password parameter."
  }
  assert {
    condition     = aws_iam_role_policy.read_password.role == aws_iam_role.host.id
    error_message = "The read policy must be on the host's role."
  }
}

run "redeploy_keeps_the_host_when_a_newer_ami_is_out" {
  command = plan

  override_data {
    target = data.aws_ssm_parameter.al2023_arm64
    values = { value = "ami-newer" }
  }

  assert {
    condition     = aws_instance.host.ami == "ami-current"
    error_message = "A newer AMI must not replace the host: the database lives on its disk."
  }
}

run "redeploy_keeps_the_host_when_its_first_boot_script_changes" {
  command = plan

  variables {
    host_setup_script = "tests/edited-user-data.sh"
  }

  assert {
    condition     = !strcontains(aws_instance.host.user_data, "echo edited")
    error_message = "An edited first-boot script must not replace the host: the database lives on its disk."
  }
}
