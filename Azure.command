#!/bin/bash
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")"
echo 'Use your Azure for Students account. Do not share your login code.'
docker run --rm -it -v astra-azure-cli:/root/.azure -e AZURE_CORE_LOGIN_EXPERIENCE_V2=off mcr.microsoft.com/azure-cli:latest az login --use-device-code --output none
echo 'Signed in. You can close this window.'
