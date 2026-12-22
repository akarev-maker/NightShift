#!/bin/sh
set -eu
a=${1:-}
case "$a" in
claude) set -- claude auth login --claudeai ;;
codex) set -- codex login --device-auth ;;
agy) set -- agy login --no-browser ;;
*) echo 'Usage: ./login.sh claude|codex|agy';exit 1 ;;
esac
exec docker run --rm -it --cap-drop=ALL --security-opt=no-new-privileges -v "astra-$a:/home/node" astra-worker "$@"
