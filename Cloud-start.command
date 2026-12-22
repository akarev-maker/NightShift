#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")" || exit
exec ./deploy/power.sh start
