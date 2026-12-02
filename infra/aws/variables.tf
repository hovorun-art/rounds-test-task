variable "region" {
  type    = string
  default = "eu-central-1"
}

variable "instance_type" {
  type    = string
  default = "t4g.small"
}

variable "name" {
  description = "Prefix of every resource name."
  type        = string
  default     = "competitor-pulse"
}
