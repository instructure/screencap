terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
    docker = {
      source  = "kreuzwerker/docker"
      version = "~> 3.0"
    }
  }
}

locals {
  function_architecture = "arm64"
}

data "aws_ecr_authorization_token" "token" {}

# Configured here rather than by the caller because pushing needs this module's ECR credentials. It talks to the
# local docker daemon (the default socket), only to pull the published image and push it to ECR; nothing is built.
# A module with its own provider block can't be used with count, for_each or depends_on.
provider "docker" {
  registry_auth {
    address  = trimprefix(data.aws_ecr_authorization_token.token.proxy_endpoint, "https://")
    username = data.aws_ecr_authorization_token.token.user_name
    password = data.aws_ecr_authorization_token.token.password
  }
}
