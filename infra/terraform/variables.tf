variable "aws_region" {
  description = "AWS region for the resources and TLS certificate."
  type        = string
}

variable "name_prefix" {
  description = "Resource-name prefix; use lowercase letters, numbers, and hyphens."
  type        = string
  default     = "safarnama"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,19}$", var.name_prefix))
    error_message = "name_prefix must be 3-20 lowercase letters, numbers, or hyphens and start with a letter."
  }
}

variable "certificate_arn" {
  description = "ACM certificate ARN in aws_region for the public hostname."
  type        = string
}

variable "allowed_origins" {
  description = "Comma-separated HTTPS origins allowed by the API."
  type        = string
  validation {
    condition = length(trimspace(var.allowed_origins)) > 0 && alltrue([
      for origin in split(",", var.allowed_origins) : can(regex("^https://[A-Za-z0-9.-]+(:[0-9]+)?$", trimspace(origin)))
    ])
    error_message = "Provide explicit comma-separated HTTPS origins without paths or wildcards."
  }
}

variable "app_secrets" {
  description = "Map of app environment variable names to existing Secrets Manager secret ARNs; SESSION_SECRET is required."
  type        = map(string)
  validation {
    condition     = contains(keys(var.app_secrets), "SESSION_SECRET")
    error_message = "app_secrets must include SESSION_SECRET."
  }
  validation {
    condition = alltrue([
      for key in keys(var.app_secrets) : can(regex("^[A-Z_][A-Z0-9_]*$", key))
    ])
    error_message = "Secret names must be uppercase environment variable names."
  }
}

variable "image_tag" {
  description = "Immutable ECR tag for initial deployment; use SSM for later releases."
  type        = string
  default     = "release-1"
  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$", var.image_tag))
    error_message = "image_tag must be a valid immutable image tag."
  }
}

variable "instance_type" {
  description = "EC2 instance size for this single-instance SQLite deployment."
  type        = string
  default     = "t3.small"
}

variable "database_volume_gib" {
  description = "Size in GiB of the dedicated encrypted EBS volume for SQLite and WAL files."
  type        = number
  default     = 20
  validation {
    condition     = var.database_volume_gib >= 10 && var.database_volume_gib <= 1000
    error_message = "database_volume_gib must be between 10 and 1000."
  }
}

variable "initial_database_s3_uri" {
  description = "Required private S3 URI for a stopped/checkpointed SQLite snapshot so the existing accounts and data are imported."
  type        = string
  validation {
    condition     = startswith(var.initial_database_s3_uri, "s3://")
    error_message = "Provide a private s3:// URI for the existing SQLite snapshot."
  }
}

variable "initial_database_s3_object_arn" {
  description = "Exact S3 object ARN matching initial_database_s3_uri for least-privilege read access."
  type        = string
  validation {
    condition     = startswith(var.initial_database_s3_object_arn, "arn:")
    error_message = "Provide the exact ARN for the private SQLite snapshot object."
  }
}
