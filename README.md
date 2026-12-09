# Screencap Lambda

## What is it?

Screencap lambda is a very simple javascript lambda that wraps puppeteer to
convert urls into PNGs.

## Why do you want it?

This replaces cutycapt http://cutycapt.sourceforge.net/ , which has two
problems:
* It was last updated in 2013, which means it fails to render modern webpages
  very well
* It runs standalone on the server with your application which means it has
  access to private network resources

The screencap lambda runs outside any VPC with an extremely limited IAM role
(write-only access to cloudwatch logs), so it doesn't have access to anything
sensitive.

## Deploying

The lambda runs as a container image. Every merge to master builds
`code/Dockerfile` and publishes it to `ghcr.io/instructure/screencap`
(tagged `master` and with the commit SHA) through `.github/workflows/ci.yml`,
after the tests and a smoke test of the image pass. The image includes the
`chrome-headless-shell` build that matches the pinned puppeteer version, so
upgrading puppeteer (`puppeteer-core` and `puppeteer` together) upgrades
chrome.

Lambda only runs images from a regular ECR repository in its own region, so the
terraform module creates one and copies the published image into it. That copy
pulls and pushes through a docker daemon (no build), so the machine running
terraform needs access to one. Each plan resolves `image_tag` (default
`master`) to a digest, and the lambda only updates when that digest changes.

Lambda loads container images lazily, and reads of a newly deployed image are
slow (around 10MB/s) until Lambda has cached them. After each image change
the module invokes the lambda once with a warm-up event to transfer the important
large files from ECR into Lambda's internal storage

Deploy the module with terraform:
```
module "screencap" {
  source = "git::https://github.com/instructure/screencap.git?ref=master"

  name            = "screencap-prod"
  # Optional
  #certificate_arn = "acm-cert-arn"
  #domain_name     = "screencap.my.domain"

  env = {
    # If you want to conect it to sentry
    #SENTRY_DSN = "https://secret@sentry.io/1234"
  }

  tags = {
    Project     = "Screencap"
    Environment = "Production"
  }

  providers = {
    aws = aws
  }
}

output "base_url" {
  value = module.screencap.base_url
}

output "api_keys" {
  value = module.screencap.api_keys
}
```

If you are using this with canvas, add the following to your dynamic_settings.yml:
```
private:
    canvas:
      cutycapt.yml: |
        screencap_service:
          url: {base_url}/capture
          key: {api_key.canvas}
```

## Calling the API

The api has one GET endpoint: `${base_url}/capture?url={the_url}`. Authorization
is through the `X-API-Key` header, which should be set to an api key from the
terraform output.  On success, the api will return a PNG of the webpage with a
200 http response code.  On failure it will return a 5xx code and a body of 
```
{"message": "Internal server error"}
```

## Developing

In the `code` directory, run `npm install`, then
`npx puppeteer browsers install chrome-headless-shell` to get the browser the
tests use. Run lint, the format check and the tests with `npm run ci`.

CI runs the same checks inside the lambda image (same OS, libraries, fonts and
browser), then invokes the lambda image through the Runtime Interface Emulator:
```
docker build --target test -t screencap-test . && docker run --rm screencap-test
docker build -t screencap-lambda . && test/lambda_smoke.sh screencap-lambda
```

To try a change in a real lambda before merging it, push it to a branch named
`debug-<something>`. CI publishes those branches' images tagged with the branch
name, so a dev deployment can point at both the branch's module and its image:
```
module "screencap" {
  source    = "git::https://github.com/instructure/screencap.git?ref=debug-<something>"
  image_tag = "debug-<something>"
  ...
}
```

You can take screenshots locally with `bin/local_run`:
```
bin/local_run http://canvas.instructure.com test.png
```