resource "aws_s3_bucket" "packages" {
  bucket = "${var.name}-packages"

  tags = var.tags
}