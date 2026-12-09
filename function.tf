data "aws_region" "current" {}

data "aws_iam_role" "screencap_role" {
  count = var.lambda_role == "" ? 0 : 1
  name  = var.lambda_role
}

resource "aws_iam_role" "screencap_role" {
  count = var.lambda_role == "" ? 1 : 0

  name = var.name

  assume_role_policy = <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Action": "sts:AssumeRole",
      "Principal": {
        "Service": "lambda.amazonaws.com"
      },
      "Effect": "Allow",
      "Sid": ""
    }
  ]
}
EOF
}

resource "aws_iam_role_policy" "log_perms" {
  count = var.lambda_role == "" ? 1 : 0

  name = "log_perms"
  role = aws_iam_role.screencap_role[0].id

  policy = <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "logs:CreateLogGroup",
        "logs:CreateLogStream",
        "logs:PutLogEvents"
      ],
      "Resource": "*"
    }
  ]
}
EOF
}

resource "aws_lambda_function" "lambda" {
  function_name = var.name
  package_type  = "Image"
  image_uri     = "${aws_ecr_repository.screencap.repository_url}@${docker_registry_image.ecr.sha256_digest}"
  role          = var.lambda_role == "" ? aws_iam_role.screencap_role[0].arn : data.aws_iam_role.screencap_role[0].arn
  timeout       = 60
  memory_size   = 3008

  environment {
    variables = var.env
  }

  architectures = [local.function_architecture]

  tags = var.tags
}

# Preload important files from ECR into Lambda's cache so API Gateway executions don't time out
resource "aws_lambda_invocation" "warmup" {
  function_name = aws_lambda_function.lambda.function_name
  input         = jsonencode({ warmup = true })

  triggers = {
    image_uri = aws_lambda_function.lambda.image_uri
  }
}

resource "aws_lambda_permission" "gateway" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.lambda.arn
  principal     = "apigateway.amazonaws.com"

  # The /*/* portion grants access from any method on any resource
  # within the API Gateway "REST API".
  source_arn = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

resource "aws_cloudwatch_log_group" "screencap" {
  name              = "/aws/lambda/${var.name}"
  retention_in_days = 30
  tags              = var.tags
}
