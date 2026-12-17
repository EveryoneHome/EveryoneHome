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
RUN SITE_BASE_URL=$SITE_BASE_URL SITE_DEMO_URL=$SITE_DEMO_URL node site/build.mjs

FROM caddy:2-alpine
COPY --from=build /src/site/dist /srv
RUN printf ':8080 {\n\troot * /srv\n\tfile_server\n\theader {\n\t\tContent-Security-Policy "default-src '"'"'self'"'"'; img-src '"'"'self'"'"' data:; style-src '"'"'self'"'"'; frame-ancestors '"'"'none'"'"'"\n\t\tReferrer-Policy no-referrer\n\t\tX-Content-Type-Options nosniff\n\t\tPermissions-Policy "geolocation=(), camera=(), microphone=(), interest-cohort=()"\n\t}\n\thandle_errors {\n\t\trewrite * /404.html\n\t\tfile_server\n\t}\n}\n' > /etc/caddy/Caddyfile
EXPOSE 8080
