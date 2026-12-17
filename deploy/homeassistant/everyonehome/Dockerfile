# The EveryoneHome image, run as root so it can use the /data folder the
# Supervisor creates; options come from /data/options.json.
ARG BUILD_FROM=ghcr.io/everyonehome/everyonehome:0.1.0
FROM ${BUILD_FROM}
USER 0:0
ENV EH_DATA_DIR=/data EH_OPTIONS_FILE=/data/options.json
