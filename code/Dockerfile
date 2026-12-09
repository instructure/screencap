# The screencap lambda image, and a test image built on the same base.
#
#   docker build --target test -t screencap-test . && docker run --rm screencap-test   # lint, format check, jest
#   docker build -t screencap-lambda .                                                 # the lambda (runtime stage)
#
# CI (.github/workflows/ci.yml) runs both, invokes the lambda image through the Runtime Interface Emulator
# (test/lambda_smoke.sh), and on master publishes it to ghcr.io. The terraform module copies it into ECR because
# Lambda can only run images from a regular ECR repository.

FROM public.ecr.aws/lambda/nodejs:24 AS base

# Shared libraries chrome-headless-shell links against that the base image lacks (found with ldd), plus fonts covering
# Latin, CJK, Arabic, Hebrew, Thai, Khmer, Devanagari and emoji. mesa-libgbm brings in mesa-dri-drivers and llvm-libs
# (~190MB), which can't be avoided because chrome links libgbm.
RUN dnf install -y \
      alsa-lib at-spi2-core atk dbus-libs expat libX11 libXcomposite libXdamage libXext libXfixes libXrandr libxcb \
      libxkbcommon mesa-libgbm nspr nss nss-util systemd-libs \
      fontconfig dejavu-sans-fonts google-noto-sans-cjk-ttc-fonts google-noto-emoji-color-fonts \
      google-noto-sans-arabic-vf-fonts google-noto-sans-devanagari-vf-fonts google-noto-sans-hebrew-vf-fonts \
      google-noto-sans-khmer-vf-fonts google-noto-sans-thai-vf-fonts google-noto-sans-vf-fonts \
      google-noto-serif-vf-fonts liberation-fonts \
 && dnf clean all \
 && fc-cache -f

# Lambda's filesystem is read-only apart from /tmp, so point anything chromium writes under HOME there
ENV HOME=/tmp \
    XDG_CONFIG_HOME=/tmp/.config \
    XDG_CACHE_HOME=/tmp/.cache \
    CHROME_EXECUTABLE_PATH=/opt/chrome-headless-shell/chrome-headless-shell \
    # Lets src/prefetch.js keep enough reads in flight against the lazily-loaded image
    UV_THREADPOOL_SIZE=64

FROM base AS build

# @puppeteer/browsers needs unzip to extract the browser; find locates the binary afterwards
RUN dnf install -y unzip findutils && dnf clean all

WORKDIR /build
COPY package.json package-lock.json ./

# Dev dependencies include puppeteer, whose browsers CLI installs the chrome-headless-shell build matching the pinned
# puppeteer-core version. Chrome for Testing publishes linux-arm64 builds from Chrome 153 on, so puppeteer must stay
# new enough to pin one of those.
RUN PUPPETEER_SKIP_DOWNLOAD=true npm ci \
 && PUPPETEER_CACHE_DIR=/tmp/puppeteer npx puppeteer browsers install chrome-headless-shell \
 && mv "$(dirname "$(find /tmp/puppeteer -type f -name chrome-headless-shell | head -n 1)")" /opt/chrome-headless-shell

WORKDIR /function
COPY package.json package-lock.json ./
RUN PUPPETEER_SKIP_DOWNLOAD=true npm ci --omit=dev
COPY src ./src

# Lint, format check and jest, against the same OS, libraries, fonts and browser as the lambda
FROM base AS test
# jest-dev-server's teardown uses ps to stop the sample server
RUN dnf install -y procps-ng && dnf clean all
COPY --from=build /opt/chrome-headless-shell /opt/chrome-headless-shell
WORKDIR /test
COPY --from=build /build/node_modules ./node_modules
COPY . .
ENTRYPOINT []
CMD ["npm", "run", "ci"]

# Last, so it's what a plain `docker build` produces
FROM base AS runtime
COPY --from=build /opt/chrome-headless-shell /opt/chrome-headless-shell
COPY --from=build /function ${LAMBDA_TASK_ROOT}
CMD ["src/index.handler"]
