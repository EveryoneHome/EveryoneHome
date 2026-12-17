# Static website image. Build from the repository root:
#   docker build -f site/Dockerfile -t everyonehome-site .
FROM node:24-alpine AS build
WORKDIR /src
COPY web/package.json web/package-lock.json web/
RUN cd web && npm ci --no-audit --no-fund --ignore-scripts
COPY brand brand
COPY site site
ARG SITE_BASE_URL=
ARG SITE_DEMO_URL=
# Visit counter: leave empty to use site.config.json, or "off" to turn it off.
ARG SITE_ANALYTICS_SRC=
ARG SITE_ANALYTICS_ID=
RUN export SITE_BASE_URL=$SITE_BASE_URL SITE_DEMO_URL=$SITE_DEMO_URL SITE_ANALYTICS_SRC=$SITE_ANALYTICS_SRC SITE_ANALYTICS_ID=$SITE_ANALYTICS_ID \
 && node site/build.mjs \
 && origin=$(node --input-type=module -e "import('./site/build.mjs').then(m => process.stdout.write(m.analyticsOrigin))") \
 && forms=$(node --input-type=module -e "import('./site/build.mjs').then(m => process.stdout.write(m.formOrigin))") \
 && sed -e "s|__COUNTER__|$origin|g" -e "s|__FORMS__|$forms|g" site/Caddyfile > /tmp/Caddyfile

FROM caddy:2-alpine
COPY --from=build /src/site/dist /srv
COPY --from=build /tmp/Caddyfile /etc/caddy/Caddyfile
EXPOSE 8080
