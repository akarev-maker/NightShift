#!/bin/bash
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")"
exec ./deploy/ssh.sh -tt 'cd Astra && ./Connect.command missing'
