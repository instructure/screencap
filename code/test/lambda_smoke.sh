#!/usr/bin/env bash
# Invokes the lambda image through the Runtime Interface Emulator built into the AWS base image, the way Lambda does:
# read-only root filesystem, writable /tmp and a non-root user. Screenshots a page served from this machine twice, so
# the second invocation also exercises a warm execution environment.
#
# Usage: test/lambda_smoke.sh <image>
# Needs docker, curl and python3.
set -euo pipefail

image=$1
container="screencap-smoke-$$"
emulator_port=9000
page_port=8765
workdir=$(mktemp -d)

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "--- lambda container logs" >&2
    docker logs "$container" >&2 2>&1 || true
  fi
  docker rm -f "$container" >/dev/null 2>&1 || true
  if [ -n "${page_server:-}" ]; then kill "$page_server" 2>/dev/null || true; fi
  rm -rf "$workdir"
  exit "$status"
}
trap cleanup EXIT

cat > "$workdir/index.html" <<'EOF'
<!DOCTYPE html>
<html><head><meta charset="utf-8"></head><body><h1>screencap smoke test</h1><p>日本語 中文 한국어 العربية ไทย</p></body></html>
EOF
python3 -m http.server "$page_port" --bind 0.0.0.0 --directory "$workdir" >/dev/null 2>&1 &
page_server=$!

docker run -d --name "$container" \
  -p "127.0.0.1:${emulator_port}:8080" \
  --read-only --tmpfs /tmp:rw,exec,size=512m \
  --user 993:990 \
  --memory 3g \
  --add-host=host.docker.internal:host-gateway \
  "$image" >/dev/null

invoke() {
  curl -sS --retry 10 --retry-connrefused --retry-delay 1 \
    -X POST "http://127.0.0.1:${emulator_port}/2015-03-31/functions/function/invocations" \
    -d "{\"httpMethod\": \"GET\", \"queryStringParameters\": {\"url\": \"http://host.docker.internal:${page_port}/\"}}"
}

for attempt in 1 2; do
  invoke > "$workdir/response.json"
  python3 - "$workdir/response.json" "$attempt" <<'EOF'
import base64, json, struct, sys

with open(sys.argv[1]) as f:
    response = json.load(f)
if response.get("statusCode") != 200 or "body" not in response:
    sys.exit(f"invocation {sys.argv[2]} failed: {json.dumps(response)[:2000]}")
png = base64.b64decode(response["body"])
if png[:8] != b"\x89PNG\r\n\x1a\n":
    sys.exit(f"invocation {sys.argv[2]} did not return a PNG")
width, height = struct.unpack(">II", png[16:24])
print(f"invocation {sys.argv[2]}: {width}x{height} PNG, {len(png)} bytes")
EOF
done
