#!/bin/bash
# Publishes the always-on service (control/) that starts and stops the server. Works while the server is asleep.
set -euo pipefail
cd "$(dirname "$0")/.."
test ! -f .data/controller.zip || cp .data/controller.zip .data/controller-previous.zip
bash control/package-app.sh
name=$(node -p 'new URL(require("./.data/power.json").url).hostname.split(".")[0]')
docker run --rm -v astra-azure-cli:/root/.azure -v "$PWD/.data/controller.zip:/controller.zip:ro" \
 mcr.microsoft.com/azure-cli:latest az functionapp deployment source config-zip -g ASTRA -n "$name" --src /controller.zip --output none
echo 'Service updated.'
