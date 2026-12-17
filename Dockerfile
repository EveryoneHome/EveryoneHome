# syntax=docker/dockerfile:1.7
# One small image: a static Go binary with the web app inside, on distroless, non-root.

FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY web/ ./
RUN mkdir -p ../internal/web/dist && npm run build

FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine AS build
ARG VERSION=dev
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY cmd/ cmd/
COPY internal/ internal/
COPY --from=web /src/internal/web/dist/ internal/web/dist/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=${TARGETOS:-linux} GOARCH=${TARGETARCH:-amd64} \
    go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" -o /out/everyonehome ./cmd/everyonehome \
    && mkdir -p /out/data

FROM gcr.io/distroless/static-debian12:nonroot
LABEL org.opencontainers.image.title="EveryoneHome" \
      org.opencontainers.image.description="Know your people got home. Free, self-hosted, end-to-end encrypted location sharing." \
      org.opencontainers.image.source="https://github.com/EveryoneHome/EveryoneHome" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
COPY --from=build /out/everyonehome /everyonehome
COPY --from=build --chown=65532:65532 /out/data /data
ENV EH_ADDR=:8080 EH_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8080
USER nonroot:nonroot
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD ["/everyonehome", "healthcheck"]
ENTRYPOINT ["/everyonehome"]
CMD ["serve"]
