terraform {
  required_providers {
    aws = {
      source  = "aws"
    }
  }
}

locals {
  node_version = "22"
  chromium_version = "138.0.2"
  function_architecture = "arm64"
}