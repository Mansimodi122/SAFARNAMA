variable "aws_region" {
  description = "Region where the Terraform state bucket will be created."
  type        = string
}

variable "state_bucket_name" {
  description = "Globally unique S3 bucket name reserved for Safarnama Terraform state."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.state_bucket_name))
    error_message = "Use a globally unique S3 bucket name with 3-63 lowercase letters, digits, dots, or hyphens."
  }
}
