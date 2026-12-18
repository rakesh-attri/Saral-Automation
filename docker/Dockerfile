# SaralAutomation CLI image (M11): the `saral` command plus Chromium, Firefox and WebKit on Linux.
# Build from the repository root:  docker build -t saral-automation -f docker/Dockerfile .
# Run a plan:  docker run --rm -v "$PWD:/work" -e SARAL_SF_CLIENT_ID ... saral-automation \
#                run --plan regression --connection-env AdminDev --out results/ci
# Browser permissions (saral.project.yaml `browser.permissions`; notifications blocked by default)
# are applied by the Engine at launch, the same as in Studio.
ARG PLAYWRIGHT_VERSION=1.65.2

FROM node:22-bookworm AS build
WORKDIR /src
# keytar (a dependency of @saral/metadata) builds from source when its prebuilt binary is unavailable.
RUN apt-get update && apt-get install -y --no-install-recommends libsecret-1-dev \
 && rm -rf /var/lib/apt/lists/* && corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter "@saral/cli..." \
 && pnpm --filter @saral/cli build

FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble
ARG PLAYWRIGHT_VERSION
LABEL org.opencontainers.image.title="SaralAutomation" \
      org.opencontainers.image.description="SaralAutomation CLI runner: Salesforce tests that survive the next layout change." \
      org.opencontainers.image.vendor="SaralAutomation"
WORKDIR /opt/saral
COPY --from=build /src/packages/cli/dist/saral.mjs ./saral.mjs
RUN printf '{"name":"saral-runtime","private":true,"type":"module"}\n' > package.json \
 && npm install --omit=dev --no-audit --no-fund "playwright@${PLAYWRIGHT_VERSION}" better-sqlite3@13.2.0 \
 && chmod +x saral.mjs && ln -s /opt/saral/saral.mjs /usr/local/bin/saral
ENV SARAL_HEADLESS=true \
    SARAL_BROWSER=chromium \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /work
ENTRYPOINT ["saral"]
CMD ["--help"]
