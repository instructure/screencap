variable "name" {
  default = "screencap"
}

variable "tags" {
  type    = map(string)
  default = {}
}

# For passing in a sentry DSN
variable "env" {
  type    = map(string)
  default = {}
}

variable "certificate_arn" {
  default = ""
}
variable "domain_name" {
  default = ""
}

variable "lambda_role" {
  default = ""
}

variable "keys" {
  type    = set(string)
  default = ["canvas"]
}
# The published lambda image (see .github/workflows/ci.yml). The tag is resolved to a digest on every
# plan, so a moving tag like master deploys whatever was published most recently.
variable "image_repository" {
  default = "ghcr.io/instructure/screencap"
}

variable "image_tag" {
  default = "master"
}
