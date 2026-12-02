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

variable "host_setup_script" {
  description = "The host's first-boot script, relative to this folder."
  type        = string
  default     = "user-data.sh"
}
