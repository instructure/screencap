# Lambda can only run images from a regular ECR repository in its own region (not a pull through cache), so copy the
# image published to ghcr.io into one. Plans resolve the tag to a digest, so the lambda only changes when a new image
# is published.

data "docker_registry_image" "upstream" {
  name = "${var.image_repository}:${var.image_tag}"
}

locals {
  upstream_digest = data.docker_registry_image.upstream.sha256_digest
}

resource "aws_ecr_repository" "screencap" {
  name                 = var.name
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = var.tags
}

resource "aws_ecr_lifecycle_policy" "screencap" {
  repository = aws_ecr_repository.screencap.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the 10 most recent images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 10
      }
      action = {
        type = "expire"
      }
    }]
  })
}

# Pulled into whichever docker daemon runs terraform. When a run lands on a host that doesn't have it yet, the plan
# shows this and the tag being recreated; the push below doesn't repeat unless the digest changed.
resource "docker_image" "upstream" {
  name         = "${var.image_repository}@${local.upstream_digest}"
  platform     = "linux/${local.function_architecture}"
  keep_locally = false
}

resource "docker_tag" "ecr" {
  source_image = docker_image.upstream.image_id
  # Tagged by upstream digest so each published image gets its own immutable tag
  target_image = "${aws_ecr_repository.screencap.repository_url}:${replace(local.upstream_digest, ":", "-")}"
}

resource "docker_registry_image" "ecr" {
  name          = docker_tag.ecr.target_image
  keep_remotely = true
}
