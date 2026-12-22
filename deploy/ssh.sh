#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
exec ssh -i "$HOME/Downloads/astra-azure-key.pem" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$PWD/.data/azure-known" -o ConnectTimeout=15 -o ServerAliveInterval=20 -o "ProxyCommand=docker exec -i astra-link tailscale nc %h %p" astraadmin@astra-cloud "$@"
